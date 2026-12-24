'use strict';

// Display preferences belong only to the extension. Never send the selected
// locale, message catalogs or an extra header to a website.
globalThis.MoeI18n = (() => {
  const api = globalThis.browser ?? chrome;
  const languages = ['en', 'zh-CN', 'ru', 'fa'];
  let language = 'en', catalog = {};
  function t(key) {
    return Object.hasOwn(catalog, key) ? catalog[key] : key;
  }

  async function load(value) {
    const selected = languages.includes(value) ? value : 'en';
    let messages = {};
    if (selected !== 'zh-CN') {
      const response = await fetch(api.runtime.getURL('locales/' + selected + '.json'));
      if (!response.ok) throw Error('Could not read local messages');
      messages = await response.json();
    }
    language = selected;
    catalog = messages;
  }

  // A storage or translation failure must not stop the protection worker.
  const ready = api.storage.local.get('uiLanguage').then(data => load(data.uiLanguage)).catch(() => {
    language = 'zh-CN';
    catalog = {};
  });
  return Object.freeze({t, load, ready, get language() { return language; }});
})();
