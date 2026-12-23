'use strict';

// Lists are local snapshots of domain data, independent of the user's editable
// site rules. No scripts, proxy policies, IP rules or remote includes are run.
globalThis.MoeLists = (() => {
  const {maxBytes, maxEntries} = MoeCompiled;
  const all = ['http://*/*', 'https://*/*'];
  const base = 'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/';

  function source(category) {
    const key = category.trim().toLowerCase().replace(/\.list$/, '');
    if (!/^[a-z0-9][a-z0-9@!_-]{0,79}$/.test(key)) throw Error('请填写有效的分类名，例如 apple。');
    return base + key + '.list';
  }

  // Keep the existing storage key so refreshing a saved category replaces it.
  const onlinePrefix = 'GeoSite · ';
  const displayName = name => name.startsWith(onlinePrefix)
    ? '在线分类 · ' + name.slice(onlinePrefix.length) : name;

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
      throw Error('请选择 5 MB 以内的域名文本列表。');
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
      if (entries.size > maxEntries) throw Error('单份列表最多 20 万条。');
    }
    if (!entries.size) throw Error('没有可用域名。请选择 .mmr 或域名文本，不支持 IP 规则。');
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

  function validate(items, previouslyValidated = []) {
    // Only reuse entries already checked in this session. Always
    // recheck names, quotas, groups and permissions, even on a cache hit.
    const checked = new Map(previouslyValidated.map(item => [item.compiled ?? item.text, item]));
    if (!Array.isArray(items) || items.length > 24) throw Error('最多保存 24 份规则集。');
    let count = 0, length = 0;
    const names = new Set();
    return items.map(item => {
      if (!item || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 100 ||
          names.has(item.name) || !['personal', 'reading'].includes(item.group)) {
        throw Error('规则集名称、分组或内容无效。');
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
          throw Error('规则集格式无效，请重新加载。');
        }
        result = {name, group, text};
      } else {
        throw Error('规则集格式无效，请重新加载。');
      }
      if (length > maxBytes || count > maxEntries) throw Error('已保存的规则集合计最多 5 MB、20 万条。');
      return result;
    });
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

  return Object.freeze({source, parse, binaryPreview, permissions, validate, serialize, index, maxBytes, all, displayName, onlinePrefix});
})();
