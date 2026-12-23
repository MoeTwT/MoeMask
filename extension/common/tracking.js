'use strict';

// A separate DNR rule keeps a site's privacy preferences intact on an exception.
// These are service endpoints, not an imported classification or a list of site owners.
globalThis.MoeTracking = (() => {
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
    if (!Array.isArray(list) || list.length > 500) throw Error('每栏最多填写 500 个域名。');
    const hosts = list.map(value => {
      const host = MoeRules.normalizeHost(value);
      MoeRules.patterns({host, match: 'domain'}); // Reject IPs and public suffixes.
      return host;
    });
    return [...new Set(hosts)].sort();
  }

  function validate(input = {enabled: false}) {
    if (typeof input?.enabled !== 'boolean') throw Error('跟踪拦截设置损坏，请重新保存。');
    return {enabled: input.enabled, exceptions: names(input.exceptions ?? []),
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

  // Chrome and Firefox may normalize order on readback.
  function matches(current, desired) {
    if (!current || !desired) return current === desired;
    const a = current.condition, b = desired.condition;
    const equal = key => JSON.stringify([...(a[key] ?? [])].sort()) === JSON.stringify(b[key] ?? []);
    return current.action.type === 'block' && a.domainType === b.domainType &&
      equal('requestDomains') && equal('excludedInitiatorDomains') && equal('excludedResourceTypes');
  }

  async function sync(api) {
    const dnr = api.declarativeNetRequest;
    const read = async () => (await dnr.getDynamicRules({ruleIds: [id]})).find(item => item.id === id);
    const status = {enabled: false, active: false};
    try {
      const config = validate((await api.storage.local.get('tracking')).tracking);
      status.enabled = config.enabled;
      const granted = config.enabled && await api.permissions.contains({origins});
      const desired = granted ? rule(config) : undefined;
      const old = await read();
      if (!matches(old, desired)) {
        await dnr.updateDynamicRules({removeRuleIds: old ? [id] : [], addRules: desired ? [desired] : []});
        if (!matches(await read(), desired)) throw Error();
      }
      if (config.enabled && !granted) status.error = '第三方跟踪拦截已暂停，请重新授予所有网站权限。';
      status.active = Boolean(desired);
    } catch {
      status.error = '无法确认第三方跟踪拦截状态，旧规则可能仍然有效。请在设置中重试。';
    }
    return status;
  }

  return Object.freeze({id, origins, builtins, validate, rule, sync});
})();
