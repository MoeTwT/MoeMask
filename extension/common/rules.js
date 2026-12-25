'use strict';

(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const fonts = Object.freeze({
    '': tr('网页原有字体'),
    'system-ui': tr('系统界面字体'),
    'sans-serif': tr('无衬线字体'),
    serif: tr('衬线字体'),
    monospace: tr('等宽字体'),
  });
  const languages = Object.freeze({
    '': tr('浏览器原有语言'),
    'zh-CN': tr('简体中文（中国大陆）'),
    'zh-TW': tr('繁體中文（台灣）'),
    'zh-HK': tr('繁體中文（香港）'),
    'en-US': tr('英语（美国）'),
    'en-GB': tr('英语（英国）'),
    'ja-JP': tr('日语'),
    'ko-KR': tr('韩语'),
    'fr-FR': tr('法语'),
    'de-DE': tr('德语'),
    'es-ES': tr('西班牙语'),
  });
  const fixed = {'': tr('保持原生'), site: tr('按网站固定'), group: tr('按分组固定')};
  const protections = Object.freeze({
    hints: Object.freeze({'': tr('随指纹偏好联动'), block: tr('限制设备提示')}),
    workers: Object.freeze({'': tr('保持原生'), block: tr('阻止新建')}),
    frames: Object.freeze({'': tr('保护匹配的框架'), top: tr('仅顶层页面'), match: tr('保护匹配的框架'),
      same: tr('只允许同源'), block: tr('阻止框架加载')}),
    resources: Object.freeze({'': tr('遵循网站策略'), same: tr('仅允许同源连接'), static: tr('静态阅读')}),
    localFonts: Object.freeze({'': tr('保持原生'), block: tr('限制本地字体探测')}),
    canvas: Object.freeze({...fixed, block: tr('阻止读取与导出')}),
    webgl: Object.freeze({...fixed, block: tr('禁用 WebGL')}),
    audio: Object.freeze({...fixed, block: tr('禁用 Web Audio')}),
  });
  const fingerprints = Object.freeze({
    ua: Object.freeze({'': tr('浏览器原生'), chrome: 'Chrome 158', firefox: 'Firefox 161'}),
    os: Object.freeze({'': tr('系统原生'), windows: 'Windows 10/11', macos: 'macOS', linux: 'Linux'}),
    screen: Object.freeze({
      '': tr('原生屏幕尺寸'), '1280x720': '1280 × 720', '1280x800': '1280 × 800',
      '1366x768': '1366 × 768', '1440x900': '1440 × 900', '1536x864': '1536 × 864',
      '1600x900': '1600 × 900', '1920x1080': '1920 × 1080', '1920x1200': '1920 × 1200',
      '2560x1440': '2560 × 1440', '3840x2160': '3840 × 2160',
    }),
    timezone: Object.freeze({
      '': tr('系统时区'), UTC: tr('协调世界时（UTC）'), 'Asia/Shanghai': tr('上海'), 'Asia/Taipei': tr('台北'),
      'Asia/Hong_Kong': tr('香港'), 'Asia/Tokyo': tr('东京'), 'Asia/Seoul': tr('首尔'),
      'Asia/Singapore': tr('新加坡'), 'Asia/Kolkata': tr('加尔各答'), 'Europe/London': tr('伦敦'),
      'Europe/Paris': tr('巴黎'), 'Europe/Berlin': tr('柏林'), 'America/New_York': tr('纽约'),
      'America/Chicago': tr('芝加哥'), 'America/Los_Angeles': tr('洛杉矶'), 'America/Toronto': tr('多伦多'),
      'Australia/Sydney': tr('悉尼'),
    }),
    cpu: Object.freeze({
      '': tr('原生逻辑处理器数'), 2: tr('2 线程'), 4: tr('4 线程'), 6: tr('6 线程'), 8: tr('8 线程'),
      12: tr('12 线程'), 16: tr('16 线程'), 32: tr('32 线程'),
    }),
    memory: Object.freeze({'': tr('原生内存'), 1: '1 GB', 2: '2 GB', 4: '4 GB', 8: '8 GB'}),
    touch: Object.freeze({'': tr('原生触控点数'), 0: tr('无触控'), 5: tr('5 点触控'), 10: tr('10 点触控')}),
    ...protections,
  });
  const choices = {font: fonts, language: languages, ...fingerprints};
  const preferenceKeys = Object.keys(choices);
  const nativeValues = Object.fromEntries(preferenceKeys.map(key => [key, '']));

  // Consult the extension's own context, never a value read from a site.
  // The build and Node tests have no extension URL. The build deliberately
  // supplies an empty UA so that both sets of fixed assets can be generated.
  function browserFamily(browserUA = '') {
    const scheme = globalThis.location?.protocol;
    if (scheme === 'moz-extension:') return 'firefox';
    if (scheme === 'chrome-extension:') return 'chrome';
    if (/Firefox\//.test(browserUA)) return 'firefox';
    if (/Chrome\//.test(browserUA)) return 'chrome';
    return '';
  }

  function identity(ua, os, browserUA = '') {
    if (!ua && !os) return null;
    if (ua && !Object.hasOwn(fingerprints.ua, ua)) return null;
    if ((!ua || !os) && /Android|iPhone|iPad|Mobile|CrOS/.test(browserUA)) return null;
    // A UA override cannot change the engine. Resolve old or imported
    // cross-family preferences before generating either headers or scripts.
    const family = browserFamily(browserUA);
    if (family) ua = family;
    if (!os) {
      if (/Windows NT/.test(browserUA)) os = 'windows';
      else if (/Macintosh/.test(browserUA)) os = 'macos';
      else if (/Linux/.test(browserUA)) os = 'linux';
    }
    if (!ua || !os || !Object.hasOwn(fingerprints.ua, ua) || !Object.hasOwn(fingerprints.os, os)) {
      return null;
    }
    const [platform, system, oscpu, token] = {
      windows: ['Win32', 'Windows', 'Windows NT 10.0; Win64; x64', 'Windows NT 10.0; Win64; x64'],
      macos: ['MacIntel', 'macOS', 'Intel Mac OS X 10.15',
        'Macintosh; Intel Mac OS X ' + (ua === 'firefox' ? '10.15' : '10_15_7')],
      linux: ['Linux x86_64', 'Linux', 'Linux x86_64', 'X11; Linux x86_64'],
    }[os];
    const userAgent = ua === 'firefox'
      ? `Mozilla/5.0 (${token}; rv:161.0) Gecko/20100101 Firefox/161.0`
      : `Mozilla/5.0 (${token}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36`;
    return {ua: userAgent, platform, oscpu, system, key: ua + '-' + os};
  }

  function linkedHints(profile, persona) {
    return Boolean(persona || profile.memory || profile.screen);
  }

  function defaults() {
    return {
      version: 1,
      groups: {
        personal: {name: tr('日常'), font: 'system-ui', language: ''},
        reading: {name: tr('阅读'), font: 'serif', language: ''},
      },
      rules: [],
    };
  }

  const ipv4 = /^\d+(?:\.\d+){3}$/;
  function normalizeHost(input) {
    const raw = typeof input === 'string' ? input.trim() : '';
    if (!raw || /[\s\u0000-\u001f\u007f/:@%?#*\\]/u.test(raw)) {
      throw new Error(tr('请仅输入主机名，不含网址前缀、端口、通配符或路径。'));
    }
    let host;
    try {
      host = new URL('https://' + raw).hostname.replace(/\.$/, '');
    } catch {
      throw new Error(tr('主机名无效。'));
    }
    // Reject ambiguous IPv4 shorthand, octal and hexadecimal spellings.
    if (ipv4.test(host) && raw.replace(/\.$/, '') !== host) {
      throw new Error(tr('请使用标准点分十进制 IPv4 地址。'));
    }
    if (host.length > 253 || host.split('.').some(label =>
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
      throw new Error(tr('主机名过长或包含无效的域名标签。'));
    }
    return host;
  }

  function scope(rule) {
    const host = normalizeHost(rule.host);
    const match = rule.match;
    if (match === 'subdomains' || match === 'domain') {
      if (ipv4.test(host)) throw new Error(tr('IP 地址只能精确匹配。'));
      const list = globalThis.MoePublicSuffixes;
      if (!list) throw new Error(tr('公共后缀列表未加载，无法添加子域规则。'));
      const parent = host.slice(host.indexOf('.') + 1);
      // Also protect the root of a wildcard namespace such as kawasaki.jp.
      if (!host.includes('.') || list.has(host) || list.has('*.' + host)
        || (list.has('*.' + parent) && !list.has('!' + host))) {
        throw new Error(tr('不能为公共后缀或托管平台根域添加子域规则。'));
      }
    } else if (match !== 'exact') {
      throw new Error(tr('未知的主机匹配方式。'));
    }
    return {host, match};
  }

  function fields(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !allowed.includes(key))) {
      throw new Error(tr('配置格式错误或包含未知字段。'));
    }
  }

  function preferences(value, isRule = false) {
    const result = {};
    for (const key of preferenceKeys) {
      if ((isRule || Object.hasOwn(fingerprints, key)) && !Object.hasOwn(value, key)) continue;
      if (typeof value[key] !== 'string' || !Object.hasOwn(choices[key], value[key])) {
        throw new Error(tr('请选择支持的偏好预设。'));
      }
      result[key] = value[key];
    }
    return result;
  }

  const builtins = ['personal', 'reading'];
  const maxGroups = 32;
  function isGroup(id, groups) {
    return typeof id === 'string' && (builtins.includes(id) || /^g_[a-f0-9]{32}$/.test(id)) &&
      (groups === undefined || Object.hasOwn(groups, id));
  }

  function groupUsage(id, {config, domainLists = [], fallback, exitZone}) {
    const used = [];
    if (config.rules.some(rule => rule.group === id)) used.push(tr('站点规则'));
    if (domainLists.some(list => list.group === id)) used.push(tr('域名规则集'));
    if (fallback === id) used.push(tr('默认保护'));
    if (Array.isArray(exitZone?.groups) ? exitZone.groups.includes(id) : exitZone?.group === id) used.push(tr('出口时区'));
    return used;
  }

  function validate(config) {
    fields(config, ['version', 'groups', 'rules']);
    if (config.version !== 1) throw new Error(tr('不支持此配置版本。'));
    const groups = {};
    const keys = Object.keys(config.groups ?? {});
    if (keys.length > maxGroups) throw Error(tr('最多保存 ') + maxGroups + tr(' 个分组。'));
    if (keys.some(id => !isGroup(id))) throw Error(tr('分组标识无效。'));
    // Keep built-ins first even when the storage backend reorders keys.
    const ids = [...builtins, ...keys.filter(id => !builtins.includes(id)).sort()];
    fields(config.groups, ids);
    for (const id of ids) {
      const group = config.groups[id];
      fields(group, ['name', ...preferenceKeys]);
      const name = typeof group.name === 'string' ? group.name.trim() : '';
      if (!name || name.length > 32 || /[\u0000-\u001f\u007f]/.test(name)) {
        throw new Error(tr('分组名需为 1 到 32 个字符且不能包含控制字符。'));
      }
      groups[id] = {name, ...preferences(group)};
    }
    if (!Array.isArray(config.rules) || config.rules.length > 1000) {
      throw new Error(tr('规则列表应为数组，最多 1000 条。'));
    }
    const seen = new Set();
    const rules = Array.from(config.rules, rule => {
      fields(rule, ['host', 'match', 'group', ...preferenceKeys]);
      const {host, match} = scope(rule);
      const key = (match === 'exact' ? 'exact' : 'tree') + ':' + host;
      if (seen.has(key)) throw new Error(tr('此主机已有相同或重叠的范围，请编辑已有规则。'));
      seen.add(key);
      const {group} = rule;
      if (group !== 'native' && !ids.includes(group)) throw new Error(tr('未知的站点分组。'));
      const overrides = preferences(rule, true);
      return group === 'native' ? {host, match, group} : {host, match, group, ...overrides};
    });
    return {version: 1, groups, rules};
  }

  // Synthetic defaults never enter the imported rule array or host patterns.
  // Fixed templates must mask every inherited value, including future fields.
  function fallback(mode, groups) {
    const base = {match: 'default', host: ''};
    if (isGroup(mode, groups)) return {...base, group: mode};
    if (mode !== 'site' && mode !== 'strict') return null;
    const fixed = {...base, group: 'personal', ...nativeValues,
      canvas: 'site', webgl: 'site', audio: 'site'};
    return mode === 'site' ? fixed :
      {...fixed, localFonts: 'block', hints: 'block', workers: 'block', frames: 'block', resources: 'same'};
  }

  const rotationDays = Object.freeze([1, 3, 7]);
  function rotation(value) {
    if (!rotationDays.includes(value?.days) || !Number.isSafeInteger(value.start) ||
        value.start <= 0 || value.start > 8640000000000000) return null;
    return {days:value.days, start:value.start};
  }

  function canRotate(mode, groups) {
    const rule = fallback(mode, groups);
    return Boolean(rule && ['canvas', 'webgl', 'audio'].some(field =>
      ['site', 'group'].includes(rule[field] ?? groups[rule.group][field])));
  }

  const rotationLabel = days => days === 1 ? tr('每 24 小时') : tr('每 ') + days + tr(' 天');
  function nextRotation({days, start}, now = Date.now()) {
    const period = days * 86400000;
    return start + (Math.floor((now - start) / period) + 1) * period;
  }

  function fallbackLabel(mode, groups) {
    if (mode === 'site') return tr('按网站固定媒体指纹');
    if (mode === 'strict') return tr('严格保护');
    if (isGroup(mode, groups)) return tr('跟随分组 · ') + groups[mode].name;
    return tr('保持原生');
  }

  function selection(config, rule) {
    if (!rule || rule.group === 'native') return {group: 'native', rule, ...nativeValues};
    const {group} = rule;
    const result = {group, rule};
    for (const key of preferenceKeys) result[key] = rule[key] ?? config.groups[group][key] ?? '';
    return result;
  }

  // Build once per validated snapshot and preserve rule identity for grant checks.
  function resolver(config) {
    const exact = new Map(), tree = new Map();
    for (const rule of config.rules) {
      (rule.match === 'exact' ? exact : tree).set(rule.host, rule);
    }
    return (input, other = null) => {
      let host;
      try {
        host = normalizeHost(input);
      } catch {
        return selection(config, null);
      }
      let rule = exact.get(host);
      if (!rule && tree.get(host)?.match === 'domain') rule = tree.get(host);
      for (let i = host.indexOf('.'); !rule && i !== -1; i = host.indexOf('.', i + 1)) {
        rule = tree.get(host.slice(i + 1));
      }
      return selection(config, rule ?? other);
    };
  }

  function resolve(config, input, other = null) {
    return resolver(config)(input, other);
  }

  function patterns(rule) {
    const {host, match} = scope(rule);
    // Browser wildcard permissions also cover the apex, even for children-only rules.
    const target = (match === 'exact' ? '' : '*.') + host + '/*';
    return ['http://' + target, 'https://' + target];
  }

  globalThis.MoeRules = Object.freeze({
    maxGroups, isGroup, groupUsage, rotationDays, rotation, canRotate, rotationLabel, nextRotation,
    defaults, normalizeHost, validate, resolve, resolver, fallback, fallbackLabel, patterns, fonts, languages, fingerprints, protections, browserFamily, identity, linkedHints,
  });
})();
