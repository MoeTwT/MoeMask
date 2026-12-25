'use strict';

// Shared by the package builder and the extension. Only packaged, enumerated
// values become script names. No user-provided source runs in a web page.
globalThis.MoeProfiles = (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {fingerprints, identity, patterns} = MoeRules;
  const scriptFields = ['screen', 'timezone', 'cpu', 'memory', 'touch',
    'hints', 'workers', 'localFonts', 'canvas', 'webgl', 'audio'];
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
    for (const days of MoeRules.rotationDays) {
      for (const scopes of [['site'], ['group'], fixedScopes]) {
        const path = file('rotate', days + '-' + scopes.join('-'));
        result.push({field: 'rotate', value: {days, scopes}, path});
      }
    }
    for (const scope of [...fixedScopes, 'phase']) {
      for (let index = 0; index < 8; index++) {
        for (let digit = 0; digit < 16; digit++) {
          const path = file('seed', scope + '-' + index + '-' + digit);
          result.push({field: 'seed', value: {scope, index, digit}, path});
        }
      }
      if (scope === 'phase') continue;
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
      // A default and a list both use the actual document host in fixed.js.
      // Keep existing per-host values stable when a list is added or removed.
      const match = rule.match === 'default' ? 'list' : rule.match;
      const label = scope === 'group' ? 'group/' + rule.group : 'site/' + match + '/' + rule.host;
      // A rotating default must never share seed material with an explicit
      // list or a manually selected member of the same group.
      const cycle = rule.match === 'default' && rule.rotation;
      return {scope, mask, label: cycle ? 'default/' + cycle.days + '/' + cycle.start + '/' + label : label};
    }).filter(item => item.mask);
  }

  const listRule = item => ({group: item.group, match: 'list', host: ''});
  async function deriveSeeds(config, granted, storage, items = [], fallback = null) {
    const labels = new Set(config.rules.concat(items.map(listRule)).flatMap((rule, index) => granted[index] ?
      fixedChoices(config, rule).map(item => item.label) : []));
    if (fallback) for (const item of fixedChoices(config, fallback)) labels.add(item.label);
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

  function documentProfile(prefs, browserUA) {
    const result = {js: [], headers: [], policy: [], hints: false, frames: false};
    if (!prefs) return result;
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
    return result;
  }

  function preferences(config, rule, granted, browserUA, seeds) {
    if (!granted || rule.group === 'native') return documentProfile(null);
    const prefs = {...config.groups[rule.group], ...rule};
    const result = documentProfile(prefs, browserUA);
    for (const field of scriptFields) {
      if (field === 'timezone' && prefs.timezone && !Object.hasOwn(fingerprints.timezone, prefs.timezone)) {
        if (!MoeExitZone.zones.includes(prefs.timezone)) throw Error(tr('未知时区'));
        result.js.push(file('zone', prefs.timezone), 'profiles/zone-apply.js');
      } else if (prefs[field] && !fixedScopes.includes(prefs[field])) result.js.push(file(field, prefs[field]));
    }
    const choices = fixedChoices(config, rule);
    function appendValue(scope, seed) {
      if (!Number.isInteger(seed)) throw new Error(tr('缺少本地媒体指纹设置。'));
      for (let i = 0; i < 8; i++) {
        result.js.push(file('seed', scope + '-' + i + '-' + ((seed >>> (28 - 4 * i)) & 15)));
      }
    }
    const rotation = rule.match === 'default' && rule.rotation;
    if (choices.length && rotation) {
      for (const {scope, label} of choices) appendValue(scope, seeds.get(label));
      const {days, start} = rotation;
      // Only the phase within one interval is needed by the persistent script.
      appendValue('phase', start % (days * 86400000));
      result.js.push(file('rotate', days + '-' + choices.map(c => c.scope).join('-')));
    }
    for (const {scope, mask, label} of choices) {
      if (!rotation) appendValue(scope, seeds.get(label));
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
  function plan(config, granted, browserUA, seeds = new Map(), lists = null, fallback = null, startupURL = null) {
    // The caller passes a default only after checking both HTTP(S) grants.
    // Manual and list indices never move. The optional last slot belongs to it.
    const owners = config.rules.concat((lists?.items ?? []).map(listRule)).map((rule, index) =>
      preferences(config, rule, granted[index], browserUA, seeds));
    const root = fallback && {rule: fallback, owner: preferences(config, fallback, true, browserUA, seeds)};
    if (root) owners.push(root.owner);
    const profiles = new Map();
    owners.forEach((owner, index) => {
      if (root && index >= config.rules.length) {
        const key = JSON.stringify(owner);
        if (!profiles.has(key)) profiles.set(key, index);
        owner.profile = profiles.get(key);
      }
      owner.index = index;
    });
    const nodes = [], parents = new Map(), exact = new Set();
    function add(rule, index, bulk) {
      const node = {rule, owner: owners[index], bulk};
      nodes.push(node);
      if (rule.match !== 'exact') parents.set(rule.host, node);
      else exact.add(rule.host);
    }
    config.rules.forEach((rule, i) => add(rule, i, false));
    if (lists) {
      // Compare with the nearest list boundary, not just the default. A nested
      // exception can restore the default inside a differently configured tree.
      // Manual boundaries are already accounted for by MoeLists.index.
      function addList(host, i, match) {
        const index = config.rules.length + i;
        if (root) {
          let parent = match === 'exact' ? lists.domains.get(host) : undefined;
          for (let p = host.indexOf('.'); parent === undefined && p !== -1; p = host.indexOf('.', p + 1)) {
            parent = lists.domains.get(host.slice(p + 1));
          }
          const inherited = parent === undefined ? root.owner : owners[config.rules.length + parent];
          if (owners[index].profile === inherited.profile) return;
        }
        add({host, match}, index, true);
      }
      for (const [host, i] of lists.domains) addList(host, i, 'domain');
      for (const [host, i] of lists.exact) addList(host, i, 'exact');
    }

    const scripts = [], headers = [], batches = new Map();
    // Firefox treats a final DNS dot literally in match patterns and
    // requestDomains. Only add the dotted forms with confirmed global grants.
    const dotted = Boolean(root && /Firefox\//.test(browserUA));
    function scriptPatterns(values) {
      if (!dotted) return values;
      return values.flatMap(value => value.endsWith('://*/*') ? [value] :
        [value, value.slice(0, -2) + './*']);
    }
    function register(owner, matches, excludes, id) {
      if (!owner.js.length) return;
      const script = {
        id: 'moe-' + id, js: owner.js, matches: scriptPatterns(matches), runAt: 'document_start',
        world: 'MAIN', allFrames: owner.frames, persistAcrossSessions: true,
      };
      if (owner.frames) script.matchOriginAsFallback = true;
      if (excludes?.length) script.excludeMatches = scriptPatterns(excludes);
      scripts.push(script);
    }
    function exclude(node, match) {
      if (node.owner.js.length) (node.exclude ??= []).push(...match);
    }
    // A persisted redirect holds protected GET documents on an internal page
    // while Chrome is restoring MAIN scripts. Session allow rules disappear
    // on exit. Give each boundary space below its own modifyHeaders rule.
    function emit(owner, priority, constraint, inherited) {
      const base = startupURL ? priority * 3 + 1 : priority;
      if (startupURL && owner.js.length) {
        const {urlFilter, ...filter} = constraint;
        const condition = {...filter, regexFilter: filter.regexFilter ?? '^https?://',
          requestMethods: ['get'], resourceTypes: ['main_frame']};
        const redirect = {regexSubstitution: startupURL + '#\\0'};
        // All outermost gates share one low priority. One session rule is
        // sufficient for those, even with hundreds of thousands of domains.
        headers.push({id: headers.length + 1, priority: inherited ? base + 1 : 2,
          condition, action: {type: 'redirect', redirect}});
      } else if (startupURL && (inherited & 8) && !(inherited & 1)) {
        // A JS-only parent can still have an explicit native exception.
        headers.push({id:headers.length + 1, priority: base, action: {type: 'allow'},
          condition: {...constraint, requestMethods: ['get'], resourceTypes: ['main_frame']}});
      }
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
        if (override) headers.push({id: headers.length + 1, priority: base, condition, action: {type: 'allow'}});
        if (action) headers.push({id: headers.length + 1, priority: base + (startupURL ? 3 : 1), condition, action});
      }
    }
    for (const owner of owners) {
      owner.mask = scopes.reduce((m, scope, i) => changes(owner, scope) ? m | (1 << i) : m,
        startupURL && owner.js.length ? 8 : 0);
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
      if (root) ancestors.push(root);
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
        const parts = [owner.index, match, ancestors.length, inherited];
        if (!tree && (root || startupURL || lists.exact.size > 1000)) {
          const labels = host.split('.').length;
          if (labels <= 8) parts.push(labels);
        }
        const key = parts.join('-');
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
    if (root) {
      register(root.owner, ['http://*/*', 'https://*/*'], root.exclude, 'default');
      // emit adds one to the base priority. Every allow boundary outranks 1.
      emit(root.owner, 0, {urlFilter: '|http'}, 0);
    }
    function listPattern(rule) {
      return '*://' + (rule.match === 'domain' ? '*.' : '') + rule.host + '/*';
    }
    for (const [key, batch] of batches) {
      const [, match, level, inherited, labels] = key.split('-');
      const {owner} = batch[0];
      const priority = match === 'exact' ? 1000 : 2 * (Number(level) + 1);
      // requestDomains includes subdomains. Exact hosts always require an
      // anchored regex too. Keep both types within a 4000-pattern batch.
      const limit = dotted ? 2000 : 4000;
      for (let start = 0; start < batch.length; start += limit) {
        const part = batch.slice(start, start + limit);
        if (owner.js.length) register(owner, part.map(n => listPattern(n.rule)),
          part.flatMap(n => n.exclude ?? []), 'list-' + key + '-' + start);
        if (!owner.mask && !Number(inherited)) continue;
        const hosts = part.map(n => n.rule.host);
        const domains = dotted && (match === 'domain' || labels)
          ? hosts.flatMap(host => [host, host + '.']) : hosts;
        if (match === 'domain') {
          emit(owner, priority, {requestDomains: domains, urlFilter: '|http'}, Number(inherited));
        } else if (labels) {
          // An inherited default can require both allow and modifyHeaders.
          // Pair requestDomains with an anchored label count so one small regex
          // covers the batch without matching descendants. Use the standard
          // alternatives below for unusually deep names to limit RE2 expansion.
          const regexFilter = '^https?://[a-z0-9-]+(\\.[a-z0-9-]+){' +
            (Number(labels) - 1) + '}\\.?(:[0-9]+)?/';
          emit(owner, priority, {requestDomains: domains, regexFilter}, Number(inherited));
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

  function loginHeaders(choice, browserUA) {
    const workers = choice.resources === 'static' ? 'block' : choice.workers;
    const node = documentProfile({...choice, frames: '', resources: '', workers}, browserUA);
    return changes(node, 'main_frame');
  }
  return Object.freeze({presets, plan, deriveSeeds, loginHeaders});
})();
