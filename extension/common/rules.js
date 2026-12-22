'use strict';

(() => {
  const fonts = Object.freeze({
    '': '网页原有字体',
    'system-ui': '系统界面字体',
    'sans-serif': '无衬线字体',
    serif: '衬线字体',
    monospace: '等宽字体',
  });
  const languages = Object.freeze({
    '': '浏览器原有语言',
    'zh-CN': '简体中文（中国大陆）',
    'zh-TW': '繁體中文（台灣）',
    'zh-HK': '繁體中文（香港）',
    'en-US': '英语（美国）',
    'en-GB': '英语（英国）',
    'ja-JP': '日语',
    'ko-KR': '韩语',
    'fr-FR': '法语',
    'de-DE': '德语',
    'es-ES': '西班牙语',
  });

  function defaults() {
    return {
      version: 1,
      groups: {
        personal: {name: '日常', font: 'system-ui', language: ''},
        reading: {name: '阅读', font: 'serif', language: ''},
      },
      rules: [],
    };
  }

  const ipv4 = /^\d+(?:\.\d+){3}$/;
  function normalizeHost(input) {
    const raw = typeof input === 'string' ? input.trim() : '';
    if (!raw || /[\s\u0000-\u001f\u007f/:@%?#*\\]/u.test(raw)) {
      throw new Error('请仅输入主机名，不含网址前缀、端口、通配符或路径。');
    }
    let host;
    try {
      host = new URL('https://' + raw).hostname.replace(/\.$/, '');
    } catch {
      throw new Error('主机名无效。');
    }
    // Reject ambiguous IPv4 shorthand, octal and hexadecimal spellings.
    if (ipv4.test(host) && raw.replace(/\.$/, '') !== host) {
      throw new Error('请使用标准点分十进制 IPv4 地址。');
    }
    if (host.length > 253 || host.split('.').some(label =>
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
      throw new Error('主机名过长或包含无效的域名标签。');
    }
    return host;
  }

  function scope(rule) {
    const host = normalizeHost(rule.host);
    const match = rule.match;
    if (match === 'subdomains') {
      if (ipv4.test(host)) throw new Error('IP 地址只能精确匹配。');
      const list = globalThis.MoePublicSuffixes;
      if (!list) throw new Error('公共后缀列表未加载，无法添加子域规则。');
      const parent = host.slice(host.indexOf('.') + 1);
      // Also protect the root of a wildcard namespace such as kawasaki.jp.
      if (!host.includes('.') || list.has(host) || list.has('*.' + host)
        || (list.has('*.' + parent) && !list.has('!' + host))) {
        throw new Error('不能为公共后缀或托管平台根域添加子域规则。');
      }
    } else if (match !== 'exact') {
      throw new Error('未知的主机匹配方式。');
    }
    return {host, match};
  }

  function fields(value, allowed) {
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !allowed.includes(key))) {
      throw new Error('配置格式错误或包含未知字段。');
    }
  }

  function preferences(value, optional = false) {
    const result = {};
    for (const [key, choices] of [['font', fonts], ['language', languages]]) {
      if (optional && !Object.hasOwn(value, key)) continue;
      if (typeof value[key] !== 'string' || !Object.hasOwn(choices, value[key])) {
        throw new Error('请选择支持的字体和语言。');
      }
      result[key] = value[key];
    }
    return result;
  }

  function validate(config) {
    fields(config, ['version', 'groups', 'rules']);
    if (config.version !== 1) throw new Error('不支持此配置版本。');
    const groups = {};
    const ids = ['personal', 'reading'];
    fields(config.groups, ids);
    for (const id of ids) {
      const group = config.groups[id];
      fields(group, ['name', 'font', 'language']);
      const name = typeof group.name === 'string' ? group.name.trim() : '';
      if (!name || name.length > 32 || /[\u0000-\u001f\u007f]/.test(name)) {
        throw new Error('分组名需为 1 到 32 个字符且不能包含控制字符。');
      }
      groups[id] = {name, ...preferences(group)};
    }
    if (!Array.isArray(config.rules) || config.rules.length > 1000) {
      throw new Error('规则列表应为数组，最多 1000 条。');
    }
    const seen = new Set();
    const rules = Array.from(config.rules, rule => {
      fields(rule, ['host', 'match', 'group', 'font', 'language']);
      const {host, match} = scope(rule);
      const key = match + ':' + host;
      if (seen.has(key)) throw new Error('同一主机的匹配方式重复。');
      seen.add(key);
      const {group} = rule;
      if (group !== 'native' && !ids.includes(group)) throw new Error('未知的站点分组。');
      const overrides = preferences(rule, true);
      return group === 'native' ? {host, match, group} : {host, match, group, ...overrides};
    });
    return {version: 1, groups, rules};
  }

  // Only use validated configs. Unrepresentable browser hosts keep native settings.
  function resolve(config, input) {
    const native = {group: 'native', rule: null, font: '', language: ''};
    let host;
    try {
      host = normalizeHost(input);
    } catch {
      return native;
    }
    let rule = null;
    for (const candidate of config.rules) {
      if (candidate.match === 'exact') {
        if (candidate.host !== host) continue;
        rule = candidate;
        break;
      }
      if (host.endsWith('.' + candidate.host)
        && (!rule || candidate.host.length > rule.host.length)) rule = candidate;
    }
    if (!rule || rule.group === 'native') return {...native, rule};
    const {group} = rule;
    return {
      group, rule,
      font: rule.font ?? config.groups[group].font,
      language: rule.language ?? config.groups[group].language,
    };
  }

  function patterns(rule) {
    const {host, match} = scope(rule);
    // Browser wildcard permissions also cover the apex. resolve() excludes it.
    const target = (match === 'exact' ? '' : '*.') + host + '/*';
    return ['http://' + target, 'https://' + target];
  }

  globalThis.MoeRules = Object.freeze({
    defaults, normalizeHost, validate, resolve, patterns, fonts, languages,
  });
})();
