(function applyHints(mode) {
  if (mode !== 'block' || !('userAgentData' in navigator)) return;

  // Remove existing entry points without reading the native getter or adding
  // replacements. Reflect leaves non-configurable browser properties intact.
  const data = globalThis.NavigatorUAData?.prototype;
  if (data) Reflect.deleteProperty(data, 'getHighEntropyValues');
  const owner = Object.hasOwn(navigator, 'userAgentData') ? navigator : Object.getPrototypeOf(navigator);
  Reflect.deleteProperty(owner, 'userAgentData');
})
