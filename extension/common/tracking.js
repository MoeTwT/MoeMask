'use strict';

// Separate DNR rules keep a site's privacy preferences intact on an exception.
// These are service endpoints, not an imported classification or a list of site owners.
globalThis.MoeTracking = (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const id = 1000000;
  const origins = Object.freeze(['http://*/*', 'https://*/*']);
  const builtins = Object.freeze([
    'hm.baidu.com', 'hmma.baidu.com', 'tongji.baidu.com', 'cnzz.com', 'cnzz.net',
    'umeng.com', 'umengcloud.com', 'sensorsdata.cn', 'beacon.qq.com', 'pingma.qq.com',
    'log.mmstat.com', 'growingio.com', 'analytics.163.com', 'data.bilibili.com',
    'google-analytics.com', 'analytics.google.com', 'doubleclick.net', 'googleadservices.com',
    'googlesyndication.com', 'adservice.google.com', 'clarity.ms', 'bat.bing.com',
    'hotjar.com', 'hotjar.io', 'cdn.segment.com', 'api.segment.io', 'api.mixpanel.com',
    'api2.amplitude.com', 'connect.facebook.net', 'analytics.twitter.com', 'ads-twitter.com',
    'analytics.tiktok.com', 'snap.licdn.com', 'px.ads.linkedin.com', 'scorecardresearch.com',
    'mc.yandex.ru', 'mc.yandex.com', 'quantserve.com', 'adnxs.com', 'criteo.com',
    'criteo.net', 'adsrvr.org', 'taboola.com', 'outbrain.com',
  ].sort());

  function names(list) {
    if (!Array.isArray(list) || list.length > 500) throw Error(tr('每栏最多填写 500 个域名。'));
    const hosts = list.map(value => {
      const host = MoeRules.normalizeHost(value);
      MoeRules.patterns({host, match: 'domain'}); // Reject IPs and public suffixes.
      return host;
    });
    return [...new Set(hosts)].sort();
  }

  function validate(input = {enabled: false}) {
    if (typeof input?.enabled !== 'boolean') throw Error(tr('跟踪拦截设置损坏，请重新保存。'));
    const pairs = input.pairs ?? [];
    if (!Array.isArray(pairs) || pairs.length > 100) throw Error(tr('最多填写 100 行配对例外。'));
    const normalized = pairs.map(line => {
      if (typeof line !== 'string') throw Error(tr('配对例外格式无效。'));
      const parts = line.trim().split(/\s+/);
      if (parts.length !== 2) throw Error(tr('配对例外每行填写发起域名和目标域名，中间用空格分隔。'));
      return parts.map(host => names([host])[0]).join(' ');
    });
    for (const key of ['scripts', 'frames']) {
      if (input[key] !== undefined && typeof input[key] !== 'boolean') throw Error(tr('第三方限制选项无效。'));
    }
    return {enabled: input.enabled, exceptions: names(input.exceptions ?? []),
      scripts: Boolean(input.scripts), frames: Boolean(input.frames), pairs: [...new Set(normalized)].sort(),
      targets: names(input.targets ?? [])};
  }

  function rule({exceptions, targets}) {
    const condition = {
      domainType: 'thirdParty',
      requestDomains: [...new Set([...builtins, ...targets])].sort(),
      excludedResourceTypes: ['main_frame'],
    };
    if (exceptions.length) condition.excludedInitiatorDomains = exceptions;
    return {id, priority: 10000, action: {type: 'block'}, condition};
  }

  // Partition by the most specific initiating domain. Exceptions subtract from
  // block conditions. An "allow" rule could also suppress lower-priority UA/CSP rules.
  const covers = (host, parent) => host === parent || host.endsWith('.' + parent);
  const capacity = 202; // 100 distinct initiating sites plus the default, two rules each.
  function plan(config) {
    const pairs = config.pairs.map(line => line.split(' '));
    const sites = [...new Set(pairs.map(([site]) => site))];
    const types = [];
    if (config.scripts) types.push('script');
    if (config.frames) types.push('sub_frame');
    const rules = [];
    for (const site of ['', ...sites]) {
      if (site && config.exceptions.some(host => covers(site, host))) continue;
      const base = rule(config);
      const scope = {domainType: 'thirdParty'};
      const excluded = [...config.exceptions, ...sites.filter(child => !site || (child !== site && covers(child, site)))];
      if (excluded.length) scope.excludedInitiatorDomains = [...new Set(excluded)].sort();
      if (site) {
        scope.initiatorDomains = [site];
        scope.excludedRequestDomains = [...new Set(pairs.filter(([parent]) => covers(site, parent))
          .map(([, target]) => target))].sort();
      }
      rules.push({...base, id: id + rules.length, condition: {...base.condition, ...scope}});
      if (types.length) rules.push({...base, id: id + rules.length, condition: {...scope, resourceTypes: types}});
    }
    return rules;
  }

  // Chrome and Firefox may normalize order on readback.
  function matches(current, desired) {
    if (!current || !desired) return current === desired;
    const a = current.condition, b = desired.condition;
    const equal = key => JSON.stringify([...(a[key] ?? [])].sort()) === JSON.stringify([...(b[key] ?? [])].sort());
    return current.priority === desired.priority && current.action.type === 'block' && a.domainType === b.domainType &&
      ['requestDomains', 'excludedRequestDomains', 'initiatorDomains', 'excludedInitiatorDomains',
        'resourceTypes', 'excludedResourceTypes'].every(equal);
  }

  async function sync(api) {
    const dnr = api.declarativeNetRequest;
    const range = Array.from({length: capacity}, (_, i) => id + i);
    const read = async () => (await dnr.getDynamicRules({ruleIds: range}))
      .filter(item => item.id >= id && item.id < id + capacity).sort((a, b) => a.id - b.id);
    const status = {enabled: false, active: false};
    try {
      const config = validate((await api.storage.local.get('tracking')).tracking);
      status.enabled = config.enabled;
      const granted = config.enabled && await api.permissions.contains({origins});
      const desired = granted ? plan(config) : [];
      const same = rows => rows.length === desired.length &&
        rows.every((r, i) => r.id === desired[i].id && matches(r, desired[i]));
      const old = await read();
      if (!same(old)) {
        await dnr.updateDynamicRules({removeRuleIds: old.map(r => r.id), addRules: desired});
        if (!same(await read())) throw Error();
      }
      if (config.enabled && !granted) status.error = tr('第三方跟踪拦截已暂停，请重新授予所有网站权限。');
      status.active = Boolean(desired.length);
      if (status.active) {
        status.scripts = config.scripts;
        status.frames = config.frames;
      }
    } catch {
      status.error = tr('无法确认第三方跟踪拦截状态，旧规则可能仍然有效。请在设置中重试。');
    }
    return status;
  }

  return Object.freeze({id, origins, builtins, validate, rule, plan, sync});
})();
