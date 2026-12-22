(function applyFixed(scope, handlers) {
  const key = Symbol.for('MoeMask.' + scope);
  let seed = globalThis[key];
  delete globalThis[key];
  if (!Number.isInteger(seed)) return;

  // Wildcards share a registration, so mix in the actual document's host.
  // Related about:blank / blob: frames may only expose the inherited origin.
  if (scope === 'site') {
    let host = location.hostname;
    if (!host && globalThis.origin && globalThis.origin !== 'null') {
      try { host = new URL(globalThis.origin).hostname; } catch { /* opaque origin */ }
    }
    for (const ch of host.toLowerCase().replace(/\.$/, '')) {
      seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
    }
  }
  // Keep unrelated APIs on independent deterministic sequences.
  for (const [field, apply] of Object.entries(handlers)) {
    let x = seed ^ {canvas: 0xb129d3ab, webgl: 0x919bbeb3, audio: 0x7f4a7c15}[field];
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    apply('fixed', (x ^ (x >>> 16)) >>> 0);
  }
})
