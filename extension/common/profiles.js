'use strict';

// Shared by the package builder and the extension. Only packaged, enumerated
// values become script names. No user-provided source runs in a web page.
globalThis.MoeProfiles = (() => {
  const {fingerprints, identity, patterns} = MoeRules;
  const scriptFields = ['screen', 'timezone', 'cpu', 'memory', 'touch',
    'hints', 'workers', 'canvas', 'webgl', 'audio'];
  const file = (field, value) => 'profiles/' + field + '-' + value.replaceAll('/', '_') + '.js';

  function presets() {
    const result = [];
    for (const ua of Object.keys(fingerprints.ua).filter(Boolean)) {
      for (const os of Object.keys(fingerprints.os).filter(Boolean)) {
        const profile = identity(ua, os, '');
        result.push({field: 'identity', value: profile, path: file('identity', profile.key)});
      }
    }
    for (const field of scriptFields) {
      for (const value of Object.keys(fingerprints[field]).filter(Boolean)) {
        result.push({field, value, path: file(field, value)});
      }
    }
    return result;
  }

  function preferences(config, rule, granted, browserUA) {
    const result = {js: [], headers: [], policy: [], hints: false, frames: false};
    if (!granted || rule.group === 'native') return result;
    const prefs = {...config.groups[rule.group], ...rule};
    result.frames = Boolean(prefs.frames);
    result.hints = prefs.hints === 'block';
    result.policy = MoeIsolation.responseHeaders(prefs);
    const persona = identity(prefs.ua || '', prefs.os || '', browserUA);
    if (prefs.language) {
      result.headers.push({header: 'Accept-Language', operation: 'set', value: prefs.language});
    }
    if (persona) {
      result.headers.push({header: 'User-Agent', operation: 'set', value: persona.ua});
      result.js.push(file('identity', persona.key));
    }
    for (const field of scriptFields) {
      if (prefs[field]) result.js.push(file(field, prefs[field]));
    }
    return result;
  }

  // Scope by destination. Never add a document's CSP or language to its resources.
  const scopes = ['main_frame', 'sub_frame', 'resources'];
  function changes(node, scope) {
    const requestHeaders = [], responseHeaders = [];
    if (scope === 'main_frame' || (scope === 'sub_frame' && node.frames)) {
      requestHeaders.push(...node.headers);
      responseHeaders.push(...node.policy);
    }
    if (node.hints) {
      requestHeaders.push(...MoeHints.requestHeaders);
      responseHeaders.push(...MoeHints.responseHeaders);
    }
    if (!requestHeaders.length && !responseHeaders.length) return null;
    const action = {type: 'modifyHeaders'};
    if (requestHeaders.length) action.requestHeaders = requestHeaders;
    if (responseHeaders.length) action.responseHeaders = responseHeaders;
    return action;
  }

  // A wildcard match pattern also includes its apex. Split nested wildcard
  // scopes at their roots and give the apex back to its nearest parent when
  // there is no exact override. Each document must run at most one script set.
  function plan(config, granted, browserUA) {
    const nodes = config.rules.map((rule, index) => ({
      rule, index, ...preferences(config, rule, granted[index], browserUA), exclude: [],
    }));
    const parents = new Map(), exact = new Set();
    for (const node of nodes) {
      if (node.rule.match === 'subdomains') parents.set(node.rule.host, node);
      else exact.add(node.rule.host);
    }
    const scripts = [], headers = [];
    function register(node, match, excludes, id) {
      if (!node.js.length) return;
      const script = {
        id: 'moe-' + id, js: node.js, matches: patterns(match), runAt: 'document_start',
        world: 'MAIN', allFrames: node.frames, persistAcrossSessions: true,
      };
      if (node.frames) script.matchOriginAsFallback = true;
      if (excludes.length) script.excludeMatches = excludes;
      scripts.push(script);
    }
    for (const node of nodes) {
      const {rule, index} = node;
      const wildcard = rule.match === 'subdomains';
      const apex = {host: rule.host, match: 'exact'};
      if (wildcard) node.exclude.push(...patterns(apex));
      const ancestors = [];
      const parts = rule.host.split('.');
      for (let i = 1; i < parts.length; i++) {
        const ancestor = parents.get(parts.slice(i).join('.'));
        if (!ancestor) continue;
        ancestors.push(ancestor);
      }
      const [parent] = ancestors;
      if (parent) {
        if (wildcard || !parents.has(rule.host)) parent.exclude.push(...patterns(rule));
        if (wildcard && !exact.has(rule.host)) register(parent, apex, [], 'apex-' + index);
      }
      const priority = wildcard ? 2 * rule.host.length : 1000;
      const prefix = wildcard ? '([a-z0-9-]+\\.)+' : '';
      const regexFilter = '^https?://' + prefix + rule.host.replaceAll('.', '\\.') + '\\.?(:[0-9]+)?/';
      for (const [slot, scope] of scopes.entries()) {
        const action = changes(node, scope);
        const inherited = ancestors.some(a => changes(a, scope));
        if (!action && !inherited) continue;
        const condition = scope === 'resources'
          ? {regexFilter, excludedResourceTypes: ['main_frame', 'sub_frame']}
          : {regexFilter, resourceTypes: [scope]};
        // Explicit native overrides must also stop less-specific parent rules.
        const id = 2 * (index * scopes.length + slot) + 1;
        if (inherited) headers.push({id, priority, condition, action: {type: 'allow'}});
        if (action) headers.push({id: id + 1, priority: priority + 1, condition, action});
      }
    }
    for (const node of nodes) register(node, node.rule, node.exclude, node.index);
    const active = nodes.map(node => node.js.length > 0 || node.policy.length > 0
      || (node.frames && node.headers.length > 0));
    return {scripts, headers, active};
  }

  return Object.freeze({presets, plan});
})();
