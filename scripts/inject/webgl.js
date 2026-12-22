(function protectWebGL(mode, seed) {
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

    function wrap(proto, name, make) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, name);
      if (typeof descriptor?.value === 'function' && (descriptor.writable || descriptor.configurable)) {
        Object.defineProperty(proto, name, {value: make(descriptor.value)});
      }
    }
    for (const context of new Set([globalThis.WebGLRenderingContext, globalThis.WebGL2RenderingContext])) {
      const proto = context?.prototype;
      const get = proto?.getParameter;
      if (!proto || !get) continue;
      wrap(proto, 'getParameter', native => function getParameter(...args) {
        if (args.length) args[0] = +args[0] >>> 0; // Web IDL GLenum conversion, once.
        const value = Reflect.apply(native, this, args);
        if (value == null) return value;
        // WEBGL_debug_renderer_info: use this engine's masked VENDOR/RENDERER.
        if (args[0] === 0x9245) return native.call(this, 0x1f00);
        if (args[0] === 0x9246) return native.call(this, 0x1f01);
        return value;
      });
      wrap(proto, 'readPixels', native => function readPixels(...args) {
        const result = Reflect.apply(native, this, args);
        const [x, y, width, height, format, type, data, offset = 0] = args;
        // Only touch CPU-side RGBA/UNSIGNED_BYTE arrays. Do not consume GL errors.
        // A same-origin iframe may supply a typed array from a different realm.
        if (format !== 0x1908 || type !== 0x1401 || !ArrayBuffer.isView(data) ||
            Object.prototype.toString.call(data) !== '[object Uint8Array]' ||
            ![x, y, width, height, offset].every(Number.isSafeInteger) ||
            width <= 0 || height <= 0 || offset < 0 || this.isContextLost?.()) return result;
        const gl2 = this.PACK_ROW_LENGTH !== undefined;
        if (gl2 && this.PIXEL_PACK_BUFFER_BINDING !== undefined &&
            get.call(this, this.PIXEL_PACK_BUFFER_BINDING)) return result;
        const rowLength = (gl2 && get.call(this, this.PACK_ROW_LENGTH)) || width;
        const skipRows = gl2 ? get.call(this, this.PACK_SKIP_ROWS) : 0;
        const skipPixels = gl2 ? get.call(this, this.PACK_SKIP_PIXELS) : 0;
        const alignment = get.call(this, this.PACK_ALIGNMENT) || 4;
        const stride = Math.ceil(rowLength * 4 / alignment) * alignment;
        const start = offset + skipRows * stride + skipPixels * 4;
        if (rowLength >= skipPixels + width && start + (height - 1) * stride + width * 4 <= data.length) {
          adjust(data, x, y, width, height, start, stride);
        }
        return result;
      });
    }
    return;
  }
  if (mode !== 'block') return;

  const denied = new Set([
    'webgl', 'webgl2', 'experimental-webgl', 'experimental-webgl2', 'moz-webgl', 'webkit-3d',
  ]);
  for (const canvas of [globalThis.HTMLCanvasElement, globalThis.OffscreenCanvas]) {
    if (!canvas) continue;
    const descriptor = Object.getOwnPropertyDescriptor(canvas.prototype, 'getContext');
    const original = descriptor?.value;
    if (typeof original !== 'function' || !(descriptor.writable || descriptor.configurable)) continue;
    Object.defineProperty(canvas.prototype, 'getContext', {
      value: function getContext(...args) {
        if (args.length) {
          // Convert the ID once, as Web IDL does, including object-valued arguments.
          args[0] = `${args[0]}`;
          if (denied.has(args[0].toLowerCase())) return null;
        }
        return Reflect.apply(original, this, args);
      },
    });
  }
})
