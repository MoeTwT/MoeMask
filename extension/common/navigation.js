'use strict';

globalThis.MoeNavigation = (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  function settings(raw) {
    const enabled = raw?.enabled === true;
    return {enabled, unknown: enabled && raw.unknown === true};
  }

  function group(context, input) {
    if (!context || context.error) return null;
    let host;
    try { host = MoeRules.normalizeHost(input); } catch { return null; }
    const item = context.lists?.items[context.lists.lookup(host)];
    // Standalone protections do not establish a shared group identity.
    const grouped = MoeRules.isGroup(context.fallbackMode, context.config.groups);
    const fallback = item ? {host, group: item.group, match: 'list'} : grouped ? context.fallback : null;
    const choice = (context.resolve ?? MoeRules.resolver(context.config))(host, fallback);
    if (!choice.rule || choice.group === 'native') return null;
    if (choice.rule !== fallback && !context.granted[context.indices?.get(choice.rule) ?? context.config.rules.indexOf(choice.rule)]) return null;
    return choice.group;
  }

  function decision(context, options, source, target) {
    const from = options.enabled && group(context, source);
    if (!from) return 'off';
    const to = group(context, target);
    if (!to) return options.unknown ? 'unknown' : 'pass';
    return to === from ? 'pass' : 'cross';
  }

  // Runs only in the isolated top frame. Do not rewrite, replay or follow any
  // URL here. Confirm synchronously so the browser still owns the original click.
  function install(expectedHost, prompts = {}) {
    const tr = message => prompts[message] ?? message;
    if (location.hostname !== expectedHost) return false;
    const runtime = (globalThis.browser ?? chrome).runtime;
    const key = '__moeLinks';
    globalThis[key]?.();
    const controller = new AbortController();
    const cache = new Map();
    const capture = {capture: true, signal: controller.signal};

    function clear() {
      controller.abort();
      cache.clear();
      runtime.onMessage.removeListener(receive);
      delete globalThis[key];
    }
    function receive(message) {
      if (message.type === 'clearNavigation') clear();
    }
    function target(event) {
      if (!event.isTrusted || event.defaultPrevented) return;
      const link = event.composedPath().find(n => n instanceof HTMLAnchorElement || n instanceof HTMLAreaElement);
      if (!link || !link.hasAttribute('href') || link.hasAttribute('download')) return;
      try {
        const dest = new URL(link.href);
        if (['http:', 'https:'].includes(dest.protocol) && dest.hostname !== expectedHost) return dest.hostname;
      } catch { /* Leave non-URL links unchanged. */ }
    }
    function lookup(event) {
      const host = target(event);
      if (!host || cache.has(host)) return;
      if (cache.size >= 64) cache.delete(cache.keys().next().value);
      cache.set(host, 'pending');
      runtime.sendMessage({type: 'linkCheck', host}).then(result => {
        if (controller.signal.aborted || !cache.has(host)) return;
        if (result === 'off') clear();
        else if (['pass', 'cross', 'unknown'].includes(result)) cache.set(host, result);
        else cache.delete(host);
      }).catch(() => cache.delete(host));
    }
    function click(event) {
      if (event.type === 'auxclick' && event.button !== 1) return;
      const host = target(event);
      if (!host) return;
      const result = cache.get(host);
      if (result === 'pass') return;
      const reason = result === 'cross' ? tr('目标属于另一个分组。') :
        result === 'unknown' ? tr('目标未归组或未授权。') : tr('暂未确认目标分组。');
      if (!confirm('MoeMask · ' + reason + '\n' + expectedHost + ' → ' + host +
          tr('\n继续会使用当前浏览器的登录状态。要打开链接吗？'))) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }
    for (const type of ['pointerover', 'pointerdown', 'focusin']) addEventListener(type, lookup, capture);
    for (const type of ['click', 'auxclick']) addEventListener(type, click, capture);
    addEventListener('pageshow', e => { if (e.persisted) cache.clear(); }, capture);
    runtime.onMessage.addListener(receive);
    globalThis[key] = clear;
    return true;
  }
  function prompts() {
    return Object.fromEntries(['目标属于另一个分组。', '目标未归组或未授权。', '暂未确认目标分组。',
      '\n继续会使用当前浏览器的登录状态。要打开链接吗？'].map(key => [key, tr(key)]));
  }
  return Object.freeze({settings, group, decision, install, prompts});
})();

if (typeof document !== 'undefined' && document.getElementById('identities')) (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {api, $} = MoeUI;
  const enabled = $('linkWarnings'), unknown = $('warnUnknown'), status = $('navigationStatus');
  async function show() {
    const opts = MoeNavigation.settings((await api.storage.local.get('navigation')).navigation);
    enabled.checked = opts.enabled;
    unknown.checked = opts.unknown;
    enabled.disabled = false;
    unknown.disabled = !opts.enabled;
    status.textContent = opts.enabled ? tr('已开启提醒') : tr('已关闭');
  }
  function failure() {
    status.textContent = tr('无法确认，请刷新设置');
  }
  enabled.onchange = unknown.onchange = async () => {
    enabled.disabled = unknown.disabled = true;
    try {
      const navigation = MoeNavigation.settings({enabled: enabled.checked, unknown: unknown.checked});
      await api.storage.local.set({navigation});
      await show();
    } catch { failure(); }
  };
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.navigation) show().catch(failure);
  });
  show().catch(failure);
})();
