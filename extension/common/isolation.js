'use strict';

globalThis.MoeIsolation = (() => {
  function responseHeaders(prefs = {}) {
    const directives = [];
    if (prefs.resources === 'static') {
      // Static reading already forbids workers and frames. A second directive
      // with the same name would be ignored by the browser.
      directives.push(
        "default-src 'none'", "script-src 'none'", "worker-src 'none'", "frame-src 'none'",
        "connect-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'self'",
        "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
      );
    } else {
      if (prefs.workers === 'block') directives.push("worker-src 'none'");
      if (prefs.frames === 'same') directives.push("frame-src 'self'");
      if (prefs.frames === 'block') directives.push("frame-src 'none'");
      if (prefs.resources === 'same') directives.push("connect-src 'self'");
    }
    if (!directives.length) return [];
    // Browsers enforce all CSP policies together. Never replace a site's policy.
    return [{
      header: 'Content-Security-Policy',
      operation: 'append',
      value: directives.join('; '),
    }];
  }

  // Keep cross-group blocks independent from tracker and profile rules. Never
  // issue allow rules, which could bypass an unrelated header or CSP policy.
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const firstId = 3000000;
  const capacity = 30000;
  const own = rule => rule.id >= firstId && rule.id < firstId + capacity;

  // DNR domain arrays match whole subtrees. Partition the domain forest into
  // disjoint scopes, subtracting direct child boundaries (including Native).
  // Siblings at the same depth can share one condition even for large lists.
  function plan({config, lists, fallbackMode}, dotted = false, selfHost = '') {
    const nodes = new Map();
    const root = {tree: MoeRules.isGroup(fallbackMode, config.groups) ? fallbackMode : 'native', depth: 0};
    function node(host) {
      if (!nodes.has(host)) nodes.set(host, {host});
      return nodes.get(host);
    }
    if (lists) {
      for (const [host, index] of lists.domains) node(host).tree = lists.items[index].group;
      for (const [host, index] of lists.exact) node(host).exact = lists.items[index].group;
    }
    for (const {host, group, match} of config.rules) {
      const entry = node(host);
      if (match === 'exact') entry.exact = group;
      else {
        entry.tree = group;
        entry.childrenOnly = match === 'subdomains';
      }
    }
    function attach(entry) {
      if (entry.depth !== undefined) return;
      const {host} = entry;
      let parent = root;
      for (let i = host.indexOf('.'); i !== -1; i = host.indexOf('.', i + 1)) {
        const candidate = nodes.get(host.slice(i + 1));
        if (candidate) { parent = candidate; break; }
      }
      attach(parent);
      (parent.children ??= []).push(host);
      entry.depth = parent.depth + 1;
      entry.apex = entry.exact ?? (entry.childrenOnly ? parent.tree : entry.tree);
      // There is no exact initiator regex in DNR. Treat a source as a
      // subtree rooted at the nearest named host. Never expand a public
      // suffix exact match into a block on everyone using that suffix.
      entry.source = entry.exact ?? entry.tree;
      if (entry.exact && !entry.tree) {
        const suffix = host.slice(host.indexOf('.') + 1);
        const psl = MoePublicSuffixes;
        if (!host.includes('.') || psl.has(host) || psl.has('*.' + host) ||
            (psl.has('*.' + suffix) && !psl.has('!' + host))) entry.source = 'native';
      }
      entry.tree ??= parent.tree;
    }
    for (const entry of nodes.values()) attach(entry);

    const from = new Map(), to = new Map();
    function add(map, group, entry, regexFilter = '', apexOnly = false) {
      if (group === 'native') return;
      const key = group + '/' + entry.depth + '/' + regexFilter;
      if (!map.has(key)) map.set(key, {group, regexFilter, include: [], exclude: []});
      const {include, exclude} = map.get(key);
      if (entry.host) include.push(entry.host);
      if (!apexOnly && entry.children) for (const child of entry.children) exclude.push(child);
    }
    add(from, root.tree, root);
    add(to, root.tree, root);
    for (const entry of nodes.values()) {
      add(from, entry.source, entry);
      if (entry.apex === entry.tree) add(to, entry.tree, entry);
      else {
        // Distinguish exact target exceptions from their children using
        // label count, with requestDomains restricting the actual hosts.
        const labels = entry.host.split('.').length;
        const regex = n => '^(https?|wss?)://[a-z0-9-]+(\\.[a-z0-9-]+){' + n + '}\\.?(:[0-9]+)?/';
        add(to, entry.apex, entry, regex(labels - 1), true);
        add(to, entry.tree, entry, regex(labels + ','));
      }
    }
    // A grouped default can otherwise catch our own extension-origin
    // lookups (timezone service, rule imports, and release checks).
    if (selfHost) for (const source of from.values()) source.exclude.push(selfHost);
    for (const scopes of [from, to]) {
      for (const scope of scopes.values()) {
        if (dotted) for (const key of ['include', 'exclude']) {
          scope[key] = scope[key].flatMap(host => [host, host + '.']);
        }
        scope.size = scope.include.length + scope.exclude.length;
      }
    }
    const rules = [];
    let names = 0;
    for (const source of from.values()) for (const target of to.values()) {
      if (source.group === target.group) continue;
      names += source.size + target.size;
      // Bound repeated domain arrays before they are serialized for IPC.
      if (rules.length >= capacity || names > 2000000) throw Error('Isolation plan too large');
      const condition = {domainType: 'thirdParty', excludedResourceTypes: ['main_frame']};
      if (source.include.length) condition.initiatorDomains = source.include;
      if (source.exclude.length) condition.excludedInitiatorDomains = source.exclude;
      if (target.include.length) condition.requestDomains = target.include;
      if (target.exclude.length) condition.excludedRequestDomains = target.exclude;
      if (target.regexFilter) condition.regexFilter = target.regexFilter;
      rules.push({id: firstId + rules.length, priority: 11000, action: {type: 'block'}, condition});
    }
    return rules;
  }

  function same(rows, desired) {
    if (rows.length !== desired.length) return false;
    return rows.every(rule => {
      const wanted = desired[rule.id - firstId];
      if (!wanted || rule.action.type !== 'block' || rule.priority !== wanted.priority) return false;
      const a = rule.condition, b = wanted.condition;
      // Firefox returns null for absent optional condition fields.
      if (a.domainType !== b.domainType || (a.urlFilter ?? '') !== (b.urlFilter ?? '') ||
          (a.regexFilter ?? '') !== (b.regexFilter ?? '')) return false;
      return ['excludedResourceTypes', 'initiatorDomains', 'excludedInitiatorDomains',
        'requestDomains', 'excludedRequestDomains'].every(key => {
        const got = a[key] ?? [], expected = b[key] ?? [];
        if (got.length !== expected.length) return false;
        if (expected.every((value, i) => got[i] === value)) return true;
        const actual = new Set(got);
        return expected.every(value => actual.has(value));
      });
    });
  }

  async function sync(api, context) {
    const status = {enabled: false, active: false};
    const dnr = api.declarativeNetRequest;
    try {
      status.enabled = (await api.storage.local.get('groupIsolation')).groupIsolation === true;
      const granted = status.enabled && await api.permissions.contains({origins: MoeLists.all});
      if (status.enabled && !granted) status.error = tr('跨分组隔离已暂停，请重新授予所有网站权限。');
      if (granted && (!context || context.error)) throw Error('Profile unavailable');
      const selfHost = api.runtime.getURL ? new URL(api.runtime.getURL('')).hostname : '';
      const desired = granted ? plan(context, Boolean(api.runtime.getBrowserInfo), selfHost) : [];
      // Every installation (including removal) is atomic, and non-empty
      // plans always contain firstId. Avoid copying profile and tracker
      // domains across the API boundary on the default disabled path.
      if (!desired.length && !(await dnr.getDynamicRules({ruleIds: [firstId]})).some(own)) return status;
      const all = await dnr.getDynamicRules();
      const old = all.filter(own);
      if (!same(old, desired)) {
        const others = all.filter(rule => !own(rule));
        if (others.length + desired.length > dnr.MAX_NUMBER_OF_DYNAMIC_RULES ||
            others.concat(desired).filter(r => r.condition?.regexFilter).length > dnr.MAX_NUMBER_OF_REGEX_RULES) {
          throw Error('Quota');
        }
        // Atomic replacement leaves the previous plan intact on rejection.
        await dnr.updateDynamicRules({removeRuleIds: old.map(rule => rule.id), addRules: desired});
        if (!same((await dnr.getDynamicRules()).filter(own), desired)) throw Error('Readback');
      }
      status.active = desired.length > 0;
    } catch {
      status.error = tr('无法确认跨分组隔离。旧规则可能仍有效，请检查分组和规则数量后重试。');
    }
    return status;
  }

  return Object.freeze({responseHeaders, plan, sync});
})();
