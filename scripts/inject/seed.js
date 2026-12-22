(function addDigit({scope, index, digit}) {
  // MV3 registrations accept packaged files only. These eight ordered scripts
  // carry one scoped 32-bit value, never the installation key or a list of sites.
  const key = Symbol.for('MoeMask.' + scope);
  if (index === 0) {
    Object.defineProperty(globalThis, key, {value: digit, writable: true, configurable: true});
  } else {
    globalThis[key] = ((globalThis[key] << 4) | digit) >>> 0;
  }
})
