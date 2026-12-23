(function selectDomain(scope, names) {
  // Run only the packaged presets in this registration, in js[] order.
  // Refresh the marker even when a previous injection was interrupted.
  const key = Symbol.for('MoeMask.' + scope);
  const inverse = scope === 'default';
  if (!inverse) Reflect.deleteProperty(globalThis, key);
  let host = location.hostname;
  if (!host && globalThis.origin && globalThis.origin !== 'null') {
    try { host = new URL(globalThis.origin).hostname; } catch { /* opaque origin */ }
  }
  if (!host && location.ancestorOrigins?.length) {
    try { host = new URL(location.ancestorOrigins[0]).hostname; } catch { /* opaque parent */ }
  }

  // Binary search the sorted, space-terminated ASCII string in place.
  // There is no per-document allocation of a 100,000-element list.
  function contains(value) {
    let left = 0, right = names.length;
    while (left < right) {
      const middle = (left + right) >>> 1;
      const start = names.lastIndexOf(' ', middle - 1) + 1;
      const end = names.indexOf(' ', middle);
      const candidate = names.slice(start, end);
      if (candidate === value) return true;
      if (candidate < value) left = end + 1;
      else right = start;
    }
    return false;
  }
  host = host.toLowerCase().replace(/\.$/, '');
  for (let i = 0; host.indexOf('.', i) !== -1; i = host.indexOf('.', i) + 1) {
    if (!contains(host.slice(i))) continue;
    if (inverse) Reflect.deleteProperty(globalThis, key);
    else Object.defineProperty(globalThis, key, {value:true, configurable:true});
    break;
  }
})
