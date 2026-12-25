import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/compiled.js';
import '../extension/common/lists.js';
import '../extension/common/isolation.js';

const group = 'g_' + 'a'.repeat(32);
const self = 'moemask-id';

function fixture(fallbackMode = 'native') {
  const config = MoeRules.defaults();
  config.groups[group] = {name: 'Third', font: '', language: ''};
  config.rules = [
    {group: 'personal', host: 'app.test', match: 'domain'},
    {group: 'reading', host: 'cdn.test', match: 'domain'},
    {group: 'native', host: 'login.cdn.test', match: 'exact'},
    {group: 'personal', host: 'home.cdn.test', match: 'domain'},
    {group: 'reading', host: 'swap.home.cdn.test', match: 'domain'},
    {group: 'personal', host: 'app.cdn.test', match: 'exact'},
    {group: 'reading', host: 'children.test', match: 'subdomains'},
    {group: 'native', host: 'native.test', match: 'domain'},
  ];
  const items = [
    {group: 'reading', name: 'list', text: '+.images.test\nstatic.test\n+.app.test\n+.files.app.test'},
    {group: 'personal', name: 'inner', text: '+.private.images.test\napp.images.test'},
  ];
  const lists = {...MoeLists.index(config.rules, items), items};
  return {config, lists, fallbackMode};
}

// Browser domain arrays include descendants. Exercise the compiler's
// partitioning independently from the browser smoke test.
function blocks(rules, source, destination, type = 'image', scheme = 'https') {
  const has = (names, host) => names?.some(name => host === name || host.endsWith('.' + name));
  return rules.some(({condition: c}) => {
    if (c.excludedResourceTypes.includes(type)) return false;
    if (c.initiatorDomains && !has(c.initiatorDomains, source)) return false;
    if (has(c.excludedInitiatorDomains, source)) return false;
    if (c.requestDomains && !has(c.requestDomains, destination)) return false;
    if (has(c.excludedRequestDomains, destination)) return false;
    return !c.regexFilter || new RegExp(c.regexFilter).test(scheme + '://' + destination + ':8000/x');
  });
}

test('group isolation respects domain boundaries, exact targets, lists, native overrides and third-party scope', () => {
  const rules = MoeIsolation.plan(fixture(), true, self);
  assert.ok(rules.length);
  for (const rule of rules) {
    assert.equal(rule.action.type, 'block');
    assert.equal(rule.condition.domainType, 'thirdParty');
    assert.deepEqual(rule.condition.excludedResourceTypes, ['main_frame']);
    assert.ok(rule.priority > 4000);
  }
  const blocked = (target, type, scheme) => blocks(rules, 'a.app.test', target, type, scheme);
  for (const target of ['cdn.test','api.cdn.test','api.cdn.test.','swap.home.cdn.test','static.test',
    'xyz.login.cdn.test','images.test','api.app.images.test','a.children.test']) assert.ok(blocked(target), target);
  for (const target of ['home.cdn.test','login.cdn.test','app.cdn.test','unknown.test','other.static.test',
    'files.app.test','app.images.test','private.images.test','children.test']) assert.ok(!blocked(target), target);
  assert.ok(!blocked('cdn.test', 'main_frame'));
  assert.ok(blocked('static.test', 'websocket', 'wss'));
  assert.ok(blocked('cdn.test', 'sub_frame'));
  assert.ok(blocks(rules, 'images.test', 'app.test'));
  assert.ok(!blocks(rules, 'private.images.test', 'app.test'));
  assert.ok(blocks(rules, 'private.images.test', 'cdn.test'));
  assert.ok(!blocks(rules, 'native.test', 'cdn.test'));
  assert.ok(!blocks(rules, 'login.cdn.test', 'app.test'));
});

test('only grouped defaults participate and extension lookups never use the fallback group', () => {
  for (const mode of [group, 'reading', 'site', 'strict', 'native']) {
    const rules = MoeIsolation.plan(fixture(mode), false, self);
    const grouped = mode === group || mode === 'reading';
    assert.equal(blocks(rules, 'app.test', 'unlisted.test'), grouped);
    assert.equal(blocks(rules, 'unlisted.test', 'app.test'), grouped);
    assert.equal(blocks(rules, 'unlisted.test', 'cdn.test'), mode === group);
    assert.equal(blocks(rules, 'app.test', 'unlisted.static.test'), grouped);
    assert.ok(!blocks(rules, 'unlisted.test', 'native.test'));
    assert.ok(!blocks(rules, self, 'cdn.test'));
    assert.ok(!blocks(rules, self, 'app.test'));
  }
});

test('large suffix sets use a pair of DNR blocks rather than individual host rules', () => {
  const config = MoeRules.defaults();
  const items = ['personal','reading'].map(group => ({group,
    lines:Array.from({length:10000}, (_, i) => '+.' + group + i + '.test')}));
  const lists = {...MoeLists.index([], items), items};
  const rules = MoeIsolation.plan({config, lists});
  assert.equal(rules.length, 2);
  assert.ok(blocks(rules, 'personal500.test', 'reading900.test'));
  assert.ok(!blocks(rules, 'personal500.test', 'personal900.test'));
});

test('disabled by default, atomically updated, quota failure reported, revocation removes only isolation rules', async () => {
  let enabled, granted = true, updates = 0;
  const others = [{id:1,condition:{}}, {id:1000000, condition:{}}];
  let installed = [...others];
  const api = {
    storage: {local: {get: async () => ({groupIsolation:enabled})}},
    runtime: {getURL: () => 'chrome-extension://' + self + '/'},
    permissions: {contains: async ({origins}) => {
      assert.deepEqual(origins, MoeLists.all);
      return granted;
    }},
    declarativeNetRequest: {
      getDynamicRules: async () => installed,
      updateDynamicRules: async ({removeRuleIds, addRules}) => {
        updates++;
        installed = installed.filter(r => !removeRuleIds.includes(r.id)).concat(structuredClone(addRules));
      },
    },
  };
  const sync = (context = fixture()) => MoeIsolation.sync(api, context);
  assert.deepEqual(await sync(), {enabled:false, active:false});
  assert.equal(updates, 0);
  enabled = true;
  assert.equal((await sync()).active, true);
  for (const rule of installed) {
    rule.condition.initiatorDomains?.reverse();
    rule.condition.urlFilter ??= null;
    rule.condition.regexFilter ??= null;
  }
  assert.equal((await sync()).active, true);
  assert.equal(updates, 1);
  api.declarativeNetRequest.MAX_NUMBER_OF_DYNAMIC_RULES = 3;
  assert.ok((await sync(fixture(group))).error);
  assert.ok((await sync({...fixture(),error:'failed'})).error);
  assert.equal(updates, 1);
  granted = false;
  assert.ok((await sync()).error);
  assert.deepEqual(installed, others);
  enabled = false;
  assert.deepEqual(await sync(), {enabled:false, active:false});
});
