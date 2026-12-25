import test from 'node:test';
import assert from 'node:assert/strict';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/hints.js';
import '../extension/common/isolation.js';
import '../extension/common/profiles.js';
import '../extension/common/login.js';

const origin = 'https://shop.example.org:8443';
const profile = {frames:'block', resources:'same', workers:'block', language:'ja-JP', os:'windows', ua:'chrome'};
const action = MoeProfiles.loginHeaders(profile, 'Chrome/159.0');

function setup() {
  const event = () => ({addListener(fn) { this.fire = fn; }});
  const alarms = new Map(), rules = new Map([[1, {id:1}]]);
  const api = {
    alarms: {
      onAlarm:event(), get: async id => alarms.get(id),
      create: async (name, {when}) => alarms.set(name, {name, scheduledTime:when}),
      clear: async id => alarms.delete(id),
    },
    tabs: {onRemoved:event(), onUpdated:event(), get: async () => ({url: origin + '/sign-in?token=secret'})},
    declarativeNetRequest: {
      getSessionRules: async () => [...rules.values()],
      updateSessionRules: async ({addRules = [], removeRuleIds = []}) => {
        for (const id of removeRuleIds) rules.delete(id);
        for (const rule of addRules) rules.set(rule.id, rule);
      },
    },
  };
  let pending = Promise.resolve();
  const enqueue = task => pending = pending.then(task);
  const start = () => MoeLogin.start(api, enqueue);
  return {start, api, rules, alarms, ready: () => pending};
}

test('temporary sign-in keeps UA, language, hints and worker policy without restricting frames or connections', () => {
  const header = name => action.requestHeaders.find(h => h.header === name);
  assert.equal(header('Accept-Language').value, 'ja-JP');
  assert.match(header('User-Agent').value, /Windows/);
  assert.equal(header('Sec-CH-UA-Platform').operation, 'remove');
  assert.deepEqual(action.responseHeaders.filter(h => h.header === 'Content-Security-Policy'),
    [{header:'Content-Security-Policy', operation:'append', value:"worker-src 'none'"}]);
  assert.equal(MoeProfiles.loginHeaders({resources:'same'}, ''), null);
});

test('independent session exceptions stay with an exact tab and origin and leave startup rules alone', async () => {
  const {start, api, rules, alarms, ready} = setup();
  const login = start();
  await ready();
  await assert.rejects(login.open(7, origin + '/sign-in?token=secret', action));
  await login.open(7, origin, action);
  await login.open(9, origin, null);
  assert.equal(rules.size, 4);
  const [allow, headers] = [...rules.values()].filter(MoeLogin.own);
  assert.equal(allow.action.type, 'allow');
  assert.ok(headers.priority > allow.priority);
  for (const rule of [allow, headers]) {
    assert.deepEqual(rule.condition, {tabIds:[7], resourceTypes:['main_frame'], urlFilter:'|' + origin + '/'});
  }
  api.tabs.onUpdated.fire(7, {url:origin + '/account'}, {});
  await ready();
  assert.equal(alarms.size, 2);
  api.tabs.onUpdated.fire(7, {url:'https://shop.example.org/'}, {});
  await ready();
  assert.equal(login.get(7), undefined);
  assert.equal(alarms.size, 1);
  api.tabs.onRemoved.fire(9);
  await ready();
  assert.deepEqual([...rules.keys()], [1]);
  assert.equal(alarms.size, 0);
});

test('sleeping worker recovers live exceptions, removes orphans and expires after five minutes', async t => {
  t.mock.timers.enable({apis:['Date'], now:1000});
  const {start, api, rules, alarms, ready} = setup();
  const login = start();
  await ready();
  await login.open(8, origin, action);
  await login.open(9, origin, null);
  alarms.delete('login:9');
  const resumed = start();
  await ready();
  assert.equal(resumed.get(8).until, 301000);
  assert.equal(resumed.get(9), undefined);
  assert.ok(!JSON.stringify([...rules.values()]).includes('secret'));
  t.mock.timers.tick(300000);
  api.alarms.onAlarm.fire(alarms.get('login:8'));
  await ready();
  assert.deepEqual([...rules.keys()], [1]);
  assert.equal(alarms.size, 0);
});
