'use strict';

(() => {
  const {api, $, run, read, save, grant, hasPermission, ruleName, sync} = MoeUI;
  let host, tabId, config, choice;

  $('settings').onclick = () => run(() => api.runtime.openOptionsPage());
  $('reload').onclick = () => run(async () => {
    await api.tabs.reload(tabId);
    window.close();
  });

  async function render(type) {
    const state = await sync(type, tabId);
    if (!host) return;
    config = await read();
    choice = MoeRules.resolve(config, host);
    const {rule, font, language} = choice;
    const permitted = await hasPermission(rule);
    const exact = rule?.match === 'exact';
    $('sitePanel').hidden = false;
    $('siteState').textContent = !permitted ? '待授权' : choice.group === 'native' ?
      '原生' : state.error ? '需检查' : '已授权';
    $('ruleHint').textContent = !rule ? '未匹配规则。选择分组可为此主机添加规则。' :
      (exact ? '精确匹配' : '子域匹配') + ' · ' + ruleName(rule);
    for (const button of document.querySelectorAll('[data-group]')) {
      const key = button.dataset.group;
      if (key !== 'native') button.textContent = config.groups[key].name;
      button.title = button.textContent;
      button.setAttribute('aria-pressed', key === choice.group);
    }
    $('fontState').textContent = font ? MoeRules.fonts[font] +
      (state.fontApplied ? ' · 已应用' : ' · 未应用') : '原生';
    $('languageState').textContent = language ? language +
      (state.languageReady ? ' · 刷新生效' : ' · 未就绪') : '原生';
    $('resetSite').hidden = !exact;
    $('grantSite').hidden = permitted;
    $('reload').hidden = !state.languageReady && type !== 'refresh';
  }

  async function change(group) {
    const rules = config.rules.filter(r => r.match !== 'exact' || r.host !== host);
    if (group) {
      const rule = {host, match: 'exact', group};
      const next = MoeRules.validate({...config, rules: [...rules, rule]});
      if (!await grant(rule)) throw new Error('未授权网站访问权限，规则保持原样。');
      await save(config, next);
    } else {
      await save(config, {...config, rules});
    }
    await render('refresh');
  }

  for (const button of document.querySelectorAll('[data-group]')) {
    button.onclick = () => run(() => {
      if (choice.group === button.dataset.group) return;
      if (choice.rule?.match === 'exact' &&
          ('font' in choice.rule || 'language' in choice.rule) &&
          !confirm('切换分组会移除此主机的单独偏好。继续吗？')) return;
      return change(button.dataset.group);
    });
  }
  $('resetSite').onclick = () => run(() => {
    if (('font' in choice.rule || 'language' in choice.rule) &&
        !confirm('移除精确规则会同时删除此主机的单独偏好。继续吗？')) return;
    return change();
  });
  $('grantSite').onclick = () => run(async () => {
    if (!await grant(choice.rule)) throw new Error('未授权网站访问权限。');
    await render('refresh');
  });

  run(async () => {
    const [tab] = await api.tabs.query({active: true, currentWindow: true});
    if (/^https?:\/\//.test(tab?.url ?? '')) {
      try {
        host = MoeRules.normalizeHost(new URL(tab.url).hostname);
        tabId = tab.id;
      } catch { /* Unsupported host. Keep the global controls available. */ }
    }
    $('host').textContent = host || '此页面不可用';
    if (!host) {
      $('siteState').hidden = true;
      $('ruleHint').textContent = '仅常规 HTTP 和 HTTPS 网页可用。浏览器内部页面或受限页面不适用。';
    }
    await render('status');
  });
})();
