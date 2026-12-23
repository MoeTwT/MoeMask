import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/tracking.js';

const {validate, rule, id, sync, builtins} = MoeTracking;

function fixture() {
  const prefs = {tracking: {enabled: false}};
  const profile = {id: 1, action: {type: 'modifyHeaders'}};
  const api = {
    prefs, profile, rules: [profile], updates: 0, granted: true,
    storage: {local: {get: async () => prefs}},
    permissions: {contains: async ({origins}) => {
      assert.deepEqual(origins, ['http://*/*', 'https://*/*']);
      return api.granted;
    }},
    declarativeNetRequest: {
      getDynamicRules: async () => api.rules,
      updateDynamicRules: async ({removeRuleIds, addRules}) => {
        api.updates++;
        api.rules = api.rules.filter(r => !removeRuleIds.includes(r.id)).concat(addRules);
      },
    },
  };
  return api;
}

test('tracker block is opt-in, third-party only and independent from site preferences', async () => {
  const api = fixture();
  assert.deepEqual(await sync(api), {enabled:false, active:false});
  assert.equal(api.updates, 0);
  api.prefs.tracking = {enabled:true, targets:['ads.example.org'], exceptions:['news.example.net']};
  assert.equal((await sync(api)).active, true);
  const [profile, block] = api.rules;
  assert.equal(profile, api.profile);
  assert.equal(block.id, id);
  assert.equal(block.action.type, 'block');
  assert.equal(block.condition.domainType, 'thirdParty');
  assert.deepEqual(block.condition.excludedResourceTypes, ['main_frame']);
  assert.deepEqual(block.condition.excludedInitiatorDomains, ['news.example.net']);
  assert.ok(block.condition.requestDomains.includes('hm.baidu.com'));
  assert.ok(block.condition.requestDomains.includes('ads.example.org'));
  block.condition.requestDomains.reverse();
  await sync(api);
  assert.equal(api.updates, 1);
  api.prefs.tracking.exceptions = [];
  await sync(api);
  assert.equal(api.rules[1].condition.excludedInitiatorDomains, undefined);
  api.granted = false;
  assert.match((await sync(api)).error, /暂停/);
  assert.deepEqual(api.rules, [profile]);
  api.granted = true;
  await sync(api);
  assert.equal(api.rules.length, 2);
  api.prefs.tracking.enabled = false;
  await sync(api);
  assert.deepEqual(api.rules, [profile]);
});

test('validate domains and reject public suffixes, arbitrary patterns and excessive entries', () => {
  assert.deepEqual(validate({enabled:true, targets:builtins}).targets, builtins);
  const data = validate({enabled:true, targets:['AD.test.', 'ad.test'], exceptions:['中文.test']});
  assert.deepEqual(data.targets, ['ad.test']);
  assert.equal(data.exceptions[0], 'xn--fiq228c.test');
  assert.equal(rule(data).condition.requestDomains.length, builtins.length + 1);
  for (const target of ['com', 'github.io', 'co.uk', '192.0.2.1', '*.example.com', 'https://a.test', 'a.test/p']) {
    assert.throws(() => validate({enabled:true, exceptions:[target]}));
  }
  assert.throws(() => validate({enabled:true, targets:Array(501).fill('tracker.test')}));
  assert.throws(() => validate({enabled:'false'}));
});

test('failed install and missing readback never report active tracking protection', async () => {
  for (const update of [async () => {}, async () => { throw Error('quota'); }]) {
    const api = fixture();
    api.prefs.tracking.enabled = true;
    api.declarativeNetRequest.updateDynamicRules = update;
    const state = await sync(api);
    assert.ok(state.error);
    assert.equal(state.active, false);
    assert.deepEqual(api.rules, [api.profile]);
  }
});
