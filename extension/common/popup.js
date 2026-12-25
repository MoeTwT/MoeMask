'use strict';

(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {api, $, run, read, save, grant, hasPermission, ruleName, sync} = MoeUI;
  const {node, fingerprintLabels, hasOverrides, describe} = MoeUI;
  const {guardLabels, guardKeys, guardSummary} = MoeUI;
  let host, origin, tabId, config, choice, defaultPending, loginTimer;

  const manifest = api.runtime.getManifest();
  const firefox = Boolean(manifest.browser_specific_settings?.gecko);
  MoeUpdates.reminder(api.storage.local, firefox, manifest.version).then(latest => {
    if (!latest) return;
    const unpacked = !firefox && api.runtime.id !== MoeUpdates.chromeID;
    const link = $('newVersion');
    link.textContent = tr('新版 v') + latest.version + tr(' · 下载') +
      (unpacked ? tr('解压版 ZIP') : firefox ? tr('签名 XPI') : tr('签名 CRX')) + ' ↗';
    link.href = unpacked ? latest.zip : latest.link;
    link.hidden = false;
  }).catch(() => { /* Update availability must not block privacy controls. */ });

  for (const page of ['requests', 'check']) $(page).onclick = () => run(() => {
    const query = host && Number.isInteger(tabId) ? '?tab=' + tabId : '';
    return api.tabs.create({url: api.runtime.getURL(page + '.html') + query});
  });
  $('aboutPage').onclick = () => run(() => api.tabs.create({url: api.runtime.getURL('about.html')}));
  $('settings').onclick = () => run(() => api.runtime.openOptionsPage());
  $('reload').onclick = () => run(async () => {
    await api.tabs.reload(tabId);
    window.close();
  });

  function showFingerprint(ready) {
    const {count, values, identity} = describe(choice);
    $('fingerprintState').textContent = !count ? tr('原生') :
      count + tr(' 项 · ') + (ready ? tr('已注册，刷新后验证') : tr('未就绪'));
    const rows = Object.entries(fingerprintLabels).map(([key, name]) => {
      const row = node('div');
      const overridden = choice.rule && choice.rule.match !== 'default' && Object.hasOwn(choice.rule, key);
      if (key === 'timezone' && !$('checkExitZone').hidden) values[key] = choice.timezone + tr(' · 跟随出口');
      const text = node('dd', (overridden ? tr('单站 · ') : '') + values[key]);
      if (key === 'memory' && choice.memory && !('deviceMemory' in navigator)) {
        text.append(tr('（接口不可用）'));
      }
      if ((key === 'ua' || key === 'os') && choice[key] && !identity) {
        text.append(tr('（无法联动）'));
      }
      row.append(node('dt', name), text);
      return row;
    });
    if (MoeRules.linkedHints(choice, identity)) {
      const row = node('div');
      row.append(node('dt', 'Client Hints'), node('dd', tr('限制设备提示（联动）')));
      rows.push(row);
    }
    $('fingerprintList').replaceChildren(...rows);
  }

  function showGuard(ready, permitted) {
    const noFramePrefs = ['match', 'top'].includes(choice.frames) && !choice.language && !describe(choice).count
      && !guardKeys.some(key => key !== 'frames' && choice[key]);
    const status = !permitted ? tr('待授权') : noFramePrefs ? tr('未选择可应用的偏好') :
      ready ? tr('刷新后验证') : tr('未就绪');
    const summary = guardSummary(choice);
    $('guardState').textContent = summary === tr('原生') ? summary : summary + ' · ' + status;
    const rows = guardKeys.map(key => {
      const row = node('div');
      const overridden = choice.rule && choice.rule.match !== 'default' && Object.hasOwn(choice.rule, key);
      const value = key === 'hints' && !choice.hints ?
        (MoeRules.linkedHints(choice, describe(choice).identity) ? tr('限制设备提示（联动）') : tr('原生')) :
        MoeRules.protections[key][choice[key] ?? ''];
      row.append(node('dt', guardLabels[key]), node('dd', (overridden ? tr('单站 · ') : '') + value));
      return row;
    });
    $('guardList').replaceChildren(...rows);
  }

  function showLogin(state) {
    clearInterval(loginTimer);
    const box = $('login'), button = $('toggleLogin'), time = $('loginTime');
    const active = Boolean(state.loginUntil);
    box.hidden = !state.loginAvailable && !active;
    box.classList.toggle('active', active);
    box.open = active;
    time.textContent = '';
    button.textContent = active ? tr('立即恢复并刷新') : tr('放行 5 分钟并刷新');
    button.onclick = () => run(async () => {
      button.disabled = true;
      try {
        const ok = await api.runtime.sendMessage({type:'setLogin', tabId, origin, enable: !active});
        if (!ok) {
          await render('status');
          throw Error(tr('临时登录状态已变更或操作失败，请检查当前页面。'));
        }
        window.close();
      } finally { button.disabled = false; }
    });
    if (active) {
      const tick = () => {
        const remaining = Math.ceil((state.loginUntil - Date.now()) / 1000);
        if (remaining <= 0) {
          clearInterval(loginTimer);
          time.textContent = tr('已到期，请刷新网页');
          // Keep the restore action until the background confirms removal.
        } else {
          time.textContent = Math.floor(remaining / 60) + ':' + String(remaining % 60).padStart(2, '0');
        }
      };
      loginTimer = setInterval(tick, 1000);
      tick();
    }
  }

  async function render(type) {
    const state = await sync(type, tabId);
    if (!host) return;
    if (state.host && state.host.replace(/\.$/, '') !== host) {
      $('sitePanel').hidden = true;
      $('siteState').textContent = tr('页面已变更');
      $('ruleHint').textContent = tr('请重新打开扩展，检查当前站点。');
      return;
    }
    config = await read();
    const source = state.list?.host.replace(/\.$/, '') === host ? state.list : null;
    const fallback = source ? {group: source.group, match: 'list', host} : MoeRules.fallback(state.fallback, config.groups);
    choice = MoeRules.resolve(config, host, fallback);
    $('checkExitZone').hidden = !state.exitTimezone;
    if (state.exitTimezone) choice.timezone = state.exitTimezone;
    const {rule, font, language} = choice;
    $('navigationState').hidden = !state.navigation;
    $('navigationState').textContent = state.navigation || '';
    const isDefault = rule?.match === 'default';
    defaultPending = !rule && state.fallbackPending;
    const permitted = !defaultPending && (isDefault || rule?.match === 'list' || await hasPermission(rule));
    const exact = rule?.match === 'exact';
    $('sitePanel').hidden = false;
    $('siteState').textContent = !permitted ? tr('待授权') : choice.group === 'native' ?
      tr('原生') : state.error ? tr('需检查') : tr('已授权');
    $('ruleHint').textContent = defaultPending ? tr('默认保护已暂停，请在设置中重新授权。') :
      isDefault ? tr('默认保护 · ') + MoeRules.fallbackLabel(state.fallback, config.groups) +
          (state.rotationDays ? tr(' · 媒体指纹') + MoeRules.rotationLabel(state.rotationDays) + tr('轮换') : '') +
        tr('。选择下方选项可为本站添加精确规则。') :
      !rule ? tr('未匹配规则。选择分组可为此主机添加规则。') :
      rule.match === 'list' ? tr('规则集 · ') + source.name :
      (exact ? tr('精确匹配') : tr('域名匹配')) + ' · ' + ruleName(rule);
    showLogin(state);
    const options = $('siteGroups');
    options.replaceChildren();
    for (const [id, group] of Object.entries({native: {name: tr('原生')}, ...config.groups})) {
      const button = node('button', group.name);
      button.dataset.group = id;
      button.title = group.name;
      button.setAttribute('aria-pressed', !isDefault && !defaultPending && id === choice.group);
      button.onclick = () => run(() => selectGroup(id));
      options.append(button);
    }
    const selected = options.querySelector('[aria-pressed="true"]');
    if (selected) options.scrollTop = selected.offsetTop - (options.clientHeight - selected.offsetHeight) / 2;
    $('fontState').textContent = font ? MoeRules.fonts[font] +
      (state.fontApplied ? tr(' · 已应用') : tr(' · 未应用')) : tr('原生');
    $('languageState').textContent = language ? language +
      (state.languageReady ? tr(' · 已注册，刷新后验证') : tr(' · 未就绪')) : tr('原生');
    showFingerprint(state.fingerprintReady);
    showGuard(state.fingerprintReady && !state.error, permitted);
    if (state.loginUntil) $('guardState').textContent = tr('临时登录中 · 下方为原设置');
    $('resetSite').hidden = !exact;
    $('grantSite').hidden = permitted;
    $('grantSite').textContent = defaultPending ? tr('前往默认保护设置') : tr('授权此规则');
    $('reload').hidden = !state.languageReady && !state.fingerprintReady && type !== 'refresh';
  }

  $('checkExitZone').onclick = () => run(async () => {
    const button = $('checkExitZone');
    button.disabled = true;
    try {
      const result = await api.runtime.sendMessage({type:'checkExitZone'});
      await render('status');
      if (!result?.ok) throw Error(tr('检测或应用失败，请到设置中检查出口时区。'));
      MoeUI.notice(tr('时区已更新，请刷新网页。'));
    } finally { button.disabled = false; }
  });

  async function change(group) {
    const rules = config.rules.filter(r => r.match !== 'exact' || r.host !== host);
    if (group) {
      const rule = {host, match: 'exact', group};
      const next = MoeRules.validate({...config, rules: [...rules, rule]});
      if (!await grant(rule)) throw new Error(tr('未授权网站访问权限，规则保持原样。'));
      await save(config, next);
    } else {
      await save(config, {...config, rules});
    }
    await render('refresh');
  }

  function selectGroup(id) {
    if (!defaultPending && choice.rule?.match !== 'default' && choice.group === id) return;
    if (choice.rule?.match === 'exact' &&
        hasOverrides(choice.rule) &&
        !confirm(tr('切换分组会移除此主机的单独偏好。继续吗？'))) return;
    return change(id);
  }
  $('resetSite').onclick = () => run(() => {
    if (hasOverrides(choice.rule) &&
        !confirm(tr('移除精确规则会同时删除此主机的单独偏好。继续吗？'))) return;
    return change();
  });
  $('grantSite').onclick = () => run(async () => {
    if (defaultPending) return api.tabs.create({url: api.runtime.getURL('options.html#fallback')});
    if (!choice.rule || choice.rule.match === 'default') return;
    if (!await grant(choice.rule)) throw new Error(tr('未授权网站访问权限。'));
    await render('refresh');
  });

  run(async () => {
    const [tab] = await api.tabs.query({active: true, currentWindow: true});
    if (/^https?:\/\//.test(tab?.url ?? '')) {
      try {
        host = MoeRules.normalizeHost(new URL(tab.url).hostname);
        origin = new URL(tab.url).origin;
        tabId = tab.id;
      } catch { /* Unsupported host. Keep the global controls available. */ }
    }
    $('host').textContent = host || tr('此页面不可用');
    if (!host) {
      $('siteState').hidden = true;
      $('ruleHint').textContent = tr('仅常规 HTTP 和 HTTPS 网页可用。浏览器内部页面或受限页面不适用。');
    }
    await render('status');
  });
})();
