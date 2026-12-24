import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/compiled.js';
import '../extension/common/lists.js';
import '../extension/common/isolation.js';
import '../extension/common/hints.js';
import '../extension/common/profiles.js';

const site = (host, match = 'domain', group = 'personal') => ({host, match, group});
const list = (name, text, group = 'personal') => ({name, text: MoeLists.parse(text).text, group});
function setup(rules, items = []) {
  const config = MoeRules.validate({...MoeRules.defaults(), rules});
  Object.assign(config.groups.personal, {cpu: '4', language: 'ja-JP'});
  Object.assign(config.groups.reading, {cpu: '8', language: 'en-US'});
  const index = MoeLists.index(config.rules, items);
  const {scripts, headers} = MoeProfiles.plan(config, [...rules, ...items].map(() => true), '', new Map(), {...index, items});
  function matches(host, pattern) {
    if (pattern.startsWith('http://')) return false;
    const name = pattern.split('/')[2];
    return name.startsWith('*.') ? host === name.slice(2) || host.endsWith(name.slice(1)) : host === name;
  }
  function check(host, expected) {
    const i = index.lookup(host);
    const fallback = i === undefined ? null : site(host, 'list', items[i].group);
    const actual = MoeRules.resolve(config, host, fallback);
    assert.equal(actual.group, expected, host);
    const registered = scripts.filter(s => s.matches.some(m => matches(host, m)) &&
      !s.excludeMatches?.some(m => matches(host, m)));
    assert.equal(registered.length, expected === 'native' ? 0 : 1, host);
    if (registered.length) assert.ok(registered[0].js.includes('profiles/cpu-' + actual.cpu + '.js'), host);
    for (const resource of ['main_frame', 'font']) {
      const hit = headers.filter(({condition: c}) => {
        if (c.resourceTypes ? !c.resourceTypes.includes(resource) : c.excludedResourceTypes.includes(resource)) return false;
        if (c.regexFilter) return new RegExp(c.regexFilter).test('https://' + host + ':443/x');
        return c.requestDomains.some(d => d === host || host.endsWith('.' + d));
      }).sort((a, b) => b.priority - a.priority)[0];
      const value = hit?.action.requestHeaders?.find(h => h.header === 'Accept-Language')?.value;
      assert.equal(value ?? '', actual.language, host + '/' + resource);
    }
  }
  return {check, headers, scripts};
}

test('domain covers apex and children, unlike an old children-only rule', () => {
  const root = site('example.org');
  assert.deepEqual(MoeRules.patterns(root), ['http://*.example.org/*', 'https://*.example.org/*']);
  assert.throws(() => MoeRules.validate({...MoeRules.defaults(), rules:[root, site(root.host,'subdomains')]}));
  for (const host of ['com','co.uk','github.io','127.0.0.1']) assert.throws(() => MoeRules.patterns(site(host)));
  const {check} = setup([root, site('a.example.org','subdomains','reading'), site('login.example.org','exact','native')]);
  for (const host of ['example.org','www.example.org','a.example.org','x.login.example.org']) check(host,'personal');
  check('x.y.a.example.org','reading');
  for (const host of ['login.example.org','notexample.org','example.org.test']) check(host,'native');
  const override = setup([root, site('example.org','exact','native')]);
  override.check('example.org','native');
  override.check('m.example.org','personal');
});

test('MetaCubeX data-only inputs keep exact and suffix meanings and never follow includes', () => {
  assert.equal(MoeLists.source('BILIBILI.list'), 'https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/meta/geo/geosite/bilibili.list');
  assert.ok(MoeLists.source('geolocation-!cn').endsWith('/geolocation-!cn.list'));
  for (const bad of ['../../evil', 'https://test', 'cn?x', '', 'cn%2f', 'cn#x']) assert.throws(() => MoeLists.source(bad));
  const parsed = MoeLists.parse(`# example
    payload:
      - '+.BILIBILI.com'
      - DOMAIN-SUFFIX,hdslb.com
      - DOMAIN,static.example.org
      - +.hdslb.com
      - +.cn
      - +.github.io
      - 192.0.2.11
      - IP-CIDR,192.0.2.0/24
      - https://example.org
      - DOMAIN-KEYWORD,example
      - RULE-SET,other,policy
  `);
  assert.equal(parsed.text, '+.bilibili.com\n+.hdslb.com\nstatic.example.org\n+.cn\n+.github.io');
  assert.deepEqual(parsed.broad, ['cn','github.io']);
  assert.equal(parsed.skipped,5);
  assert.equal(parsed.duplicates,1);
  assert.throws(() => MoeLists.parse('binary\0payload'));
  assert.throws(() => MoeLists.validate([{group:'personal',name:'n',text:'+.example.org\n*.foo'}]));
  assert.deepEqual(MoeLists.permissions({text:'+.hdslb.com'}), ['http://*.hdslb.com/*','https://*.hdslb.com/*']);
});

test('manual overrides win, exact CDN entries stay narrow and newer equal entries win', () => {
  const a = list('A','+.cn\n+.x.org\n+.media.tv\n+.assets.org\n+.login.x.org\n+.nested.x.org');
  const b = list('B','+.abc.cn\n+.media.tv\n+.login.x.org\nstatic.shared.net\nimage.assets.org','reading');
  const {check} = setup([site('abc.cn','subdomains','personal'), site('x.org','domain','personal'),
    site('media.tv','exact','native'), site('ads.assets.org','domain','native')], [a,b]);
  for (const h of ['a.cn','a.abc.cn','login.x.org','a.assets.org']) check(h,'personal');
  for (const h of ['abc.cn','static.shared.net','image.assets.org','video.media.tv']) check(h,'reading');
  for (const h of ['x.static.shared.net','media.tv','ads.assets.org','otherads.org']) check(h,'native');
});

test('large sets use batched match patterns and requestDomains, without consuming manual or regex quotas', () => {
  const data = Array.from({length:10001}, (_, i) => '+.d' + i + '.test').join('\n');
  const item = list('Large',data);
  assert.deepEqual(MoeLists.permissions(item), MoeLists.all);
  const {check, headers, scripts} = setup([], [item]);
  assert.equal(scripts.length,3);
  assert.equal(headers.length,6);
  assert.ok(headers.every(h => !h.condition.regexFilter && h.condition.requestDomains.length <= 4000));
  check('deep.d9999.test','personal');
  check('d10000.test','personal');
  check('d10001.test','native');
});

test('exact list entries share anchored alternatives without covering descendants', () => {
  const hosts = Array.from({length: 800}, (_, i) => 'cdn-' + String(i).padStart(3,'0') + '.example.test');
  const {check, headers} = setup([], [list('Assets',hosts.join('\n'))]);
  const filters = new Set(headers.map(h => h.condition.regexFilter));
  assert.equal(filters.size, 200);
  for (const host of [hosts[0],hosts[3],hosts[4],hosts.at(-1)]) {
    check(host, 'personal');
    check('sub.' + host, 'native');
    check(host + '.example', 'native');
  }
});

test('access preview keeps the 80/81 boundary for text and binary inputs', () => {
  for (const n of [80, 81]) {
    const raw = list('limit', Array.from({length: n}, (_, i) => 't' + i + '.test').join('\n'));
    const item = MoeLists.validate(MoeLists.serialize([raw]))[0];
    const expected = n === 80 ? n * 2 : 2;
    for (const value of [raw, item]) {
      assert.equal(MoeLists.permissions(value).length, expected);
      assert.equal(MoeLists.permissions(value) === MoeLists.all, n > 80);
    }
  }
});

test('skipped broad suffixes cannot survive in binary storage, exact sibling names survive', () => {
  const source = MoeLists.binaryPreview(MoeCompiled.encode('+.github.io\ngithub.io\n+.cn\n+.example.com'));
  const preview = MoeLists.selectBroad(source, new Set(['cn']));
  assert.equal(preview.compiled, undefined);
  assert.equal(preview.skipped, 1);
  assert.equal(preview.count, 3);
  assert.deepEqual(preview.broad, ['cn']);
  const stored = MoeLists.serialize([{name: 'n', text: preview.text, group: 'reading'}]);
  const restored = MoeLists.validate(stored)[0];
  assert.deepEqual(new Set(restored.lines), new Set(['+.cn', 'github.io', '+.example.com']));
  assert.equal(MoeLists.selectBroad(source, new Set(source.broad)).compiled, source.compiled);
  assert.equal(MoeLists.selectBroad(MoeLists.parse('+.cn'), new Set()).count, 0);
});

test('new authorization predicts other paused dependencies and respects host and scheme boundaries', () => {
  const deps = MoeLists.dependencies([
    site('a.test'), site('child.a.test', 'exact'), site('nota.test', 'exact'), site('native.test', 'exact', 'native')
  ], [list('combined', 'child.a.test\n+.b.test')], true);
  const grant = MoeRules.patterns(site('a.test'));
  const present = ['http://*.a.test/*', '*://*.b.test/*'];
  assert.deepEqual(MoeLists.impact(deps, present, grant), {
    added: ['https://*.a.test/*'], activated: ['*.a.test', 'child.a.test', 'combined'],
  });
  assert.deepEqual(MoeLists.impact(deps, [], MoeRules.patterns(site('a.test', 'exact'))).activated, []);
  assert.deepEqual(MoeLists.impact(deps, present, MoeLists.all).activated,
    ['*.a.test', 'child.a.test', 'nota.test', 'combined', '第三方跟踪拦截']);
  assert.deepEqual(MoeLists.impact(deps, ['<all_urls>'], MoeLists.all), {activated: [], added: []});
});

test('suggested cleanup excludes shared wildcard, partial and tracker grants', () => {
  const deps = MoeLists.dependencies([site('example.test', 'exact')], [list('remaining', '+.a.test')], false);
  const granted = [...MoeLists.all, 'https://*.example.test/*', 'http://*.a.test/*', 'https://unused.test/*'];
  assert.deepEqual(MoeLists.unusedOrigins(deps, granted), ['https://unused.test/*']);
  assert.deepEqual(MoeLists.unusedOrigins(MoeLists.dependencies([], [], true), MoeLists.all), []);
  assert.deepEqual(MoeLists.unusedOrigins([], MoeLists.all), MoeLists.all);
});

test('overlap preview handles exact, subdomain, wildcard, nested suffix and lookalikes', () => {
  const a = list('A', 'x.example.test\n+.assets.test');
  const others = [site('example.test'), site('x.example.test', 'subdomains'), site('assets.test', 'exact'),
    list('nested', '+.a.assets.test'), list('lookalike', 'notassets.test'), list('wide', '+.example.test')];
  assert.deepEqual(MoeLists.overlaps(a, others), [others[0], others[2], others[3], others[5]]);
});

test('default protection retains whole-site permissions and counts as a separate grant dependency', () => {
  for (const mode of ['site', 'strict', 'reading', 'personal']) {
    const deps = MoeLists.dependencies([], [], false, mode);
    assert.deepEqual(MoeLists.unusedOrigins(deps, MoeLists.all), []);
    assert.deepEqual(MoeLists.impact(deps, [], MoeLists.all).activated, ['默认保护']);
    assert.deepEqual(MoeLists.impact(deps, [], ['http://*/*']).activated, []);
    const combined = MoeLists.dependencies([], [], true, mode);
    assert.deepEqual(MoeLists.impact(combined, [], MoeLists.all).activated, ['第三方跟踪拦截', '默认保护']);
  }
  assert.deepEqual(MoeLists.dependencies([], [], false, 'native'), []);
});

test('saved list cache shares only decoded contents and revalidates every metadata change', () => {
  const [record] = MoeLists.serialize([list('sample', '+.example.org')]);
  const [first] = MoeLists.validateSaved([record]);
  const [edited] = MoeLists.validateSaved([{...record, group:'reading', name:'changed'}]);
  assert.equal(first.lines, edited.lines);
  assert.equal(edited.group, 'reading');
  assert.equal(edited.name, 'changed');
  assert.throws(() => MoeLists.validateSaved([{...record, group:'invalid'}]));
  assert.throws(() => MoeLists.validateSaved([{...record, compiled:'broken'}]));
  assert.deepEqual(MoeLists.validateSaved([]), []);
});

test('cached domain lists still require an existing custom group', () => {
  const {groups} = MoeRules.defaults();
  const id = 'g_' + '1'.repeat(32);
  groups[id] = {...groups.reading, name:'News'};
  const rows = [{name:'news', group:id, text:'+.example.org'}];
  const saved = MoeLists.validate(rows, [], groups);
  assert.equal(saved[0].group, id);
  delete groups[id];
  assert.throws(() => MoeLists.validate(rows, saved, groups));
});
