'use strict';

globalThis.MoeHints = (() => {
  function remove(names) {
    return Object.freeze(names.map(header => Object.freeze({header, operation: 'remove'})));
  }

  // DNR needs literal names. Include the older spellings of the device hints,
  // and preserve unrelated headers such as Save-Data and accessibility preferences.
  const requestHeaders = remove([
    'Sec-CH-UA', 'Sec-CH-UA-Mobile', 'Sec-CH-UA-Platform', 'Sec-CH-UA-Platform-Version',
    'Sec-CH-UA-Arch', 'Sec-CH-UA-Bitness', 'Sec-CH-UA-Model', 'Sec-CH-UA-WoW64',
    'Sec-CH-UA-Full-Version', 'Sec-CH-UA-Full-Version-List', 'Sec-CH-UA-Form-Factors',
    'Sec-CH-Device-Memory', 'Sec-CH-DPR', 'Sec-CH-Width', 'Sec-CH-Viewport-Width',
    'Sec-CH-Viewport-Height', 'Device-Memory', 'DPR', 'Width', 'Viewport-Width',
  ]);
  const responseHeaders = remove(['Accept-CH', 'Critical-CH', 'Accept-CH-Lifetime']);
  return Object.freeze({requestHeaders, responseHeaders});
})();
