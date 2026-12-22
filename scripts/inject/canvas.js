(function protectCanvas(mode, seed) {
  if (mode !== 'block' && mode !== 'fixed') return;

  // Limit direct readback in this document. Drawing and text metrics stay native.
  const html = globalThis.HTMLCanvasElement;
  const offscreen = globalThis.OffscreenCanvas;
  function deny() {
    throw new DOMException('Canvas readback is disabled.', 'SecurityError');
  }
  async function reject() {
    deny();
  }
  function replace(target, name, value) {
    if (!target) return;
    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    if (typeof descriptor?.value === 'function' && (descriptor.writable || descriptor.configurable)) {
      Object.defineProperty(target, name, {value});
    }
  }

  if (mode === 'fixed') {
    if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) return;
    // Coordinate-based low bits keep overlapping reads consistent. Reapplying the
    // same preference leaves the pixels unchanged. Never edit the alpha channel.
    function adjust(data, x, y, width, height, start, stride) {
      for (let row = 0; row < height; row++) {
        const line = seed ^ Math.imul(y + row, 0x85ebca6b);
        let i = start + row * stride;
        for (let col = 0; col < width; col++, i += 4) {
          if (!data[i + 3]) continue;
          let h = line ^ Math.imul(x + col, 0x9e3779b9);
          h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
          h ^= h >>> 15;
          const channel = i + (h >>> 0) % 3;
          data[channel] = (data[channel] & 254) | (h >>> 31);
        }
      }
    }

    function hook2D(proto) {
      const read = proto?.getImageData;
      replace(proto, 'getImageData', function getImageData(...args) {
        const image = Reflect.apply(read, this, args);
        // Do not coerce page-provided objects twice or change float16 data.
        if (image.data?.BYTES_PER_ELEMENT === 1 &&
            args.slice(0, 4).every(n => typeof n === 'number' || typeof n === 'string')) {
          const x = (args[0] | 0) + Math.min(0, args[2] | 0);
          const y = (args[1] | 0) + Math.min(0, args[3] | 0);
          adjust(image.data, x, y, image.width, image.height, 0, image.width * 4);
        }
        return image;
      });
      return read;
    }
    const htmlProto = globalThis.CanvasRenderingContext2D?.prototype;
    const offscreenProto = globalThis.OffscreenCanvasRenderingContext2D?.prototype;
    const readHTML = hook2D(htmlProto);
    const readOffscreen = offscreenProto === htmlProto ? readHTML : hook2D(offscreenProto);

    function copy(source, isOffscreen) {
      const {width, height} = source;
      const read = isOffscreen ? readOffscreen : readHTML;
      if (!width || !height || !read) return source;
      const target = isOffscreen ? new offscreen(width, height) : document.createElement('canvas');
      if (!isOffscreen) {
        target.width = width;
        target.height = height;
      }
      // Never request a new context on the source: that would lock its context type.
      const ctx = target.getContext('2d', {willReadFrequently: true});
      if (!ctx) return source;
      ctx.drawImage(source, 0, 0);
      // Bound transient ImageData allocations to about 4 MiB each.
      const rows = Math.max(1, Math.floor(1048576 / width));
      for (let y = 0; y < height; y += rows) {
        const count = Math.min(rows, height - y);
        const image = read.call(ctx, 0, y, width, count);
        adjust(image.data, 0, y, width, count, 0, width * 4);
        ctx.putImageData(image, 0, y);
      }
      return target;
    }

    function wrapExport(proto, name, isOffscreen) {
      const original = proto?.[name];
      replace(proto, name, function (...args) {
        let target;
        try {
          target = copy(this, isOffscreen);
        } catch {
          // Preserve native errors for tainted, detached or unsupported canvases.
          target = this;
        }
        return Reflect.apply(original, target, args);
      });
    }
    wrapExport(html?.prototype, 'toDataURL', false);
    wrapExport(html?.prototype, 'toBlob', false);
    wrapExport(offscreen?.prototype, 'convertToBlob', true);
    return;
  }

  replace(globalThis.CanvasRenderingContext2D?.prototype, 'getImageData', deny);
  replace(globalThis.OffscreenCanvasRenderingContext2D?.prototype, 'getImageData', deny);
  for (const name of ['toDataURL', 'toBlob', 'captureStream', 'mozGetAsFile']) {
    replace(html?.prototype, name, deny);
  }
  replace(offscreen?.prototype, 'convertToBlob', reject);
  replace(offscreen?.prototype, 'transferToImageBitmap', deny);

  const create = globalThis.createImageBitmap;
  replace(globalThis, 'createImageBitmap', function (...args) {
    const source = args[0];
    if ((html && source instanceof html) || (offscreen && source instanceof offscreen)) {
      return reject();
    }
    return Reflect.apply(create, this, args);
  });
})
