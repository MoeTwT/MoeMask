(function protectWebGL(mode) {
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
