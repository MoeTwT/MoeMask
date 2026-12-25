'use strict';

globalThis.MoeCheck = (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const fields = {
    ua: tr('浏览器标识 UA'), platform: tr('平台'), oscpu: tr('系统标识'), language: tr('语言'),
    frameCheck: tr('嵌入页面对照'), locale: tr('Intl 日期语言'), cssScreen: tr('CSS 与屏幕尺寸'), cssDpr: tr('CSS 与像素比'),
    screen: tr('屏幕尺寸'), viewport: tr('页面可视区域'), dpr: tr('设备像素比'), timezone: tr('时区'),
    cpu: tr('逻辑处理器数'), memory: tr('设备内存（GB）'), touch: tr('最大触控点数'),
  };
  const workers = {
    worker: tr('Worker 构造器'), sharedWorker: tr('SharedWorker 构造器'), controller: 'Service Worker',
  };
  const hints = {
    uaData: 'userAgentData', hints: tr('浏览器品牌'), hintPlatform: tr('平台'),
    entropy: tr('高熵提示'), arch: tr('架构'), bits: tr('位数'), platformVersion: tr('系统版本'),
  };
  const families = Object.freeze(['SimSun', 'SimHei', 'Microsoft YaHei', 'Noto Sans CJK SC',
    'PingFang SC', 'Arial', 'DejaVu Sans', 'Liberation Sans']);

  function cleanFonts(data) {
    const valid = Array.isArray(data) && data.length === families.length;
    return families.map((_, index) => {
      const pair = valid && data[index];
      if (!Array.isArray(pair) || pair.length !== 2) return [null, null];
      return [0, 1].map(i => typeof pair[i] === 'boolean' || (i === 0 && pair[i] === 'denied') ? pair[i] : null);
    });
  }

  const samples = {
    canvas: ['Canvas', 'getImageData'],
    webgl: ['WebGL 2', 'readPixels'],
    audio: [tr('离线音频'), 'OfflineAudioContext'],
  };
  const messages = {unavailable: tr('不可用'), denied: tr('访问被拒'), error: tr('读取失败')};

  // Treat MAIN results as arbitrary website input. Only retain bounded strings
  // under known keys. The page cannot supply status text, styles or markup.
  function clean(result) {
    if (!result?.values || typeof result.values !== 'object') throw new Error('Missing values');
    const report = {values: {}, fonts: cleanFonts(result.fonts)};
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
      const state = comparable ? a === b ? tr('两次一致') : tr('两次不同') : a === b ? messages[a] : tr('无法比较');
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
    if (!target) return clean(await MoeProbe(location.origin, families));
    const {id, origin} = target;
    async function verify() {
      const current = await authorized(api, await api.tabs.get(id));
      if (current?.origin !== origin) throw new Error('Site or permission changed');
    }
    await verify();
    const [main] = await api.scripting.executeScript({
      target: {tabId: id, frameIds: [0]}, world: 'MAIN', func: MoeProbe, args: [origin, families],
    });
    await verify();
    if (main?.frameId !== 0 || main.error) throw new Error('No main frame result');
    const report = clean(main.result);
    // Keep the baseline inside the extension. Site code receives no local readings.
    report.localFonts = cleanFonts(await MoeProbe(location.origin, families, true));
    return report;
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
    if (identity) headers.push(tr('替换 UA'));
    if (profile.language) headers.push(tr('语言 ') + profile.language);
    if (profile.hints || MoeRules.linkedHints(profile, identity)) headers.push(tr('限制设备提示'));
    const requested = headers.length || Object.values(expected).some(Boolean) ||
      profile.canvas || profile.webgl || profile.audio || profile.workers || profile.resources ||
      ['same', 'block'].includes(profile.frames);
    const pending = !profile.rule && state.fallbackPending;
    const registration = state.error || (pending ? tr('默认保护缺少全站权限') : state.fingerprintReady ? tr('已注册，修改后需刷新网站') :
      requested ? tr('未就绪') : tr('未启用指纹规则'));
    const group = profile.group === 'native' ? tr('原生') : config.groups[profile.group].name;
    return {profile, expected, summary: [
      [tr('配置目标'), profile.rule?.match === 'default' ?
        tr('默认保护 · ') + MoeRules.fallbackLabel(state.fallback, config.groups) +
          (state.rotationDays ? tr(' · 媒体指纹') + MoeRules.rotationLabel(state.rotationDays) + tr('轮换') : '') :
        group + (profile.rule?.match === 'list' ? tr(' · 规则集') : '')],
      [tr('规则状态'), registration],
      [tr('请求头预期'), headers.join(' · ') || tr('保留原生值')],
    ]};
  }

  // Keep the probe language independent of the user's UI. Never pass a
  // language preference or a dictionary into an inspected site's MAIN world.
  function reading(key, value) {
    if (!value) return value;
    if (key === 'frameCheck') {
      return value.replace(/ 个同源框架 · |差异项 |所测项目一致|平台|语言|屏幕|处理器|设备提示|未验证|、/g, tr);
    }
    if (['cssScreen', 'cssDpr', 'worker', 'sharedWorker', 'controller', 'uaData', 'entropy'].includes(key) ||
        ['访问被拒', '读取失败', '接口不可用'].includes(value)) return tr(value);
    return value;
  }

  function compare(actual, expected) {
    if (!expected) return '';
    if (!actual || ['访问被拒', '读取失败', '接口不可用'].includes(actual)) return tr('未验证');
    return actual === expected ? tr('读数相符') : tr('读数不符');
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
      checks.push({label, message: matches == null ? tr('未验证') : matches ? good : review,
        review: matches === false});
    }
    const page = browser(values.ua);
    const native = browser(nativeUA);
    add(tr('UA 与浏览器内核'), page && page.engine === engine, tr('与 ') + engine + tr(' 相符'),
      tr('当前为 ') + engine + tr('，页面 UA 指向另一内核。建议恢复浏览器原生标识。'));
    add(tr('UA 主版本'), page?.engine === engine && native?.engine === engine ?
      page.major === native.major : null, tr('与扩展读数相符'), tr('与扩展读到的浏览器主版本不同。'));
    const preferred = locale(values.language);
    const intl = locale(values.locale);
    add(tr('语言与 Intl'), preferred && intl && preferred.every((part, i) => !part || !intl[i] || part === intl[i]),
      tr('共同的语言字段相符'), tr('首选语言与日期格式语言不同。多语言环境也可能出现差异。'));
    for (const [name, key] of [[tr('CSS 屏幕尺寸'), 'cssScreen'], [tr('CSS 像素比'), 'cssDpr']]) {
      add(name, ['相符', '不符'].includes(values[key]) ? values[key] === '相符' : null,
        tr('媒体查询与页面读数相符'), tr('媒体查询未匹配页面读数。请检查屏幕设置、缩放和浏览器支持。'));
    }
    if (values.uaData === '可读取' && page?.engine === 'Gecko') {
      add(tr('UA 与设备提示'), false, '', tr('页面 UA 标为 Firefox，仍能读取 userAgentData。'));
    }
    if (values.frameCheck?.includes('差异项')) {
      add(tr('同源嵌入页面'), false, '', reading('frameCheck', values.frameCheck) + tr('。请核对框架保护范围。'));
    }
    return checks;
  }

  return {fields, hints, workers, samples, families, cleanFonts, reading, clean, authorized, inspect, settings, compare, consistency};
})();

if (typeof document !== 'undefined') (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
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

  function row(label, value, expected, key) {
    const item = document.createElement('div');
    const reading = node('dd', MoeCheck.reading(key, value) || tr('未读到'));
    const match = compare(value, expected);
    if (match) reading.append(node('small', match + tr(' · 目标 ') + expected, match === tr('读数不符') ? 'mismatch' : ''));
    item.append(node('dt', label), reading);
    return item;
  }

  function showFonts(report, target, plan) {
    const local = report.localFonts ?? report.fonts;
    const signal = pair => {
      const [load, width] = pair;
      if (load === true && width) return tr('加载和宽度');
      if (load === true) return tr('可加载');
      if (width) return tr('宽度差异');
      if (load === 'denied') return tr('访问被拒');
      return load === false && width === false ? tr('未检出') : tr('未验证');
    };
    $('fontSite').hidden = !target;
    $('fontRows').replaceChildren(...MoeCheck.families.map((family, i) => {
      const line = node('tr', '');
      const label = node('th', family);
      label.scope = 'row';
      label.dir = 'ltr';
      line.append(label, node('td', signal(local[i])));
      if (target) {
        const pair = report.fonts[i];
        line.append(node('td', signal(pair), pair.includes(true) ? 'mismatch' : ''));
      }
      return line;
    }));
    const count = report.fonts.filter(pair => pair.includes(true)).length;
    const configured = plan ? (plan.profile.localFonts === 'block' ?
      tr('已配置字体保护') : tr('未配置字体保护')) + ' · ' : '';
    $('fontSummary').textContent = configured + tr('可见信号') + ' ' + count + ' / ' + MoeCheck.families.length;
  }

  function show(report, target, plan) {
    showFonts(report, target, plan);
    const summary = plan?.summary ?? [[tr('配置目标'), target ? tr('规则状态未能读取') : tr('扩展本地环境，未应用站点偏好')]];
    $('scopeValues').replaceChildren(...summary.map(([label, value]) => row(label, value)));
    $('readingsLabel').textContent = target ? tr('网站顶层页面实测') : tr('扩展本地实测');
    const differences = Object.entries(plan?.expected ?? {})
      .filter(([key, value]) => compare(report.values[key], value) === tr('读数不符'));
    $('comparison').hidden = !differences.length;
    $('comparison').textContent = differences.length ? differences.length +
      tr(' 项实测与目标不符。请刷新网站后重新检测，并检查授权和其他扩展。') : '';
    $('source').textContent = target ? target.origin : tr('扩展本地环境');
    const engine = typeof api.runtime.getBrowserInfo === 'function' ? 'Gecko' : 'Blink';
    const checks = consistency(report.values, engine, navigator.userAgent);
    $('consistency').replaceChildren(...checks.map(({label, message, review}) => {
      const item = row(label, message);
      if (review) item.className = 'mismatch';
      return item;
    }));
    for (const [box, labels] of [['values', fields], ['hints', hints], ['workers', workers]]) {
      $(box).replaceChildren(...Object.entries(labels).map(([key, name]) => row(name, report.values[key], plan?.expected[key], key)));
    }
    $('samples').replaceChildren(...Object.entries(samples).map(([key, [name, method]]) => {
      const {state, style, readings} = report[key];
      const card = node('section', '', 'card');
      const title = node('div', '', 'row');
      const tag = node('span', state, 'badge ' + style);
      tag.id = key + 'State';
      title.append(node('h3', name), tag);
      const list = node('dl', '');
      list.append(row(tr('第一次'), readings[0]), row(tr('第二次'), readings[1]));
      card.append(title, node('p', method), list);
      if (plan) card.append(node('p', tr('目标 · ') + MoeRules.protections[key][plan.profile[key]]));
      return card;
    }));
    $('about').open = false;
    $('report').hidden = $('clearCheck').hidden = false;
    $('runCheck').textContent = tr('重新检测');
  }

  function reset() {
    $('report').hidden = $('clearCheck').hidden = true;
    for (const id of ['fontRows', 'fontSummary', 'scopeValues', 'comparison', 'readingsLabel', 'consistency', 'workers', 'samples', 'source', 'values', 'hints', 'status']) $(id).replaceChildren();
    $('status').className = '';
    $('runCheck').textContent = tr('开始检测');
  }

  function busy(value) {
    selector.disabled = $('refreshTabs').disabled = value;
    $('runCheck').disabled = value || !selector.value;
  }

  function select() {
    reset();
    busy(false);
    $('scope').textContent = selector.value === 'local' ?
      tr('测量扩展页面的原生环境，不应用站点偏好。') + (targets.size ? tr('也可选择当前窗口中已授权的网页。') : tr('当前窗口没有可检测的已授权网页。')) :
      selector.value ? tr('测量此网站当前顶层页面。网站可察觉检测、修改读数或自行记录调用。') :
      tr('指定网页已关闭、未授权或不可用。请选择其他环境。');
  }

  async function load(preferred) {
    reset();
    busy(true);
    targets.clear();
    selector.replaceChildren(new Option(tr('扩展本地环境'), 'local'));
    try {
      const tabs = await api.tabs.query({currentWindow: true});
      const permitted = await Promise.all(tabs.map(tab => authorized(api, tab)));
      for (const target of permitted) {
        if (!target) continue;
        const id = String(target.id);
        targets.set(id, target);
        selector.add(new Option(target.origin + tr(' · 标签页 ') + id, id));
      }
    } catch { /* Local measurement remains available. */ }
    if (preferred && preferred !== 'local' && !targets.has(preferred)) {
      selector.add(new Option(tr('请选择检测环境'), ''), 0);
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
    $('status').textContent = tr('正在读取环境并重复采样…');
    let timer;
    try {
      const timeout = new Promise((_, reject) => { timer = setTimeout(reject, 12000); });
      const plan = target ? settings(api, target, navigator.userAgent).catch(() => null) : null;
      const [report, config] = await Promise.race([Promise.all([inspect(api, target), plan]), timeout]);
      show(report, target, config);
      $('status').textContent = target ? tr('检测完成。以下读数来自网站环境，可能被页面修改。') : tr('检测完成。以下为扩展本地读数。');
    } catch {
      $('status').className = 'error';
      $('status').textContent = target ? tr('未能完成检测。请检查网站授权和标签页状态，再更新列表重试。') : tr('检测超时或读取失败，请重试。');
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
