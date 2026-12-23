'use strict';

(() => {
  const {api, $, read, node} = MoeUI;
  const {source, parse, validate, permissions, all, maxBytes, displayName, onlinePrefix} = MoeLists;
  let items = [], snapshot, preview, busy = false;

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
      $('sourceUrl').textContent = '输入分类名后，这里将显示完整下载地址。';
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
      '点击「加载预览」时从 raw.githubusercontent.com 下载 .list，GitHub 可看到分类名和连接来源。仅手动更新。' :
      '支持 .mmr 编译包、.list、纯文本和简单 YAML。文本最多 5 MB。普通域名精确匹配，+.example.org 包含根域及子域。';
  }

  function sample() {
    const query = $('listFilter').value.trim().toLowerCase();
    const result = [];
    for (const line of preview.text.split('\n')) {
      if (line.includes(query)) result.push(line);
      if (result.length === 80) break;
    }
    $('listSample').textContent = result.join('\n') || '没有匹配的条目';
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

  function showPreview(name, result) {
    preview = {name, text: result.text, compiled: result.compiled};
    const replace = items.some(item => item.name === name);
    $('listSummary').textContent = displayName(name) + ' · ' + result.count.toLocaleString() + ' 条 · 跳过 ' +
      result.skipped + ' 条 · 重复 ' + result.duplicates + ' 条' + (replace ? ' · 将替换同名规则集' : '');
    const scope = permissions(preview) === all ?
      '超过 80 条，需要授权所有 HTTP 和 HTTPS 网站。仅对匹配目标应用规则。' :
      '需要授予列表内网站的 HTTP 和 HTTPS 访问权限。';
    $('listScope').textContent = scope + (result.broad.length ?
      '含 ' + result.broad.length + ' 个公共后缀或托管域，例如 ' + result.broad.slice(0, 4).join('、') + '，将覆盖其下各站点。' : '') +
      '下方显示前 80 条匹配结果。';
    sample();
    $('listPreview').hidden = false;
  }

  async function load() {
    reset();
    reset();
    const remote = $('listSource').value === 'meta';
    if (!remote) {
      const file = $('listFile').files[0];
      if (!file) throw Error('请选择本地规则集。');
      if (/\.mrs$/i.test(file.name)) throw Error('请先用项目的离线编译工具将 .mrs 域名规则转为 .mmr。');
      const binary = /\.mmr$/i.test(file.name);
      if (file.size > (binary ? MoeCompiled.fileLimit : maxBytes)) throw Error('列表过大，请选择较小的文件。');
      const data = await file.arrayBuffer();
      showPreview(file.name, binary ? MoeLists.binaryPreview(new Uint8Array(data)) :
        parse(new TextDecoder('utf-8', {fatal: true}).decode(data)));
    } else {
      const url = source($('category').value);
      const granted = await api.permissions.request({origins: ['https://raw.githubusercontent.com/*']});
      if (!granted) throw Error('没有下载权限，可改用本地文件。');
      status('正在下载域名列表…');
      let response;
      try {
        response = await fetch(url, {credentials: 'omit', redirect: 'error', cache: 'no-store',
          referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30000)});
      } catch {
        throw Error('无法连接到 GitHub。可下载 .list 文件后选择「本地文件」导入。');
      }
      if (!response.ok) throw Error('下载失败（HTTP ' + response.status + '），请检查分类名或使用本地文件。');
      const reader = response.body.getReader(), decoder = new TextDecoder('utf-8', {fatal: true});
      let size = 0, text = '';
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw Error('列表超过 5 MB，请换用较小的分类。');
        }
        text += decoder.decode(value, {stream: true});
      }
      showPreview(onlinePrefix + url.split('/').pop().slice(0, -5), parse(text + decoder.decode()));
    }
    status('请核对列表和分组，再授权应用。');
  }

  async function saved() {
    return (await api.storage.local.get('domainLists')).domainLists ?? [];
  }

  async function commit(next) {
    const packed = MoeLists.serialize(validate(next, items));
    const previous = await saved();
    if (JSON.stringify(previous) !== snapshot) throw Error('规则集已在其他页面更改，请刷新后重试。');
    status('正在应用规则集，大型列表在 Chrome 中可能需要一分钟，请勿关闭设置页…');
    await api.storage.local.set({domainLists: packed});
    const state = await api.runtime.sendMessage({type: 'refresh'}).catch(() => null);
    if (!state || state.error) {
      await api.storage.local.set({domainLists: previous});
      const restored = await api.runtime.sendMessage({type: 'refresh'});
      throw Error(restored.error || '应用失败，已恢复之前的规则集。请减少规则数量后重试。');
    }
    reset();
    $('listPanel').hidden = true;
    await render();
    status('规则集已更新。请刷新已打开的网站。删除规则集后可在上方权限列表中撤回授权。');
  }

  async function apply() {
    const {name, compiled, text} = preview;
    const item = {name, group: $('listGroup').value, ...(compiled ? {compiled} : {text})};
    if (!await api.permissions.request({origins: permissions(preview)})) throw Error('没有获得授权，未更改规则集。');
    await commit([...items.filter(old => old.name !== item.name), item]);
  }

  async function render() {
    const {groups} = await read();
    const group = $('listGroup').value;
    $('listGroup').replaceChildren(...Object.entries(groups).map(([id, item]) => new Option(item.name, id)));
    if (group) $('listGroup').value = group;
    const raw = await saved();
    items = validate(raw, items);
    snapshot = JSON.stringify(raw);
    $('listCount').textContent = items.length;
    $('listRows').replaceChildren();
    for (const item of items) {
      const granted = await api.permissions.contains({origins: permissions(item)});
      const row = node('div', '', 'entry card');
      const label = node('div');
      label.append(node('strong', displayName(item.name)), node('p', groups[item.group].name + ' · ' +
        (item.lines?.length ?? item.text.split('\n').length).toLocaleString() + ' 条' +
        (item.compiled ? ' · 已编译' : '') + (granted ? '' : ' · 授权不完整，已暂停')));
      const tools = node('div', '', 'tools');
      tools.append(button('查看 / 改组', () => {
        reset();
        $('listPanel').hidden = false;
        $('listGroup').value = item.group;
        $('listSource').value = item.name.startsWith(onlinePrefix) ? 'meta' : 'file';
        if ($('listSource').value === 'meta') $('category').value = item.name.slice(onlinePrefix.length);
        showSource();
        showPreview(item.name, item.compiled ?
          MoeLists.binaryPreview(MoeCompiled.bytes(item.compiled)) : parse(item.text));
        status('当前为已保存的内容。重新加载预览可更新列表。');
        $('listPanel').scrollIntoView({block: 'nearest'});
      }), button('导出 .mmr', () => download(item)), button('删除', () => {
        if (confirm('删除规则集「' + displayName(item.name) + '」？浏览器授权将保留。')) {
          return commit(items.filter(other => other !== item));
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
  function update() { if (!busy) run(render); }
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.config || changes.domainLists)) update();
  });
  api.permissions.onAdded.addListener(update);
  api.permissions.onRemoved.addListener(update);
  showSource();
  update();
})();
