(function applyWorkers(mode) {
  if (mode !== 'block') return;

  function deny() {
    throw new DOMException('Worker creation is disabled.', 'SecurityError');
  }

  // Preserve the original prototypes and already running workers. The document
  // CSP is the browser-enforced restriction, independent of this page-world hook.
  for (const name of ['Worker', 'SharedWorker']) {
    const native = globalThis[name];
    if (typeof native !== 'function') continue;
    const blocked = new Proxy(native, {construct: deny});
    if (Reflect.defineProperty(globalThis, name, {value: blocked}) &&
        native.prototype?.constructor === native) {
      Reflect.defineProperty(native.prototype, 'constructor', {value: blocked});
    }
  }

  // Prefer the interface prototype: the serviceWorker getter can throw in
  // sandboxed frames. Leave controller, ready, and existing registrations alone.
  let owner = globalThis.ServiceWorkerContainer?.prototype;
  if (!owner) {
    let container;
    try { container = globalThis.navigator?.serviceWorker; } catch { return; }
    if (!container) return;
    owner = Object.hasOwn(container, 'register') ? container : Object.getPrototypeOf(container);
  }
  if (typeof owner?.register === 'function') {
    Reflect.defineProperty(owner, 'register', {value: async function register() { deny(); }});
  }
})
