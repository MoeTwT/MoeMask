(function rotateMedia({days, scopes}) {
  // Read once per document, before installing any of the media wrappers.
  // Use elapsed milliseconds, independent of locale, DST and exit timezone.
  const key = Symbol.for('MoeMask.phase');
  const phase = globalThis[key];
  delete globalThis[key];
  const period = days * 86400000;
  if (!Number.isInteger(phase) || phase < 0 || phase >= period) return;
  const cycle = Math.floor((Date.now() - phase) / period);
  for (const scope of scopes) {
    const marker = Symbol.for('MoeMask.' + scope);
    const seed = globalThis[marker];
    if (!Number.isInteger(seed)) continue;
    // Diffuse the cycle before fixed.js adds hostname and API separation.
    let x = seed ^ Math.imul(cycle, 0x9e3779b9);
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    globalThis[marker] = (x ^ (x >>> 16)) >>> 0;
  }
})
