(function protectCanvas(mode) {
  if (mode !== 'block') return;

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
