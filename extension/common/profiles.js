'use strict';

// Shared by the package builder and the extension. Only packaged, enumerated
// values become script names. No user-provided source runs in a web page.
globalThis.MoeProfiles = (() => {
  const {fingerprints, identity, patterns} = MoeRules;
  const hardware = ['screen', 'timezone', 'cpu', 'memory', 'touch'];
  const file = (field, value) => 'profiles/' + field + '-' + value.replaceAll('/', '_') + '.js';

  function presets() {
    const result = [];
    for (const ua of Object.keys(fingerprints.ua).filter(Boolean)) {
      for (const os of Object.keys(fingerprints.os).filter(Boolean)) {
        const profile = identity(ua, os, '');
        result.push({field: 'identity', value: profile, path: file('identity', profile.key)});
      }
    }
    for (const field of hardware) {
      for (const value of Object.keys(fingerprints[field]).filter(Boolean)) {
        result.push({field, value, path: file(field, value)});
      }
    }
    return result;
  }

  function preferences(config, rule, granted, browserUA) {
    const result = {js: [], headers: []};
    if (!granted || rule.group === 'native') return result;
    const prefs = {...config.groups[rule.group], ...rule};
    const persona = identity(prefs.ua || '', prefs.os || '', browserUA);
    if (prefs.language) {
      result.headers.push({header: 'Accept-Language', operation: 'set', value: prefs.language});
    }
    if (persona) {
      result.headers.push({header: 'User-Agent', operation: 'set', value: persona.ua});
      result.js.push(file('identity', persona.key));
    }
    for (const field of hardware) {
      if (prefs[field]) result.js.push(file(field, prefs[field]));
    }
    return result;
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
        world: 'MAIN', allFrames: false, persistAcrossSessions: true,
      };
      if (excludes.length) script.excludeMatches = excludes;
      scripts.push(script);
    }
    for (const node of nodes) {
      const {rule, index} = node;
      const wildcard = rule.match === 'subdomains';
      const apex = {host: rule.host, match: 'exact'};
      if (wildcard) node.exclude.push(...patterns(apex));
      let parent, ancestorHeaders = false;
      const parts = rule.host.split('.');
      for (let i = 1; i < parts.length; i++) {
        const ancestor = parents.get(parts.slice(i).join('.'));
        if (!ancestor) continue;
        parent ??= ancestor;
        if (ancestor.headers.length) ancestorHeaders = true;
      }
      if (parent) {
        if (wildcard || !parents.has(rule.host)) parent.exclude.push(...patterns(rule));
        if (wildcard && !exact.has(rule.host)) register(parent, apex, [], 'apex-' + index);
      }
      if (!node.headers.length && !ancestorHeaders) continue;
      const priority = wildcard ? 2 * rule.host.length : 1000;
      const prefix = wildcard ? '([a-z0-9-]+\\.)+' : '';
      const condition = {
        regexFilter: '^https?://' + prefix + rule.host.replaceAll('.', '\\.') + '\\.?(:[0-9]+)?/',
        resourceTypes: ['main_frame'],
      };
      // A specific override may restore just one header. A lower-priority allow
      // stops our ancestor modifications without suppressing our own changes.
      if (ancestorHeaders) {
        headers.push({id: 2 * index + 1, priority, condition, action: {type: 'allow'}});
      }
      if (node.headers.length) {
        headers.push({id: 2 * index + 2, priority: priority + 1, condition,
          action: {type: 'modifyHeaders', requestHeaders: node.headers}});
      }
    }
    for (const node of nodes) register(node, node.rule, node.exclude, node.index);
    return {scripts, headers, active: nodes.map(node => node.js.length > 0)};
  }

  return Object.freeze({presets, plan});
})();
