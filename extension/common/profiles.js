'use strict';

// Shared by the package builder and the extension. Only packaged, enumerated
// values become script names. No user-provided source runs in a web page.
globalThis.MoeProfiles = (() => {
  const {fingerprints, identity, patterns} = MoeRules;
  const scriptFields = ['screen', 'timezone', 'cpu', 'memory', 'touch',
    'hints', 'workers', 'canvas', 'webgl', 'audio'];
  const media = ['canvas', 'webgl', 'audio'];
  const fixedScopes = ['site', 'group'];
  const file = (field, value) => 'profiles/' + field + '-' + value.replaceAll('/', '_') + '.js';

  function presets() {
    const result = [];
    for (const ua of Object.keys(fingerprints.ua).filter(Boolean)) {
      for (const os of Object.keys(fingerprints.os).filter(Boolean)) {
        const profile = identity(ua, os, '');
        result.push({field: 'identity', value: profile, path: file('identity', profile.key)});
      }
    }
    for (const value of Object.keys(MoeRules.languages).filter(Boolean)) {
      result.push({field: 'language', value, path: file('language', value)});
    }
    for (const field of scriptFields) {
      for (const value of Object.keys(fingerprints[field]).filter(Boolean)) {
        if (fixedScopes.includes(value)) continue;
        result.push({field, value, path: file(field, value)});
      }
    }
    for (const scope of fixedScopes) {
      for (let index = 0; index < 8; index++) {
        for (let digit = 0; digit < 16; digit++) {
          const path = file('seed', scope + '-' + index + '-' + digit);
          result.push({field: 'seed', value: {scope, index, digit}, path});
        }
      }
      for (let mask = 1; mask < 1 << media.length; mask++) {
        const handlers = media.filter((_, i) => mask & (1 << i));
        result.push({field: 'fixed', value: scope, handlers, path: file('fixed', scope + '-' + mask)});
      }
    }
    return result;
  }

  function fixedChoices(config, rule) {
    if (rule.group === 'native') return [];
    const prefs = {...config.groups[rule.group], ...rule};
    return fixedScopes.map(scope => {
      const mask = media.reduce((m, field, i) => prefs[field] === scope ? m | (1 << i) : m, 0);
      const label = scope === 'group' ? 'group/' + rule.group : 'site/' + rule.match + '/' + rule.host;
      return {scope, mask, label};
    }).filter(item => item.mask);
  }

  const listRule = item => ({group: item.group, match: 'list', host: ''});
  async function deriveSeeds(config, granted, storage, items = []) {
    const labels = new Set(config.rules.concat(items.map(listRule)).flatMap((rule, index) => granted[index] ?
      fixedChoices(config, rule).map(item => item.label) : []));
    const seeds = new Map();
    if (!labels.size) return seeds;
    // Called only from the serialized background queue. Keep the root out of
    // config exports, page scripts and messages, and derive per-rule values.
    let {mediaKey} = await storage.get('mediaKey');
    if (!Array.isArray(mediaKey) || mediaKey.length !== 32 ||
        mediaKey.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
      mediaKey = Array.from(crypto.getRandomValues(new Uint8Array(32)));
      await storage.set({mediaKey});
    }
    const key = await crypto.subtle.importKey('raw', Uint8Array.from(mediaKey),
      {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
    const encoder = new TextEncoder();
    await Promise.all([...labels].map(async label => {
      const bytes = await crypto.subtle.sign('HMAC', key, encoder.encode(label));
      seeds.set(label, new DataView(bytes).getUint32(0));
    }));
    return seeds;
  }

  function preferences(config, rule, granted, browserUA, seeds) {
    const result = {js: [], headers: [], policy: [], hints: false, frames: false};
    if (!granted || rule.group === 'native') return result;
    const prefs = {...config.groups[rule.group], ...rule};
    result.frames = prefs.frames !== 'top';
    const persona = identity(prefs.ua || '', prefs.os || '', browserUA);
    // A native UA-CH platform or brand would contradict the selected UA.
    // Link both the request rules and the page script, including saved profiles.
    if (MoeRules.linkedHints(prefs, persona)) prefs.hints = 'block';
    result.hints = prefs.hints === 'block';
    result.policy = MoeIsolation.responseHeaders(prefs);
    if (prefs.language) {
      result.js.push(file('language', prefs.language));
      result.headers.push({header: 'Accept-Language', operation: 'set', value: prefs.language});
    }
    if (persona) {
      result.headers.push({header: 'User-Agent', operation: 'set', value: persona.ua});
      result.js.push(file('identity', persona.key));
    }
    for (const field of scriptFields) {
      if (prefs[field] && !fixedScopes.includes(prefs[field])) result.js.push(file(field, prefs[field]));
    }
    for (const {scope, mask, label} of fixedChoices(config, rule)) {
      const seed = seeds.get(label);
      if (!Number.isInteger(seed)) throw new Error('缺少本地媒体指纹设置。');
      for (let i = 0; i < 8; i++) {
        result.js.push(file('seed', scope + '-' + i + '-' + ((seed >>> (28 - 4 * i)) & 15)));
      }
      result.js.push(file('fixed', scope + '-' + mask));
    }
    return result;
  }

  // UA and language follow the destination, even for fonts, scripts and XHR.
  // Only documents receive the extra content security policy.
  const scopes = ['main_frame', 'sub_frame', 'resources'];
  function changes(node, scope) {
    const requestHeaders = [], responseHeaders = [];
    if (scope !== 'sub_frame' || node.frames) requestHeaders.push(...node.headers);
    if (scope === 'main_frame' || (scope === 'sub_frame' && node.frames)) {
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

  // A registered wildcard includes its apex. Exclude it for children-only
  // rules, and hand it back to the nearest parent when appropriate.
  function plan(config, granted, browserUA, seeds = new Map(), lists = null) {
    const owners = config.rules.concat((lists?.items ?? []).map(listRule)).map((rule, index) => ({
      index, ...preferences(config, rule, granted[index], browserUA, seeds),
    }));
    const nodes = [], parents = new Map(), exact = new Set();
    function add(rule, index, bulk) {
      const node = {rule, owner: owners[index], bulk};
      nodes.push(node);
      if (rule.match !== 'exact') parents.set(rule.host, node);
      else exact.add(rule.host);
    }
    config.rules.forEach((rule, i) => add(rule, i, false));
    if (lists) {
      for (const [host, i] of lists.domains) add({host, match: 'domain'}, config.rules.length + i, true);
      for (const [host, i] of lists.exact) add({host, match: 'exact'}, config.rules.length + i, true);
    }

    const scripts = [], headers = [], batches = new Map();
    function register(owner, matches, excludes, id) {
      if (!owner.js.length) return;
      const script = {
        id: 'moe-' + id, js: owner.js, matches, runAt: 'document_start',
        world: 'MAIN', allFrames: owner.frames, persistAcrossSessions: true,
      };
      if (owner.frames) script.matchOriginAsFallback = true;
      if (excludes?.length) script.excludeMatches = excludes;
      scripts.push(script);
    }
    function exclude(node, match) {
      if (node.owner.js.length) (node.exclude ??= []).push(...match);
    }
    function emit(owner, priority, constraint, inherited) {
      // Match both document types in one regex when both inherit the
      // same override. Keep distinct scopes for top-only and nested rules.
      const documents = owner.frames && ((inherited & 3) === 0 || (inherited & 3) === 3);
      for (const [slot, scope] of scopes.entries()) {
        if (documents && scope === 'sub_frame') continue;
        const action = changes(owner, scope);
        const override = inherited & (1 << slot);
        if (!action && !override) continue;
        const condition = scope === 'resources'
          ? {...constraint, excludedResourceTypes: ['main_frame', 'sub_frame']}
          : {...constraint, resourceTypes: documents ? ['main_frame', 'sub_frame'] : [scope]};
        if (override) headers.push({id: headers.length + 1, priority, condition, action: {type: 'allow'}});
        if (action) headers.push({id: headers.length + 1, priority: priority + 1, condition, action});
      }
    }
    for (const owner of owners) {
      owner.mask = scopes.reduce((m, scope, i) => changes(owner, scope) ? m | (1 << i) : m, 0);
    }
    for (const node of nodes) {
      const {rule, owner, bulk} = node;
      const {host, match} = rule;
      const tree = match !== 'exact';
      const apex = {host, match: 'exact'};
      if (match === 'subdomains') exclude(node, patterns(apex));
      const ancestors = [];
      if (!tree && parents.get(host)?.rule.match === 'domain') ancestors.push(parents.get(host));
      for (let i = host.indexOf('.'); i !== -1; i = host.indexOf('.', i + 1)) {
        const ancestor = parents.get(host.slice(i + 1));
        if (ancestor) ancestors.push(ancestor);
      }
      const [parent] = ancestors;
      if (parent) {
        if (tree || !parents.has(host) || parent.rule.host === host) {
          exclude(parent, bulk ? [listPattern(rule)] : patterns(rule));
        }
        if (match === 'subdomains' && !exact.has(host)) {
          register(parent.owner, patterns(apex), [], 'apex-' + owner.index);
        }
      }
      const inherited = ancestors.reduce((mask, a) => mask | a.owner.mask, 0);
      if (bulk) {
        // Siblings can share a registration. Never batch an ancestor together
        // with a descendant: an exclusion would then cover both.
        const key = [owner.index, match, ancestors.length, inherited].join('-');
        if (!batches.has(key)) batches.set(key, []);
        batches.get(key).push(node);
        continue;
      }
      const prefix = !tree ? '' : '([a-z0-9-]+\\.)' + (match === 'domain' ? '*' : '+');
      const regexFilter = '^https?://' + prefix + host.replaceAll('.', '\\.') + '\\.?(:[0-9]+)?/';
      emit(owner, tree ? 2 * host.length : 1000, {regexFilter}, inherited);
    }
    for (const node of nodes) {
      if (!node.bulk) register(node.owner, patterns(node.rule), node.exclude, node.owner.index);
    }
    function listPattern(rule) {
      return '*://' + (rule.match === 'domain' ? '*.' : '') + rule.host + '/*';
    }
    for (const [key, batch] of batches) {
      const [, match, level, inherited] = key.split('-');
      const {owner} = batch[0];
      const priority = match === 'exact' ? 1000 : 2 * (Number(level) + 1);
      // DNR requestDomains includes subdomains. Keep exact hosts anchored in
      // small regexes and never widen an exact CDN exception to its siblings.
      for (let start = 0; start < batch.length; start += 4000) {
        const part = batch.slice(start, start + 4000);
        if (owner.js.length) register(owner, part.map(n => listPattern(n.rule)),
          part.flatMap(n => n.exclude ?? []), 'list-' + key + '-' + start);
        if (!owner.mask && !Number(inherited)) continue;
        const domains = part.map(n => n.rule.host);
        if (match === 'domain') {
          emit(owner, priority, {requestDomains: domains, urlFilter: '|http'}, Number(inherited));
        } else {
          // Pack exact hosts together to stay under the dynamic regex quota.
          // Leave room for the anchors and port in Chromium's RE2 budget.
          const maxAlternativesLength = 97;
          let names = '';
          const flush = () => emit(owner, priority,
            {regexFilter: '^https?://(' + names + ')\\.?(:[0-9]+)?/'}, Number(inherited));
          for (const domain of domains) {
            const escaped = domain.replaceAll('.', '\\.');
            if (names && names.length + 1 + escaped.length > maxAlternativesLength) { flush(); names = ''; }
            names += (names ? '|' : '') + escaped;
          }
          if (names) flush();
        }
      }
    }
    const active = owners.map(node => node.js.length > 0 || node.policy.length > 0
      || (node.frames && node.headers.length > 0));
    return {scripts, headers, active};
  }

  return Object.freeze({presets, plan, deriveSeeds});
})();
