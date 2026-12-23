'use strict';

(() => {
  const {api, $, read, node} = MoeUI;
  const {source, parse, validate, permissions, all, maxBytes, displayName, onlinePrefix} = MoeLists;
  let items = [], preview, busy = false;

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
    $('listPreview').hidden = true;
    $('listFilter').value = '';
    $('listSample').textContent = '';
  }

  function updateAddress() {
    if (!$('sourceDetails').open || $('listSource').value !== 'meta') {
      $('sourceUrl').textContent = '';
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
      '支持 .list、纯文本和简单 YAML 域名列表，最大 5 MB。+.example.org 包含根域及子域，普通域名只匹配自身。';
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

  function showPreview(name, text) {
    const result = parse(text);
    preview = {name, text: result.text};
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
    const remote = $('listSource').value === 'meta';
    if (!remote) {
      const file = $('listFile').files[0];
      if (!file || file.size > maxBytes) throw Error('请选择不超过 5 MB 的列表文件。');
      showPreview(file.name, await file.text());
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
      showPreview(onlinePrefix + url.split('/').pop().slice(0, -5), text + decoder.decode());
    }
    status('请核对列表和分组，再授权应用。');
  }

  async function saved() {
    return (await api.storage.local.get('domainLists')).domainLists ?? [];
  }

  async function commit(next) {
    validate(next);
    const previous = await saved();
    if (JSON.stringify(previous) !== JSON.stringify(items)) throw Error('规则集已在其他页面更改，请刷新后重试。');
    status('正在应用规则集，大型列表在 Chrome 中可能需要一分钟，请勿关闭设置页…');
    await api.storage.local.set({domainLists: next});
    const state = await api.runtime.sendMessage({type: 'refresh'});
    if (state.error) {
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
    const item = {...preview, group: $('listGroup').value};
    if (!await api.permissions.request({origins: permissions(item)})) throw Error('没有获得授权，未更改规则集。');
    await commit([...items.filter(old => old.name !== item.name), item]);
  }

  async function render() {
    const {groups} = await read();
    const group = $('listGroup').value;
    $('listGroup').replaceChildren(...Object.entries(groups).map(([id, item]) => new Option(item.name, id)));
    if (group) $('listGroup').value = group;
    items = await saved();
    $('listCount').textContent = items.length;
    $('listRows').replaceChildren();
    for (const item of items) {
      const granted = await api.permissions.contains({origins: permissions(item)});
      const row = node('div', '', 'entry card');
      const label = node('div');
      label.append(node('strong', displayName(item.name)), node('p', groups[item.group].name + ' · ' +
        item.text.split('\n').length.toLocaleString() + ' 条' + (granted ? '' : ' · 授权不完整，已暂停')));
      const tools = node('div', '', 'tools');
      tools.append(button('查看 / 改组', () => {
        reset();
        $('listPanel').hidden = false;
        $('listGroup').value = item.group;
        $('listSource').value = item.name.startsWith(onlinePrefix) ? 'meta' : 'file';
        if ($('listSource').value === 'meta') $('category').value = item.name.slice(onlinePrefix.length);
        showSource();
        showPreview(item.name, item.text);
        status('当前为已保存的内容。重新加载预览可更新列表。');
        $('listPanel').scrollIntoView({block: 'nearest'});
      }), button('删除', () => {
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
