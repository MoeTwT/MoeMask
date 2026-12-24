'use strict';

(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {api, $, read, run} = MoeUI;
  const group = $('zoneGroup'), address = $('zoneUrl'), save = $('zoneSave');
  const state = $('zoneState'), status = $('zoneMessage'), check = $('zoneCheck');
  let active, dirty = false, busy = false;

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

  function controls() {
    const enabled = Boolean(group.value);
    group.disabled = busy;
    address.disabled = busy || !enabled;
    save.disabled = busy || (!enabled && !active);
    save.textContent = !enabled ? tr('关闭自动检测') : tr('保存并检测');
    check.hidden = !active;
    check.disabled = busy || dirty;
    $('zoneDetails').hidden = !enabled;
  }

  async function render() {
    const [config, {exitZone}] = await Promise.all([read(), api.storage.local.get('exitZone')]);
    active = MoeExitZone.selection(exitZone, config.groups);
    const selected = dirty ? group.value : active?.group ?? '';
    group.replaceChildren(new Option(tr('关闭 · 使用各组原设置'), ''),
      ...Object.keys(config.groups).map(id => new Option(config.groups[id].name, id)));
    group.value = MoeRules.isGroup(selected, config.groups) ? selected : '';
    if (!dirty) address.value = active?.urls.join('\n') ?? MoeExitZone.standard;
    const current = MoeExitZone.effective(config, exitZone);
    state.textContent = current ? config.groups[current.group].name + ' · ' + current.value : tr('已关闭');
    if (current) {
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
      note.hidden = current?.group !== id;
      if (!note.hidden) note.textContent = tr('跟随出口 · ') + current.value + tr('。上方选择用作备用时区。');
    }
    controls();
  }

  async function submit(checkOnly) {
    if (busy) return;
    busy = true;
    controls();
    status.textContent = tr('正在更新…');
    try {
      let settings = null;
      if (!checkOnly && group.value) {
        const urls = address.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        const target = MoeExitZone.selection({group:group.value, urls});
        if (!target) throw Error(tr('请填写 1 到 4 个不同主机的 HTTPS 地址，每行一个，不含账号、端口、查询参数或片段。'));
        if (!MoeAccess.confirmGrant(target.origins) ||
            !await api.permissions.request({origins: target.origins})) throw Error(tr('未授权检测服务，设置未更改。'));
        settings = {group: target.group, urls: target.urls};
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

  group.onchange = address.oninput = () => {
    dirty = true;
    status.textContent = '';
    controls();
  };
  save.onclick = () => run(() => submit(false), status);
  check.onclick = () => run(() => submit(true), status);
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.exitZone || changes.config)) run(render, status);
  });
  run(render, status);
})();
