'use strict';

(() => {
  const {api, $, read, run} = MoeUI;
  const group = $('zoneGroup'), address = $('zoneUrl'), save = $('zoneSave');
  const state = $('zoneState'), status = $('zoneMessage'), check = $('zoneCheck');
  let active, dirty = false, busy = false;

  function controls() {
    const enabled = Boolean(group.value);
    group.disabled = busy;
    address.disabled = busy || !enabled;
    save.disabled = busy || (!enabled && !active);
    save.textContent = !enabled ? '关闭自动检测' : '保存并检测';
    check.hidden = !active;
    check.disabled = busy || dirty;
    $('zoneDetails').hidden = !enabled;
  }

  async function render() {
    const [config, {exitZone}] = await Promise.all([read(), api.storage.local.get('exitZone')]);
    active = MoeExitZone.selection(exitZone);
    const selected = dirty ? group.value : active?.group ?? '';
    group.replaceChildren(new Option('关闭 · 使用各组原设置', ''),
      ...['personal', 'reading'].map(id => new Option(config.groups[id].name, id)));
    group.value = selected;
    if (!dirty) address.value = active?.url ?? MoeExitZone.standard;
    const current = MoeExitZone.effective(config, exitZone);
    state.textContent = current ? config.groups[current.group].name + ' · ' + current.value : '已关闭';
    if (current) {
      const last = exitZone.checked ? '上次成功检测于 ' + new Date(exitZone.checked).toLocaleString() : '尚未成功检测，暂用备用时区';
      $('zoneLast').textContent = (exitZone.failed ? '检测失败，保留 ' + current.value + '。' : '') + last + '。';
    }
    $('zoneLast').hidden = !current;
    for (const id of ['personal', 'reading']) {
      const note = $(id + 'ZoneNote');
      note.hidden = current?.group !== id;
      if (!note.hidden) note.textContent = '跟随出口 · ' + current.value + '。上方选择用作备用时区。';
    }
    controls();
  }

  async function submit(checkOnly) {
    if (busy) return;
    busy = true;
    controls();
    status.textContent = '正在更新…';
    try {
      let settings = null;
      if (!checkOnly && group.value) {
        let target;
        try { target = MoeExitZone.endpoint(address.value.trim()); }
        catch { throw Error('请使用 HTTPS 地址，不含账号、端口、查询参数或片段。'); }
        if (!MoeAccess.confirmGrant(target.origins) ||
            !await api.permissions.request({origins: target.origins})) throw Error('未授权检测服务，设置未更改。');
        settings = {group: group.value, url: target.url};
      }
      const result = await api.runtime.sendMessage(checkOnly ? {type:'checkExitZone'} : {type:'setExitZone', settings});
      dirty = false;
      if (!result || result.error) throw Error('未能确认时区已应用，请检查权限和站点保护状态。');
      status.textContent = !result.ok ? '检测未成功，请检查服务地址、访问权限和代理线路。' :
        (checkOnly || settings ? '检测成功。请刷新已打开的网页。' : '已恢复分组原设置。请刷新相关网页。');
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
