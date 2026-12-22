'use strict';

globalThis.MoeIsolation = (() => {
  function responseHeaders(prefs = {}) {
    const directives = [];
    if (prefs.workers === 'block') directives.push("worker-src 'none'");
    if (prefs.frames === 'same') directives.push("frame-src 'self'");
    if (prefs.frames === 'block') directives.push("frame-src 'none'");
    if (!directives.length) return [];
    // Browsers enforce all CSP policies together. Never replace a site's policy.
    return [{
      header: 'Content-Security-Policy',
      operation: 'append',
      value: directives.join('; '),
    }];
  }

  return Object.freeze({responseHeaders});
})();
