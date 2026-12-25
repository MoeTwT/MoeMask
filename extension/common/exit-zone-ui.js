'use strict';

(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {api, $, read, run, node} = MoeUI;
  const groups = $('zoneGroups'), fallback = $('zoneFallback');
  const address = $('zoneUrl'), save = $('zoneSave');
  const state = $('zoneState'), status = $('zoneMessage'), check = $('zoneCheck');
  let active, mode, defaultEnabled, dirty = false, busy = false;

  // This is the packaged text users can paste into their own dashboard.
  // Do not fetch project code from a remote provider or execute the template.
  const source = $('workerSource'), copy = $('copyWorker'), feedback = $('workerMessage');
  $('workerSetup').ontoggle = () => run(async () => {
    if (!$('workerSetup').open || source.value) return;
    const response = await fetch(api.runtime.getURL('worker-source.txt'));
    if (!response.ok) throw Error(tr('未能打开本地模板，请核对扩展安装包。'));
    source.value = await response.text();
    copy.disabled = false;
  }, feedback);
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(source.value);
      feedback.textContent = tr('代码已复制。部署后请将生成的 HTTPS 地址填入下方。');
    } catch {
      source.focus();
      source.select();
      feedback.textContent = tr('代码已选中，请手动复制。');
    }
  };

  function ids() {
    return Array.from(groups.querySelectorAll('input:checked'), input => input.value);
  }

  function controls() {
    const selected = ids();
    const enabled = Boolean(selected.length || (fallback.checked && defaultEnabled));
    $('zoneTargets').disabled = busy;
    fallback.disabled = !defaultEnabled && !fallback.checked;
    $('zoneFallbackHint').textContent = !defaultEnabled ? tr('请先启用下方的默认保护。默认保护关闭时，单独跟随暂停。') :
      selected.includes(mode) ? tr('默认保护已跟随上方所选分组，无需另选。') :
      tr('仅覆盖默认保护的时区，适用于任意分组、按网站固定媒体指纹或严格保护。');
    address.disabled = busy || !enabled;
    save.disabled = busy || (!enabled && !active);
    save.textContent = !enabled ? tr('关闭自动检测') : tr('保存并检测');
    check.hidden = !active || (!active.groups.length && !defaultEnabled);
    check.disabled = busy || dirty;
    $('zoneDetails').hidden = !enabled;
  }

  async function render() {
    const [config, local] = await Promise.all([read(), api.storage.local.get(['exitZone', 'fallback'])]);
    const {exitZone} = local;
    mode = local.fallback;
    defaultEnabled = Boolean(MoeRules.fallback(mode, config.groups));
    active = MoeExitZone.selection(exitZone, config.groups);
    const selected = dirty ? ids() : active?.groups ?? [];
    groups.replaceChildren(...Object.entries(config.groups).map(([id, group]) => {
      const label = node('label');
      const input = node('input');
      input.type = 'checkbox';
      input.autocomplete = 'off';
      input.value = id;
      input.checked = selected.includes(id);
      label.append(input, node('bdi', group.name));
      return label;
    }));
    if (!dirty) {
      fallback.checked = active?.fallback ?? false;
      address.value = active?.urls.join('\n') ?? MoeExitZone.standard;
    }
    const current = MoeExitZone.effective(config, exitZone, mode);
    state.textContent = tr('已关闭');
    if (current) {
      const values = new Set(Object.values(current.groups));
      if (current.fallback) values.add(current.fallback);
      const targets = active.groups.map(id => config.groups[id].name);
      if (current.fallback) targets.push(tr('默认保护'));
      const scope = targets.length === 1 ? targets[0] : tr('已选择') + ' ' + targets.length;
      state.textContent = scope + ' · ' + (values.size === 1 ? [...values][0] : tr('各自的备用时区'));
      const last = exitZone.checked ? tr('上次成功检测于 ') + new Date(exitZone.checked).toLocaleString() : tr('尚未成功检测，暂用备用时区');
      const blocked = active.urls.filter((_, i) => exitZone.cooldowns?.[i] > Date.now()).length;
      const source = active.urls.includes(exitZone.lastSource) ? tr('上次请求 · ') + new URL(exitZone.lastSource).hostname + tr('。') : '';
      $('zoneLast').classList.toggle('warning', Boolean(exitZone.failed));
      $('zoneLast').textContent = (exitZone.failed ? tr('检测未成功，当前值可能已过期。') : '') + last + tr('。') + source +
        (blocked ? blocked + tr(' 个服务暂时限流或不可用。') : '');
    }
    $('zoneLast').hidden = !current;
    for (const id of Object.keys(config.groups)) {
      const note = $(id + 'ZoneNote');
      if (!note) continue;
      note.hidden = !current?.groups[id];
      if (!note.hidden) note.textContent = tr('跟随出口 · ') + current.groups[id] + tr('。上方选择用作备用时区。');
    }
    controls();
  }

  async function submit(checkOnly) {
    if (busy) return;
    busy = true;
    controls();
    status.classList.remove('error');
    status.textContent = tr('正在更新…');
    try {
      let settings = null;
      const selected = ids();
      if (!checkOnly && (selected.length || (fallback.checked && defaultEnabled))) {
        const urls = address.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        const target = MoeExitZone.selection({groups:selected, fallback:fallback.checked, urls});
        if (!target) throw Error(tr('请填写 1 到 4 个不同主机的 HTTPS 地址，每行一个，不含账号、端口、查询参数或片段。'));
        if (!MoeAccess.confirmGrant(target.origins) ||
            !await api.permissions.request({origins: target.origins})) throw Error(tr('未授权检测服务，设置未更改。'));
        settings = {groups: target.groups, fallback: target.fallback, urls: target.urls};
      }
      const result = await api.runtime.sendMessage(checkOnly ? {type:'checkExitZone'} : {type:'setExitZone', settings});
      dirty = false;
      if (!result || result.error) throw Error(tr('未能确认时区已应用，请检查权限和站点保护状态。'));
      status.textContent = !result.ok ? tr('检测未成功，请检查服务地址、访问权限和代理线路。') :
        (checkOnly || settings ? tr('检测成功。请刷新已打开的网页。') : tr('已恢复分组原设置。请刷新相关网页。'));
    } finally {
      busy = false;
      await render();
    }
  }

  $('zoneTargets').onchange = address.oninput = () => {
    dirty = true;
    status.textContent = '';
    controls();
  };
  save.onclick = () => run(() => submit(false), status);
  check.onclick = () => run(() => submit(true), status);
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.exitZone || changes.config || changes.fallback)) run(render, status);
  });
  run(render, status);
})();
