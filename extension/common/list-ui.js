'use strict';

(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {api, $, read, node} = MoeUI;
  const {source, parse, validate, permissions, all, maxBytes, displayName, onlinePrefix} = MoeLists;
  let items = [], preview, busy = false;
  let config, deps = [], grants = [];
  const broad = node('details');
  const impact = node('div', '', 'preview');
  impact.id = 'listImpact';
  impact.setAttribute('aria-live', 'polite');
  $('listScope').after(broad, impact);
  const review = node('button', tr('检查并收回多余授权'), 'link');
  review.onclick = () => MoeAccess.review();
  review.hidden = true;
  $('listStatus').after(review);

  function status(message, error = false) {
    $('listStatus').classList.toggle('error', error);
    $('listStatus').textContent = message;
  }

  async function run(work) {
    if (busy) return;
    busy = true;
    $('sets').inert = true;
    try { await work(); }
    catch (error) { status(error.message, true); }
    finally {
      busy = false;
      $('sets').inert = false;
    }
  }

  function button(label, click) {
    const element = node('button', label, 'link');
    element.onclick = () => run(click);
    return element;
  }

  function reset() {
    preview = null;
    broad.replaceChildren();
    impact.replaceChildren();
    status('');
    $('listPreview').hidden = true;
    $('listFilter').value = '';
    $('listSample').textContent = '';
  }

  function updateAddress() {
    if (!$('sourceDetails').open || $('listSource').value !== 'meta') {
      $('sourceUrl').textContent = '';
      return;
    }
    if (!$('category').value.trim()) {
      $('sourceUrl').textContent = tr('输入分类名后，这里将显示完整下载地址。');
      return;
    }
    try { $('sourceUrl').textContent = source($('category').value); }
    catch (error) { $('sourceUrl').textContent = error.message; }
  }

  function showSource() {
    reset();
    const meta = $('listSource').value === 'meta';
    $('sourceDetails').hidden = !meta;
    $('sourceDetails').open = false;
    updateAddress();
    $('categoryBox').hidden = !meta;
    $('listFileBox').hidden = meta;
    $('listHelp').textContent = meta ?
      tr('点击「加载预览」时从 raw.githubusercontent.com 下载 .list，GitHub 可看到分类名和连接来源。仅手动更新。') :
      tr('支持 .mmr 编译包、.list、纯文本和简单 YAML。文本最多 5 MB。普通域名精确匹配，+.example.org 包含根域及子域。');
  }

  function sample() {
    const query = $('listFilter').value.trim().toLowerCase();
    const result = [];
    for (const line of preview.text.split('\n')) {
      if (line.includes(query)) result.push(line);
      if (result.length === 80) break;
    }
    $('listSample').textContent = result.join('\n') || tr('没有匹配的条目');
  }

  function download({name, text, compiled}) {
    const data = compiled ? MoeCompiled.bytes(compiled) : MoeCompiled.encode(text);
    const url = URL.createObjectURL(new Blob([data], {type: 'application/octet-stream'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = (displayName(name).replace(/[^a-z0-9._-]+/gi, '_')
      .replace(/\.(list|mmr|ya?ml|txt)$/i, '').slice(0, 90) || 'domains') + '.mmr';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  function details(title, entries) {
    const box = node('details');
    box.append(node('summary', title + ' · ' + entries.length), node('p', entries.join(tr('、'))));
    impact.append(box);
  }

  function showImpact() {
    if (!preview) return;
    impact.replaceChildren();
    const empty = !preview.count;
    $('applyList').disabled = $('exportList').disabled = empty;
    if (empty) {
      $('listScope').textContent = tr('已跳过所有条目，请逐项选择需要保留的域名。');
      return;
    }
    const requested = permissions(preview);
    const {added, activated} = MoeLists.impact(deps, grants, requested);
    $('listScope').textContent = (requested === all ?
      tr('超过 80 条，需要授权所有 HTTP 和 HTTPS 网站。仅对匹配目标应用规则。') :
      tr('仅请求列表内网站的 HTTP 和 HTTPS 访问权限。')) + tr('下方显示前 80 条匹配结果。');
    if (added.length) details(tr('需新增的网站权限'), added);
    else impact.append(node('p', tr('当前授权已覆盖本次申请。')));
    if (activated.length) details(tr('授权可能同时恢复以下项目'), activated);
    const group = $('listGroup').value;
    const conflicts = MoeLists.overlaps(preview, [...config.rules, ...items.filter(item => item.name !== preview.name)]
      .filter(item => item.group !== group));
    if (conflicts.length) {
      details(tr('与其他分组或原生规则重叠'), conflicts.map(item =>
        (item.host ? MoeUI.ruleName(item) : displayName(item.name)) + tr('（') + (config.groups[item.group]?.name ?? tr('原生')) + tr('）')));
      impact.append(node('p', tr('手动规则优先。列表之间先匹配精确域名，再匹配最具体的后缀，同等范围以新应用的为准。')));
    }
  }

  function showPreview(name, result, saved = false) {
    const replace = items.some(item => item.name === name);
    const choices = node('select');
    choices.multiple = true;
    choices.size = Math.min(result.broad.length, 6) || 1;
    broad.replaceChildren();
    broad.hidden = !result.broad.length;
    broad.open = false;
    if (result.broad.length) {
      const label = node('label', tr('仅保留选中的后缀，含其下所有网站。使用 Ctrl 或 ⌘ 可多选。'));
      for (const host of result.broad) choices.add(new Option(host, host, false, saved));
      label.append(choices);
      broad.append(node('summary', tr('公共后缀或托管域 · ') + result.broad.length +
        (saved ? tr(' 个，沿用已保存范围') : tr(' 个，默认全部跳过'))), label);
    }
    function recalculate() {
      const selected = new Set(Array.from(choices.selectedOptions, option => option.value));
      preview = {name, ...MoeLists.selectBroad(result, selected)};
      $('listSummary').textContent = displayName(name) + tr(' · 保留 ') + preview.count.toLocaleString() +
        tr(' 条 · 跳过 ') + preview.skipped + tr(' 条 · 重复 ') + preview.duplicates + tr(' 条') +
        (replace ? tr(' · 将替换同名规则集') : '');
      showImpact();
      sample();
      $('listPreview').hidden = false;
    }
    choices.onchange = recalculate;
    recalculate();
  }

  async function load() {
    reset();
    const remote = $('listSource').value === 'meta';
    if (!remote) {
      const file = $('listFile').files[0];
      if (!file) throw Error(tr('请选择本地规则集。'));
      if (/\.mrs$/i.test(file.name)) throw Error(tr('请先用项目的离线编译工具将 .mrs 域名规则转为 .mmr。'));
      const binary = /\.mmr$/i.test(file.name);
      if (file.size > (binary ? MoeCompiled.fileLimit : maxBytes)) throw Error(tr('列表过大，请选择较小的文件。'));
      const data = await file.arrayBuffer();
      showPreview(file.name, binary ? MoeLists.binaryPreview(new Uint8Array(data)) :
        parse(new TextDecoder('utf-8', {fatal: true}).decode(data)));
    } else {
      const url = source($('category').value);
      const origins = ['https://raw.githubusercontent.com/*'];
      if (!MoeAccess.confirmGrant(origins)) return;
      const granted = await api.permissions.request({origins});
      if (!granted) throw Error(tr('没有下载权限，可改用本地文件。'));
      review.hidden = false;
      status(tr('正在下载域名列表…'));
      let response;
      try {
        response = await fetch(url, {credentials: 'omit', redirect: 'error', cache: 'no-store',
          referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000)});
      } catch {
        throw Error(tr('无法连接到 GitHub。可下载 .list 文件后选择「本地文件」导入。'));
      }
      if (!response.ok) throw Error(tr('下载失败（HTTP ') + response.status + tr('），请检查分类名或使用本地文件。'));
      const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', {fatal: true});
      let size = 0, text = '';
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw Error(tr('列表超过 5 MB，请换用较小的分类。'));
        }
        text += decoder.decode(value, {stream: true});
      }
      ({origins: grants = []} = await api.permissions.getAll());
      showPreview(onlinePrefix + url.split('/').pop().slice(0, -5), parse(text + decoder.decode()));
    }
    status(tr('请核对列表和分组，再授权应用。'));
  }

  async function saved() {
    return (await api.storage.local.get('domainLists')).domainLists ?? [];
  }

  // Storage implementations can reorder object keys when reading back.
  function unchanged(rows, expected) {
    return Array.isArray(rows) && rows.length === expected.length && rows.every((row, i) =>
      row && row.name === expected[i].name && row.group === expected[i].group &&
      row.text === expected[i].text && row.compiled === expected[i].compiled);
  }

  async function commit(packed, deleting = false) {
    const previous = await saved();
    if (!unchanged(previous, items)) throw Error(tr('规则集已在其他页面更改，请刷新后重试。'));
    status(tr('正在应用规则集，请勿关闭设置页。自定义大型列表可能需要较长时间…'));
    review.hidden = false;
    const current = await read();
    if (packed.some(item => !MoeRules.isGroup(item.group, current.groups))) {
      throw Error(tr('分组已变动，请重新选择。'));
    }
    await api.storage.local.set({domainLists: packed});
    const state = await api.runtime.sendMessage({type: 'refresh'}).catch(() => null);
    if (!state || state.error) {
      if (deleting || !unchanged(await saved(), packed)) {
        reset();
        $('listPanel').hidden = true;
        await render();
        throw Error(state?.error || tr('规则集已更改，无法确认生效状态。请刷新后检查。'));
      }
      await api.storage.local.set({domainLists: previous});
      const restored = await api.runtime.sendMessage({type: 'refresh'});
      await render();
      throw Error(restored.error || tr('应用失败，已恢复之前的规则集。请核对多余授权。'));
    }
    reset();
    $('listPanel').hidden = true;
    await render();
    status(tr('规则集已更新。请刷新已打开的网站。删除规则集后可在上方权限列表中撤回授权。'));
  }

  async function apply() {
    const {name, compiled, text} = preview;
    const item = {name, group: $('listGroup').value, ...(compiled ? {compiled} : {text})};
    const checked = validate([...items.filter(old => old.name !== item.name), item], items, config.groups);
    const origins = permissions(preview);
    if (!MoeAccess.confirmGrant(origins)) return;
    if (!await api.permissions.request({origins})) throw Error(tr('没有获得授权，未更改规则集。'));
    review.hidden = false;
    await commit(MoeLists.serialize(checked));
  }

  async function render() {
    config = await read();
    const {groups} = config;
    const group = $('listGroup').value;
    $('listGroup').replaceChildren(...Object.entries(groups).map(([id, item]) => new Option(item.name, id)));
    if (MoeRules.isGroup(group, groups)) $('listGroup').value = group;
    const raw = await saved();
    items = MoeLists.validateSaved(raw, groups);
    const {tracking, fallback} = await api.storage.local.get(['tracking', 'fallback']);
    deps = MoeLists.dependencies(config.rules, items, tracking?.enabled, fallback);
    ({origins: grants = []} = await api.permissions.getAll());
    showImpact();
    $('listCount').textContent = items.length;
    $('listRows').replaceChildren();
    for (const item of items) {
      const granted = await api.permissions.contains({origins: permissions(item)});
      const row = node('div', '', 'entry card');
      const label = node('div');
      label.append(node('strong', displayName(item.name)), node('p', groups[item.group].name + ' · ' +
        (item.lines?.length ?? item.text.split('\n').length).toLocaleString() + tr(' 条') +
        (item.compiled ? tr(' · 已编译') : '') + (granted ? '' : tr(' · 授权不完整，已暂停'))));
      const tools = node('div', '', 'tools');
      tools.append(button(tr('查看 / 改组'), () => {
        reset();
        $('listPanel').hidden = false;
        $('listGroup').value = item.group;
        $('listSource').value = item.name.startsWith(onlinePrefix) ? 'meta' : 'file';
        if ($('listSource').value === 'meta') $('category').value = item.name.slice(onlinePrefix.length);
        showSource();
        showPreview(item.name, item.compiled ?
          MoeLists.binaryPreview(MoeCompiled.bytes(item.compiled)) : parse(item.text), true);
        status(tr('当前为已保存的内容。重新加载预览可更新列表。'));
        $('listPanel').scrollIntoView({block: 'nearest'});
      }), button(tr('导出 .mmr'), () => download(item)), button(tr('删除'), () => {
        if (confirm(tr('删除规则集「') + displayName(item.name) + tr('」？浏览器授权将保留。'))) {
          return commit(MoeLists.serialize(items.filter(other => other !== item)), true);
        }
      }));
      row.append(label, tools);
      $('listRows').append(row);
    }
  }

  $('addList').onclick = () => {
    $('listSource').value = 'file';
    $('listFile').value = '';
    $('category').value = '';
    showSource();
    $('listPanel').hidden = false;
    status('');
  };
  $('cancelList').onclick = () => { reset(); $('listPanel').hidden = true; status(''); };
  $('listSource').onchange = showSource;
  $('sourceDetails').ontoggle = updateAddress;
  $('category').oninput = () => { reset(); updateAddress(); };
  $('listFile').onchange = reset;
  $('previewList').onclick = () => run(load);
  $('exportList').onclick = () => run(() => download(preview));
  $('applyList').onclick = () => run(apply);
  $('listFilter').oninput = sample;
  $('listGroup').onchange = showImpact;
  function update() { if (!busy) run(render); }
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.config || changes.domainLists || changes.tracking || changes.fallback)) update();
  });
  api.permissions.onAdded.addListener(update);
  api.permissions.onRemoved.addListener(update);
  showSource();
  update();
})();
