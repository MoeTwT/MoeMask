'use strict';

// Lists are local snapshots of domain data, independent of the user's editable
// site rules. No scripts, proxy policies, IP rules or remote includes are run.
globalThis.MoeLists = (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {maxBytes, maxEntries} = MoeCompiled;
  const all = ['http://*/*', 'https://*/*'];
  const base = 'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/';

  function source(category) {
    const key = category.trim().toLowerCase().replace(/\.list$/, '');
    if (!/^[a-z0-9][a-z0-9@!_-]{0,79}$/.test(key)) throw Error(tr('请填写有效的分类名，例如 apple。'));
    return base + key + '.list';
  }

  // Keep the existing storage key so refreshing a saved category replaces it.
  const onlinePrefix = 'GeoSite · ';
  const displayName = name => name.startsWith(onlinePrefix)
    ? tr('在线分类 · ') + name.slice(onlinePrefix.length) : name;

  function isBroad(host) {
    return MoePublicSuffixes.has(host) || MoePublicSuffixes.has('*.' + host) ||
      MoePublicSuffixes.has('*.' + host.slice(host.indexOf('.') + 1));
  }

  function binaryPreview(data) {
    const {lines} = MoeCompiled.decode(data);
    const broad = [];
    for (const line of lines) {
      if (line.startsWith('+.') && isBroad(line.slice(2))) broad.push(line.slice(2));
    }
    return {text: lines.join('\n'), count: lines.length, broad, skipped: 0, duplicates: 0,
      compiled: MoeCompiled.store(data)};
  }

  function parse(input) {
    if (typeof input !== 'string' || input.length > maxBytes || input.includes('\0')) {
      throw Error(tr('请选择 5 MB 以内的域名文本列表。'));
    }
    const entries = new Set(), broad = [];
    let skipped = 0, duplicates = 0;
    for (let line of input.split('\n')) {
      line = line.replace(/#.*/, '').trim();
      if (!line || line === 'payload:') continue;
      line = line.replace(/^-\s+/, '').replace(/^(['"])(.*)\1$/, '$2').trim();
      const domain = /^(?:\+\.|DOMAIN-SUFFIX\s*,)/i.test(line);
      const raw = line.replace(/^(?:\+\.|DOMAIN(?:-SUFFIX)?\s*,)/i, '').trim();
      let host;
      try {
        host = MoeRules.normalizeHost(raw);
        if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || (!host.includes('.') &&
            !(domain && MoePublicSuffixes.has(host)))) throw Error();
      } catch {
        skipped++;
        continue;
      }
      const key = (domain ? '+.' : '') + host;
      if (entries.has(key)) { duplicates++; continue; }
      entries.add(key);
      if (domain && isBroad(host)) broad.push(host);
      if (entries.size > maxEntries) throw Error(tr('单份列表最多 20 万条。'));
    }
    if (!entries.size) throw Error(tr('没有可用域名。请选择 .mmr 或域名文本，不支持 IP 规则。'));
    return {text: [...entries].join('\n'), count: entries.size, broad, skipped, duplicates};
  }

  function permissions(item) {
    const lines = item.lines ?? item.text.split('\n', 81);
    if (lines.length > 80) return all;
    return lines.flatMap(line => {
      const target = line.replace(/^\+\./, '*.');
      return ['http://' + target + '/*', 'https://' + target + '/*'];
    });
  }

  // Only predict the effect of host grants for the settings UI. The browser
  // remains authoritative for all actual registration and permission checks.
  function dependencies(rules, items, trackingEnabled, fallback) {
    const result = rules.filter(rule => rule.group !== 'native').map(rule => ({
      label: (rule.match === 'exact' ? '' : '*.') + rule.host, origins: MoeRules.patterns(rule),
    }));
    for (const item of items) result.push({label: displayName(item.name), origins: permissions(item)});
    if (trackingEnabled) result.push({label: tr('第三方跟踪拦截'), origins: all});
    if (MoeRules.fallback(fallback)) result.push({label: tr('默认保护'), origins: all});
    return result;
  }

  // Covering patterns include the apex but never a lookalike host. An exact
  // grant cannot satisfy a request for every child of that host.
  function coveringPatterns(origin) {
    const match = /^(https?):\/\/([^/]+)\/\*$/.exec(origin);
    if (!match) return [origin];
    const [, scheme, host] = match;
    const result = ['<all_urls>'];
    for (const protocol of [scheme, '*']) {
      const prefix = protocol + '://';
      result.push(prefix + host + '/*', prefix + '*/*');
      let suffix = host.replace(/^\*\./, '');
      while (suffix !== '*') {
        result.push(prefix + '*.' + suffix + '/*');
        const dot = suffix.indexOf('.');
        if (dot < 0) break;
        suffix = suffix.slice(dot + 1);
      }
    }
    return result;
  }

  function coverage(origins) {
    const grants = new Set(origins);
    return origin => coveringPatterns(origin).some(pattern => grants.has(pattern));
  }

  function impact(deps, granted, requested) {
    const before = coverage(granted), after = coverage([...granted, ...requested]);
    const added = requested.filter(origin => !before(origin));
    const activated = deps.filter(({origins}) => !origins.every(before) && origins.every(after))
      .map(dep => dep.label);
    return {added, activated};
  }

  function unusedOrigins(deps, granted) {
    const relevant = new Set();
    for (const dep of deps) {
      for (const origin of dep.origins) {
        for (const pattern of coveringPatterns(origin)) relevant.add(pattern);
      }
    }
    return granted.filter(origin => !relevant.has(origin) && /^https?:\/\/[^/]+\/\*$/.test(origin));
  }

  function selectBroad(result, included) {
    const removed = new Set(result.broad.filter(host => !included.has(host)).map(host => '+.' + host));
    if (!removed.size) return result;
    const lines = result.text.split('\n').filter(line => !removed.has(line));
    // Do not retain a compiled payload which still contains excluded entries.
    return {text: lines.join('\n'), count: lines.length, broad: result.broad.filter(host => included.has(host)),
      skipped: result.skipped + removed.size, duplicates: result.duplicates};
  }

  // Test each side for a match against the other side's suffixes. A narrower
  // suffix can intersect a wider one even when their strings differ.
  function overlaps(candidate, others) {
    if (!others.length) return [];
    const exact = new Set(), domains = new Set();
    for (const line of candidate.text.split('\n')) {
      if (line.startsWith('+.')) domains.add(line.slice(2));
      else exact.add(line);
    }
    const parents = new Set();
    for (const set of [exact, domains]) {
      for (const host of set) {
        for (let i = host.indexOf('.'); i !== -1; i = host.indexOf('.', i + 1)) parents.add(host.slice(i + 1));
      }
    }
    function intersects(host, match) {
      if (match !== 'subdomains' && exact.has(host)) return true;
      if (match !== 'exact' && parents.has(host)) return true;
      if (domains.has(host)) return true;
      for (let i = host.indexOf('.'); i !== -1; i = host.indexOf('.', i + 1)) {
        if (domains.has(host.slice(i + 1))) return true;
      }
      return false;
    }
    return others.filter(item => {
      if (item.host) return intersects(item.host, item.match);
      return (item.lines ?? item.text.split('\n')).some(line =>
        line.startsWith('+.') ? intersects(line.slice(2), 'domain') : intersects(line, 'exact'));
    });
  }

  function validate(items, previouslyValidated = [], groups = MoeRules.defaults().groups) {
    // Only reuse entries already checked in this session. Always
    // recheck names, quotas, groups and permissions, even on a cache hit.
    const checked = new Map(previouslyValidated.map(item => [item.compiled ?? item.text, item]));
    if (!Array.isArray(items) || items.length > 24) throw Error(tr('最多保存 24 份规则集。'));
    let count = 0, length = 0;
    const names = new Set();
    return items.map(item => {
      if (!item || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 100 ||
          names.has(item.name) || !MoeRules.isGroup(item.group, groups)) {
        throw Error(tr('规则集名称、分组或内容无效。'));
      }
      const {name, group, text, compiled} = item;
      names.add(name);
      let result;
      if (typeof compiled === 'string' && text === undefined) {
        const old = checked.get(compiled);
        const decoded = old?.compiled === compiled ? old : MoeCompiled.decode(MoeCompiled.bytes(compiled));
        length += decoded.length;
        count += decoded.lines.length;
        result = {name, group, compiled, lines: decoded.lines, length: decoded.length};
      } else if (typeof text === 'string' && compiled === undefined) {
        length += text.length;
        count += text.split('\n').length;
        if (checked.get(text)?.text !== text && parse(text).text !== text) {
          throw Error(tr('规则集格式无效，请重新加载。'));
        }
        result = {name, group, text};
      } else {
        throw Error(tr('规则集格式无效，请重新加载。'));
      }
      if (length > maxBytes || count > maxEntries) throw Error(tr('已保存的规则集合计最多 5 MB、20 万条。'));
      return result;
    });
  }

  // Options and the permission panel read the same saved data. Share decoded
  // payloads in this page only, never permission decisions or pending imports.
  let savedItems = [];
  function validateSaved(rows, groups) {
    savedItems = validate(rows, savedItems, groups);
    return savedItems;
  }

  // Keep the legacy form readable. Convert only on a successful save.
  function serialize(items) {
    return items.map(({name, group, compiled, text}) => ({
      name, group, compiled: compiled ?? MoeCompiled.store(MoeCompiled.encode(text)),
    }));
  }

  function parent(host, map) {
    for (let i = host.indexOf('.'); i !== -1; i = host.indexOf('.', i + 1)) {
      const value = map.get(host.slice(i + 1));
      if (value !== undefined) return value;
    }
  }

  // Keep one owner at each boundary. Manual rules win over lists, even over
  // more specific entries. Within lists exact > longest suffix > newest list.
  function index(rules, items) {
    const manual = new Map(), singles = new Set();
    for (const rule of rules) {
      if (rule.match === 'exact') singles.add(rule.host);
      else manual.set(rule.host, rule.match);
    }
    const domains = new Map(), exact = new Map();
    items.forEach((item, i) => {
      for (const line of item.lines ?? item.text.split('\n')) {
        const domain = line.startsWith('+.');
        const host = domain ? line.slice(2) : line;
        if (manual.get(host) === 'domain' || parent(host, manual)) continue;
        if (domain) domains.set(host, i);
        else if (!singles.has(host)) exact.set(host, i);
      }
    });
    for (const [host, i] of domains) {
      if (manual.get(host) === 'subdomains') {
        domains.delete(host);
        if (!singles.has(host) && !exact.has(host)) exact.set(host, i);
      }
    }
    function lookup(host) {
      return exact.get(host) ?? domains.get(host) ?? parent(host, domains);
    }
    return {domains, exact, lookup};
  }

  return Object.freeze({source, parse, binaryPreview, permissions, validate, validateSaved, serialize, index, maxBytes, all, displayName, onlinePrefix,
    dependencies, impact, unusedOrigins, selectBroad, overlaps});
})();
