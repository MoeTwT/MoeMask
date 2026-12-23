'use strict';

globalThis.MoeIsolation = (() => {
  function responseHeaders(prefs = {}) {
    const directives = [];
    if (prefs.resources === 'static') {
      // Static reading already forbids workers and frames. A second directive
      // with the same name would be ignored by the browser.
      directives.push(
        "default-src 'none'", "script-src 'none'", "worker-src 'none'", "frame-src 'none'",
        "connect-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'self'",
        "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
      );
    } else {
      if (prefs.workers === 'block') directives.push("worker-src 'none'");
      if (prefs.frames === 'same') directives.push("frame-src 'self'");
      if (prefs.frames === 'block') directives.push("frame-src 'none'");
      if (prefs.resources === 'same') directives.push("connect-src 'self'");
    }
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
