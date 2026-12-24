'use strict';

globalThis.MoeCheck = (() => {
  const fields = {
    ua: '浏览器标识 UA', platform: '平台', oscpu: '系统标识', language: '语言',
    frameCheck: '嵌入页面对照', locale: 'Intl 日期语言', cssScreen: 'CSS 与屏幕尺寸', cssDpr: 'CSS 与像素比',
    screen: '屏幕尺寸', viewport: '页面可视区域', dpr: '设备像素比', timezone: '时区',
    cpu: '逻辑处理器数', memory: '设备内存（GB）', touch: '最大触控点数',
  };
  const workers = {
    worker: 'Worker 构造器', sharedWorker: 'SharedWorker 构造器', controller: 'Service Worker',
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
    for (const key of Object.keys({...fields, ...hints, ...workers})) {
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

  // Never pass profile data to MAIN. A registered rule can predate the current
  // document, and a site can tamper with a JS reading, so report both separately.
  async function settings(api, target, browserUA) {
    const state = await api.runtime.sendMessage({type: 'status', tabId: target.id, inspectOnly: true});
    const host = new URL(target.origin).hostname;
    if (state?.host !== host) throw new Error('Site changed');
    const saved = await api.storage.local.get('config');
    const config = MoeRules.validate(saved.config ?? MoeRules.defaults());
    const fallback = state.list?.host === host ? {host, match: 'list', group: state.list.group} :
      MoeRules.fallback(state.fallback, config.groups);
    const profile = MoeRules.resolve(config, host, fallback);
    if (state.exitTimezone) profile.timezone = state.exitTimezone;
    const identity = MoeRules.identity(profile.ua, profile.os, browserUA);
    const expected = {
      ua: identity?.ua, platform: identity?.platform, oscpu: identity?.oscpu,
      screen: profile.screen && MoeRules.fingerprints.screen[profile.screen],
      language: profile.language,
      timezone: profile.timezone && Intl.DateTimeFormat('en', {timeZone: profile.timezone}).resolvedOptions().timeZone,
      cpu: profile.cpu,
      memory: profile.memory, touch: profile.touch,
    };
    const headers = [];
    if (identity) headers.push('替换 UA');
    if (profile.language) headers.push('语言 ' + profile.language);
    if (profile.hints || MoeRules.linkedHints(profile, identity)) headers.push('限制设备提示');
    const requested = headers.length || Object.values(expected).some(Boolean) ||
      profile.canvas || profile.webgl || profile.audio || profile.workers || profile.resources ||
      ['same', 'block'].includes(profile.frames);
    const pending = !profile.rule && state.fallbackPending;
    const registration = state.error || (pending ? '默认保护缺少全站权限' : state.fingerprintReady ? '已注册，修改后需刷新网站' :
      requested ? '未就绪' : '未启用指纹规则');
    const group = profile.group === 'native' ? '原生' : config.groups[profile.group].name;
    return {profile, expected, summary: [
      ['配置目标', profile.rule?.match === 'default' ?
        '默认保护 · ' + MoeRules.fallbackLabel(state.fallback, config.groups) +
          (state.rotationDays ? ' · 媒体指纹' + MoeRules.rotationLabel(state.rotationDays) + '轮换' : '') :
        group + (profile.rule?.match === 'list' ? ' · 规则集' : '')],
      ['规则状态', registration],
      ['请求头预期', headers.join(' · ') || '保留原生值'],
    ]};
  }

  function compare(actual, expected) {
    if (!expected) return '';
    if (!actual || ['访问被拒', '读取失败', '接口不可用'].includes(actual)) return '未验证';
    return actual === expected ? '读数相符' : '读数不符';
  }

  function browser(ua) {
    const match = /\b(Firefox|Chrome)\/(\d+)\b/.exec(ua || '');
    if (match) return {engine: match[1] === 'Firefox' ? 'Gecko' : 'Blink', major: match[2]};
    return null;
  }

  function locale(value) {
    try {
      const tag = new Intl.Locale(value.split(' · ')[0]);
      return [tag.language, tag.script, tag.region];
    } catch { return null; }
  }

  // The browser engine is inferred in the extension context, never from a
  // website-supplied flag. A mismatch is a review prompt, not a leak score.
  function consistency(values, engine, nativeUA) {
    const checks = [];
    function add(label, matches, good, review) {
      checks.push({label, message: matches == null ? '未验证' : matches ? good : review,
        review: matches === false});
    }
    const page = browser(values.ua);
    const native = browser(nativeUA);
    add('UA 与浏览器内核', page && page.engine === engine, '与 ' + engine + ' 相符',
      '当前为 ' + engine + '，页面 UA 指向另一内核。建议恢复浏览器原生标识。');
    add('UA 主版本', page?.engine === engine && native?.engine === engine ?
      page.major === native.major : null, '与扩展读数相符', '与扩展读到的浏览器主版本不同。');
    const preferred = locale(values.language);
    const intl = locale(values.locale);
    add('语言与 Intl', preferred && intl && preferred.every((part, i) => !part || !intl[i] || part === intl[i]),
      '共同的语言字段相符', '首选语言与日期格式语言不同。多语言环境也可能出现差异。');
    for (const [name, key] of [['CSS 屏幕尺寸', 'cssScreen'], ['CSS 像素比', 'cssDpr']]) {
      add(name, ['相符', '不符'].includes(values[key]) ? values[key] === '相符' : null,
        '媒体查询与页面读数相符', '媒体查询未匹配页面读数。请检查屏幕设置、缩放和浏览器支持。');
    }
    if (values.uaData === '可读取' && page?.engine === 'Gecko') {
      add('UA 与设备提示', false, '', '页面 UA 标为 Firefox，仍能读取 userAgentData。');
    }
    if (values.frameCheck?.includes('差异项')) {
      add('同源嵌入页面', false, '', values.frameCheck + '。请核对框架保护范围。');
    }
    return checks;
  }

  return {fields, hints, workers, samples, clean, authorized, inspect, settings, compare, consistency};
})();

if (typeof document !== 'undefined') (() => {
  const api = globalThis.browser ?? chrome;
  const {fields, hints, workers, samples, authorized, inspect, settings, compare, consistency} = MoeCheck;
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

  function row(label, value, expected) {
    const item = document.createElement('div');
    const reading = node('dd', value || '未读到');
    const match = compare(value, expected);
    if (match) reading.append(node('small', match + ' · 目标 ' + expected, match === '读数不符' ? 'mismatch' : ''));
    item.append(node('dt', label), reading);
    return item;
  }

  function show(report, target, plan) {
    const summary = plan?.summary ?? [['配置目标', target ? '规则状态未能读取' : '扩展本地环境，未应用站点偏好']];
    $('scopeValues').replaceChildren(...summary.map(([label, value]) => row(label, value)));
    $('readingsLabel').textContent = target ? '网站顶层页面实测' : '扩展本地实测';
    const differences = Object.entries(plan?.expected ?? {})
      .filter(([key, value]) => compare(report.values[key], value) === '读数不符');
    $('comparison').hidden = !differences.length;
    $('comparison').textContent = differences.length ? differences.length +
      ' 项实测与目标不符。请刷新网站后重新检测，并检查授权和其他扩展。' : '';
    $('source').textContent = target ? target.origin : '扩展本地环境';
    const engine = typeof api.runtime.getBrowserInfo === 'function' ? 'Gecko' : 'Blink';
    const checks = consistency(report.values, engine, navigator.userAgent);
    $('consistency').replaceChildren(...checks.map(({label, message, review}) => {
      const item = row(label, message);
      if (review) item.className = 'mismatch';
      return item;
    }));
    for (const [box, labels] of [['values', fields], ['hints', hints], ['workers', workers]]) {
      $(box).replaceChildren(...Object.entries(labels).map(([key, name]) => row(name, report.values[key], plan?.expected[key])));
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
      if (plan) card.append(node('p', '目标 · ' + MoeRules.protections[key][plan.profile[key]]));
      return card;
    }));
    $('about').open = false;
    $('report').hidden = $('clearCheck').hidden = false;
    $('runCheck').textContent = '重新检测';
  }

  function reset() {
    $('report').hidden = $('clearCheck').hidden = true;
    for (const id of ['scopeValues', 'comparison', 'readingsLabel', 'consistency', 'workers', 'samples', 'source', 'values', 'hints', 'status']) $(id).replaceChildren();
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
      const plan = target ? settings(api, target, navigator.userAgent).catch(() => null) : null;
      const [report, config] = await Promise.race([Promise.all([inspect(api, target), plan]), timeout]);
      show(report, target, config);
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
