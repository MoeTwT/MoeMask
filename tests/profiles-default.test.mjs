import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/compiled.js';
import '../extension/common/lists.js';
import '../extension/common/isolation.js';
import '../extension/common/hints.js';
import '../extension/common/profiles.js';

const storage = {get: async () => ({mediaKey: Array(32).fill(9)})};
const item = (group, text) => ({group, text});
const rule = (host, match, group) => ({host, match, group});

function settings() {
  const config = MoeRules.defaults();
  Object.assign(config.groups.reading, {cpu: '8', language: 'ja-JP', ua: 'chrome', os: 'macos',
    workers: 'block', frames: 'block'});
  Object.assign(config.groups.personal, {cpu: '4', language: 'zh-CN'});
  return config;
}

async function build(config, items = [], mode = 'reading', browser = 'Chrome/159') {
  const fallback = MoeRules.fallback(mode);
  const granted = [...config.rules, ...items].map(() => true);
  const lists = items.length ? {...MoeLists.index(config.rules, items), items} : null;
  const seeds = await MoeProfiles.deriveSeeds(config, granted, storage, items, fallback);
  return MoeProfiles.plan(config, granted, browser, seeds, lists, fallback);
}

function assertHost({scripts, headers}, host, group) {
  const matches = pattern => {
    const [scheme, , target] = pattern.split('/');
    if (scheme === 'http:') return false;
    if (target === '*') return true;
    return target.startsWith('*.') ? host === target.slice(2) || host.endsWith(target.slice(1)) : host === target;
  };
  const registered = scripts.filter(script =>
    script.matches.some(matches) && !script.excludeMatches?.some(matches));
  assert.equal(registered.length, group === 'native' ? 0 : 1, host);
  const reading = group === 'reading';
  if (registered.length) {
    assert.ok(registered[0].js.includes('profiles/cpu-' + (reading ? '8' : '4') + '.js'), host);
    assert.equal(registered[0].js.includes('profiles/workers-block.js'), reading, host);
  }
  for (const type of ['main_frame', 'sub_frame', 'font']) {
    const hit = headers.filter(({condition: c}) =>
      (c.resourceTypes ? c.resourceTypes.includes(type) : !c.excludedResourceTypes.includes(type)) &&
      (!c.requestDomains || c.requestDomains.some(name => host === name || host.endsWith('.' + name))) &&
      (!c.regexFilter || new RegExp(c.regexFilter).test('https://' + host + ':8443/test')));
    const threshold = Math.max(0, ...hit.filter(h => h.action.type === 'allow').map(h => h.priority));
    const effective = hit.filter(h => h.priority > threshold).map(h => h.action);
    assert.equal(effective.length, group === 'native' ? 0 : 1, host + '/' + type);
    if (!effective.length) continue;
    const [action] = effective;
    assert.equal(action.requestHeaders.find(h => h.header === 'Accept-Language')?.value,
      reading ? 'ja-JP' : 'zh-CN', host);
    for (const field of ['User-Agent', 'Sec-CH-UA-Platform']) {
      assert.equal(action.requestHeaders.some(h => h.header === field), reading, host);
    }
    const csp = action.responseHeaders?.find(h => h.header === 'Content-Security-Policy');
    assert.equal(!!csp, reading && type !== 'font', host + '/' + type);
  }
}

test('default is last in active, lowest in DNR, and excluded by exact and children-only rules', async () => {
  const config = settings();
  config.rules = [rule('example.org', 'subdomains', 'personal'),
    rule('login.example.org', 'exact', 'native'), rule('standalone.test', 'domain', 'native')];
  const plan = await build(config);
  assert.deepEqual(plan.active, [true, false, false, true]);
  const root = plan.scripts.find(s => s.id === 'moe-default');
  assert.deepEqual(root.matches, ['http://*/*', 'https://*/*']);
  assert.equal(root.world, 'MAIN');
  assert.equal(root.runAt, 'document_start');
  assert.ok(plan.headers.some(h => h.priority === 1 && h.condition.urlFilter === '|http'));
  assertHost(plan, 'outside.test', 'reading');
  assertHost(plan, 'example.org', 'reading');
  assertHost(plan, 'child.example.org', 'personal');
  assertHost(plan, 'login.example.org', 'native');
  assertHost(plan, 'deeper.login.example.org', 'personal');
  assertHost(plan, 'www.standalone.test', 'native');
});

test('redundant list entries do not swallow an apex or a nested exception restoring the default', async () => {
  const config = settings();
  config.rules = [rule('docs.example.org', 'subdomains', 'personal'), rule('private.test', 'exact', 'native')];
  const items = [item('reading', 'docs.example.org\n+.org\n+.back.other.test\nsingle.other.test\nprivate.test'),
    item('personal', '+.other.test\n+.same.other.test\n+.override.back.other.test')];
  const plan = await build(config, items);
  assertHost(plan, 'docs.example.org', 'reading');
  assertHost(plan, 'api.docs.example.org', 'personal');
  assertHost(plan, 'private.test', 'native');
  assertHost(plan, 'other.test', 'personal');
  assertHost(plan, 'same.other.test', 'personal');
  assertHost(plan, 'single.other.test', 'reading');
  assertHost(plan, 'child.single.other.test', 'personal');
  assertHost(plan, 'child.back.other.test', 'reading');
  assertHost(plan, 'override.back.other.test', 'personal');
});

test('110k equivalent list domains share the default registration and per-document media seed', async () => {
  const config = settings();
  Object.assign(config.groups.reading, {canvas: 'site', audio: 'group'});
  const items = [item('reading', Array.from({length: 110000}, (_, i) => '+.d' + i + '.test').join('\n'))];
  const plan = await build(config, items);
  const base = await build(config);
  assert.deepEqual(plan.active, [true, true]);
  assert.deepEqual(plan.scripts, base.scripts);
  assert.deepEqual(plan.headers, base.headers);
  assert.ok(plan.scripts[0].js.includes('profiles/fixed-site-1.js'));
  assert.ok(plan.scripts[0].js.includes('profiles/fixed-group-4.js'));
});

test('standalone site template masks group identity and requires no manual or list grant slot', async () => {
  const config = settings();
  const plan = await build(config, [], 'site');
  assert.deepEqual(plan.active, [true]);
  assert.ok(plan.scripts[0].js.includes('profiles/fixed-site-7.js'));
  assert.deepEqual(plan.headers, []);
  assert.deepEqual(await build(config, [], null), {active: [], headers: [], scripts: []});
});

test('large exact sets pair domain and label count with optional ports and a final DNS dot', async () => {
  const config = settings();
  config.rules = [rule('native.test', 'exact', 'native')];
  const items = [item('personal', Array.from({length: 5000}, (_, i) => 'a.b.d' + i + '.test').join('\n'))];
  for (const browser of ['Chrome/159', 'Firefox/162']) {
    const plan = await build(config, items, 'reading', browser);
    const filters = plan.headers.filter(h => h.condition.requestDomains && h.condition.regexFilter);
    assert.ok(filters.length > 0 && filters.length <= 12);
    const regex = new RegExp(filters[0].condition.regexFilter);
    for (const url of ['http://a.b.d1.test/', 'https://a.b.d1.test.:443/path']) assert.ok(regex.test(url));
    for (const host of ['a.b.c.d1.test', 'a.d1.test', 'a-b.d1.test']) {
      assert.ok(!regex.test('https://' + host + ':8080/path'), host);
    }
    assertHost(plan, 'a.b.d4999.test', 'personal');
    assertHost(plan, 'x.a.b.d4999.test', 'reading');
    assertHost(plan, 'a.b.sibling.test', 'reading');
    if (browser.startsWith('Firefox')) {
      assertHost(plan, 'a.b.d4999.test.', 'personal');
      assertHost(plan, 'native.test.', 'native');
    }
  }
});
