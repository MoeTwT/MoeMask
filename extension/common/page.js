'use strict';

(() => {
  const modules = document.currentScript.dataset.modules.split(' ');
  // Literal imports keep the set of executable files fixed at build time.
  const loaders = {
    'about.js': () => import('./about.js'),
    'check-probe.js': () => import('./check-probe.js'),
    'check.js': () => import('./check.js'),
    'compiled.js': () => import('./compiled.js'),
    'containers.js': () => import('./containers.js'),
    'exit-zone-ui.js': () => import('./exit-zone-ui.js'),
    'exit-zone.js': () => import('./exit-zone.js'),
    'list-ui.js': () => import('./list-ui.js'),
    'lists.js': () => import('./lists.js'),
    'navigation.js': () => import('./navigation.js'),
    'options.js': () => import('./options.js'),
    'popup.js': () => import('./popup.js'),
    'psl.js': () => import('./psl.js'),
    'requests.js': () => import('./requests.js'),
    'rules.js': () => import('./rules.js'),
    'startup.js': () => import('./startup.js'),
    'templates.js': () => import('./templates.js'),
    'tracking-ui.js': () => import('./tracking-ui.js'),
    'tracking.js': () => import('./tracking.js'),
    'ui.js': () => import('./ui.js'),
    'updates.js': () => import('./updates.js'),
  };
  const api = globalThis.browser ?? chrome;
  const {t, ready} = MoeI18n;

  // Only translate the packaged template, before any user or site data is
  // inserted. Attribute values, option IDs and input values remain stable.
  function localize(root) {
    const text = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (text.nextNode()) {
      const item = text.currentNode;
      const key = item.data.trim();
      if (key) item.data = item.data.replace(key, () => t(key));
    }
    for (const element of root.querySelectorAll('[title], [aria-label], [placeholder], [alt]')) {
      for (const name of ['title','aria-label','placeholder','alt']) {
        if (element.hasAttribute(name)) element.setAttribute(name, t(element.getAttribute(name)));
      }
    }
    for (const template of root.querySelectorAll('template')) localize(template.content);
  }

  function languageSelector(language) {
    const select = document.getElementById('uiLanguage');
    if (!select) return;
    document.getElementById('uiLanguageLabel').textContent = t('界面语言');
    select.value = language;
    select.onchange = async () => {
      if (select.value === language) return;
      if (!confirm(t('切换界面语言将重新加载设置页，未保存的修改会丢失。继续吗？'))) {
        select.value = language;
        return;
      }
      select.disabled = true;
      try {
        await api.storage.local.set({uiLanguage:select.value});
        location.reload();
      } catch {
        select.value = language;
        select.disabled = false;
        alert(t('无法保存界面语言。'));
      }
    };
  }

  async function start() {
    await ready;
    const {language} = MoeI18n;
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'fa' ? 'rtl' : 'ltr';
    localize(document);
    languageSelector(language);
    for (const file of modules) {
      if (!Object.hasOwn(loaders, file)) throw Error('Unexpected page module');
      await loaders[file]();
    }
  }
  start().catch(error => {
    console.error(error);
    const warning = document.createElement('p');
    warning.setAttribute('role', 'alert');
    warning.textContent = t('页面加载失败，请重新打开扩展。');
    document.body.prepend(warning);
  }).finally(() => document.documentElement.classList.remove('localizing'));
})();
