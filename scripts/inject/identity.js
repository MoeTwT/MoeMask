(function applyIdentity({ua, platform, oscpu, system}) {
  const os = {Windows: 'Windows', macOS: 'Macintosh', Linux: 'X11'}[system];
  const appVersion = ua.includes('Firefox/') && os ? '5.0 (' + os + ')' : ua.replace(/^Mozilla\//, '');
  // Keep the browser's native API surface. This does not affect Client Hints.
  for (const [name, value] of Object.entries({userAgent: ua, appVersion, platform, oscpu})) {
    if (typeof value !== 'string' || !(name in navigator)) continue;
    const owner = Object.hasOwn(navigator, name) ? navigator : Object.getPrototypeOf(navigator);
    if (Object.getOwnPropertyDescriptor(owner, name)?.configurable) {
      Object.defineProperty(owner, name, {get: () => value});
    }
  }
})
