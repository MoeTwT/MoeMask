'use strict';

// Chrome persists the union of positive match patterns with a quadratic
// duplicate check. Replace dense public dictionary hits with a packaged
// hostname check, leaving private additions and exclusions in the browser.
globalThis.MoeAccelerate = (() => {
  const batch = /^moe-list-(\d+-domain-\d+-\d+)-\d+$/;
  const host = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*$/;
  const minimum = 8;
  const pattern = name => '*://*.' + name + '/*';
  const presets = script => script.js?.length && script.js.every(path => /^profiles\/[\w-]+\.js$/.test(path));
  const gated = (folder, js) => [...js, 'end.js'].map(path => 'fast/' + folder + '/' + path);

  function signature({id, matches, excludeMatches, ...settings}) {
    return JSON.stringify(settings);
  }

  function compress(key, siblings, dictionaries, replacements) {
    const [first] = siblings;
    const settings = signature(first);
    if (!presets(first) || siblings.some(script => signature(script) !== settings)) return;

    const remaining = new Set();
    const exclusions = new Set();
    for (const script of siblings) {
      for (const value of script.matches) remaining.add(value);
      for (const value of script.excludeMatches ?? []) exclusions.add(value);
    }

    const fast = [];
    for (const {id, hosts} of dictionaries) {
      // Count only literal positive trees in this batch. A wider ancestor,
      // a child host or another profile cannot supply a missing hit.
      if (remaining.size * 10 < hosts.length * 9) continue;
      const found = [], missing = [], tlds = new Set();
      for (const name of hosts) {
        const value = pattern(name);
        if (remaining.has(value)) {
          found.push(value);
          tlds.add(name.slice(name.lastIndexOf('.') + 1));
        } else {
          missing.push(value);
          if (missing.length * 10 > hosts.length) break;
        }
      }
      if (found.length < minimum || found.length * 10 < hosts.length * 9 ||
          found.length < 2 * tlds.size) continue;

      // Consumed members are also missing from any later overlapping dictionary.
      for (const value of found) remaining.delete(value);
      const omit = new Set(exclusions);
      for (const value of missing) omit.add(value);
      const script = {
        ...first, id: 'moe-fast-' + key + '-' + id, matches: [...tlds].map(pattern),
        js: ['fast/' + id + '.js', ...gated(id[0], first.js)],
      };
      if (omit.size) script.excludeMatches = [...omit];
      fast.push(script);
    }
    if (!fast.length) return;

    for (const script of siblings) {
      const matches = script.matches.filter(value => remaining.has(value));
      const result = script === first ? fast : [];
      if (matches.length) result.push({...script, matches});
      replacements.set(script, result);
    }
  }

  function compressDefault(script, dictionaries) {
    if (!script.excludeMatches?.length || !presets(script)) return script;
    const exclusions = new Set(script.excludeMatches);
    const guards = [];
    for (const {id, hosts} of dictionaries) {
      // One missing tree would incorrectly suppress the default for that site.
      // Never approximate an exact host or two scheme-specific exceptions.
      if (!hosts.every(name => exclusions.has(pattern(name)))) continue;
      guards.push('fast/not-' + id + '.js');
      for (const name of hosts) exclusions.delete(pattern(name));
    }
    if (!guards.length) return script;
    const result = {...script, js: ['fast/start.js', ...guards, ...gated('default', script.js)]};
    if (exclusions.size) result.excludeMatches = [...exclusions];
    else delete result.excludeMatches;
    return result;
  }

  return function accelerate(scripts, dictionaries) {
    const ids = new Set();
    const valid = dictionaries.filter(({id, hosts}) => {
      if (!/^[ab]-[a-z]+$/.test(id) || ids.has(id) || !Array.isArray(hosts) ||
          hosts.length < minimum || !hosts.every(name => typeof name === 'string' && host.test(name)) ||
          new Set(hosts).size !== hosts.length) return false;
      ids.add(id);
      return true;
    });
    const groups = new Map(), replacements = new Map();
    for (const script of scripts) {
      if (script.id === 'moe-default') replacements.set(script, [compressDefault(script, valid)]);
      const key = batch.exec(script.id)?.[1];
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(script);
    }
    for (const [key, siblings] of groups) compress(key, siblings, valid, replacements);
    return scripts.flatMap(script => replacements.get(script) ?? [script]);
  };
})();

// The persistent redirects apply only during startup. The session rules
// override those redirects, always below the profile's own header changes.
// Keep nested overrides scoped so they cannot suppress a parent on siblings.
globalThis.MoeReadyRules = function readyRules(headers) {
  const ready = [];
  let outer = false;
  for (const {action, priority, condition} of headers) {
    if (action.type !== 'redirect') continue;
    if (priority === 2) {
      outer = true;
      continue;
    }
    const scope = {...condition};
    if (scope.regexFilter === '^https?://') {
      delete scope.regexFilter;
      scope.urlFilter = '|http';
    }
    ready.push({id: ready.length + 1, priority: priority + 1, action: {type: 'allow'}, condition: scope});
  }
  if (outer) ready.push({id: ready.length + 1, priority: 3, action: {type: 'allow'},
    condition: {urlFilter: '|http', requestMethods: ['get'], resourceTypes: ['main_frame']}});
  return ready;
};
