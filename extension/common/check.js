'use strict';

globalThis.MoeCheck = (() => {
  const fields = {
    ua: '浏览器标识 UA', platform: '平台', oscpu: '系统标识', language: '语言',
    screen: '屏幕尺寸', viewport: '页面可视区域', dpr: '设备像素比', timezone: '时区',
    cpu: '逻辑处理器数', memory: '设备内存（GB）', touch: '最大触控点数',
  };
  const hints = {
    uaData: 'userAgentData', hints: '浏览器品牌', hintPlatform: '平台',
    entropy: '高熵提示', arch: '架构', bits: '位数', platformVersion: '系统版本',
  };
  const samples = {
    canvas: ['Canvas', 'getImageData'],
    webgl: ['WebGL 2', 'readPixels'],
    audio: ['离线音频', 'OfflineAudioContext'],
  };
  const messages = {unavailable: '不可用', denied: '访问被拒', error: '读取失败'};

  // Treat MAIN results as arbitrary website input. Only retain bounded strings
  // under known keys. The page cannot supply status text, styles or markup.
  function clean(result) {
    if (!result?.values || typeof result.values !== 'object') throw new Error('Missing values');
    const report = {values: {}};
    for (const key of Object.keys({...fields, ...hints})) {
      const raw = result.values[key];
      if (typeof raw === 'string') {
        report.values[key] = raw.slice(0, 512).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim();
      }
    }
    for (const key of Object.keys(samples)) {
      const pair = result[key];
      if (!Array.isArray(pair) || pair.length !== 2) throw new Error('Invalid sample count');
      const [a, b] = pair;
      for (const item of [a, b]) {
        if (typeof item !== 'string' || (!/^[0-9a-f]{8}$/.test(item) && !Object.hasOwn(messages, item))) {
          throw new Error('Invalid sample');
        }
      }
      const comparable = !messages[a] && !messages[b];
      const state = comparable ? a === b ? '两次一致' : '两次不同' : a === b ? messages[a] : '无法比较';
      const style = comparable ? a === b ? 'same' : 'different' : 'unknown';
      report[key] = {state, style, readings: [messages[a] ?? a, messages[b] ?? b]};
    }
    return report;
  }

  async function authorized(api, tab) {
    if (!Number.isInteger(tab?.id) || tab.id < 0 || tab.discarded || !/^https?:\/\//.test(tab.url ?? '')) return null;
    try {
      const url = new URL(tab.url);
      const origins = [url.protocol + '//' + url.hostname + '/*'];
      if (await api.permissions.contains({origins})) return {id: tab.id, origin: url.origin};
    } catch { /* Missing permission or unsupported URL. */ }
    return null;
  }

  async function inspect(api, target) {
    if (!target) return clean(await MoeProbe(location.origin));
    const {id, origin} = target;
    async function verify() {
      const current = await authorized(api, await api.tabs.get(id));
      if (current?.origin !== origin) throw new Error('Site or permission changed');
    }
    await verify();
    const [main] = await api.scripting.executeScript({
      target: {tabId: id, frameIds: [0]}, world: 'MAIN', func: MoeProbe, args: [origin],
    });
    await verify();
    if (main?.frameId !== 0 || main.error) throw new Error('No main frame result');
    return clean(main.result);
  }

  return {fields, hints, samples, clean, authorized, inspect};
})();

if (typeof document !== 'undefined') (() => {
  const api = globalThis.browser ?? chrome;
  const {fields, hints, samples, authorized, inspect} = MoeCheck;
  const $ = id => document.getElementById(id);
  const selector = $('target');
  const targets = new Map();
  const requested = new URLSearchParams(location.search).get('tab');
  if (location.search) history.replaceState(null, '', location.pathname);

  function node(tag, text, style) {
    const item = document.createElement(tag);
    item.textContent = text;
    if (style) item.className = style;
    return item;
  }

  function row(label, value) {
    const item = document.createElement('div');
    item.append(node('dt', label), node('dd', value || '未读到'));
    return item;
  }

  function show(report, target) {
    $('source').textContent = target ? target.origin : '扩展本地环境';
    for (const [box, labels] of [['values', fields], ['hints', hints]]) {
      $(box).replaceChildren(...Object.entries(labels).map(([key, name]) => row(name, report.values[key])));
    }
    $('samples').replaceChildren(...Object.entries(samples).map(([key, [name, method]]) => {
      const {state, style, readings} = report[key];
      const card = node('section', '', 'card');
      const title = node('div', '', 'row');
      const tag = node('span', state, 'badge ' + style);
      tag.id = key + 'State';
      title.append(node('h3', name), tag);
      const list = node('dl', '');
      list.append(row('第一次', readings[0]), row('第二次', readings[1]));
      card.append(title, node('p', method), list);
      return card;
    }));
    $('about').open = false;
    $('report').hidden = $('clearCheck').hidden = false;
    $('runCheck').textContent = '重新检测';
  }

  function reset() {
    $('report').hidden = $('clearCheck').hidden = true;
    for (const id of ['samples', 'source', 'values', 'hints', 'status']) $(id).replaceChildren();
    $('status').className = '';
    $('runCheck').textContent = '开始检测';
  }

  function busy(value) {
    selector.disabled = $('refreshTabs').disabled = value;
    $('runCheck').disabled = value || !selector.value;
  }

  function select() {
    reset();
    busy(false);
    $('scope').textContent = selector.value === 'local' ?
      '测量扩展页面的原生环境，不应用站点偏好。' + (targets.size ? '也可选择当前窗口中已授权的网页。' : '当前窗口没有可检测的已授权网页。') :
      selector.value ? '测量此网站当前顶层页面。网站可察觉检测、修改读数或自行记录调用。' :
      '指定网页已关闭、未授权或不可用。请选择其他环境。';
  }

  async function load(preferred) {
    reset();
    busy(true);
    targets.clear();
    selector.replaceChildren(new Option('扩展本地环境', 'local'));
    try {
      const tabs = await api.tabs.query({currentWindow: true});
      const permitted = await Promise.all(tabs.map(tab => authorized(api, tab)));
      for (const target of permitted) {
        if (!target) continue;
        const id = String(target.id);
        targets.set(id, target);
        selector.add(new Option(target.origin + ' · 标签页 ' + id, id));
      }
    } catch { /* Local measurement remains available. */ }
    if (preferred && preferred !== 'local' && !targets.has(preferred)) {
      selector.add(new Option('请选择检测环境', ''), 0);
      selector.value = '';
    } else {
      selector.value = preferred || 'local';
    }
    select();
  }

  $('runCheck').onclick = async () => {
    const target = targets.get(selector.value);
    if (!target && selector.value !== 'local') return;
    reset();
    busy(true);
    $('status').textContent = '正在读取环境并重复采样…';
    let timer;
    try {
      const timeout = new Promise((_, reject) => { timer = setTimeout(reject, 12000); });
      const report = await Promise.race([inspect(api, target), timeout]);
      show(report, target);
      $('status').textContent = target ? '检测完成。以下读数来自网站环境，可能被页面修改。' : '检测完成。以下为扩展本地读数。';
    } catch {
      $('status').className = 'error';
      $('status').textContent = target ? '未能完成检测。请检查网站授权和标签页状态，再更新列表重试。' : '检测超时或读取失败，请重试。';
    } finally {
      clearTimeout(timer);
      busy(false);
    }
  };
  $('clearCheck').onclick = reset;
  $('refreshTabs').onclick = () => load(selector.value);
  selector.onchange = select;
  load(requested);
})();
