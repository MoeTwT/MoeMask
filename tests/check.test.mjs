import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import '../extension/common/check-probe.js';
import '../extension/common/check.js';

const {clean, authorized, inspect} = globalThis.MoeCheck;
const origin = 'https://example.org:8443';
const tab = {id: 12, url: origin + '/private?token=secret#part'};
const target = {id: 12, origin};
const sample = {
  values: {ua: 'Browser', touch: '0'},
  canvas: ['abcd1234', 'abcd1234'],
  webgl: ['unavailable', 'unavailable'],
  audio: ['00000000', '33333333'],
};

test('probe is serializable and aborts before sampling another origin', async () => {
  const probe = vm.runInNewContext('(' + MoeProbe.toString() + ')', {location: {origin}});
  assert.equal(await probe('https://other.example.org'), null);
});

test('two independent measurements do not return raw buffers or page content', async () => {
  let draws = 0;
  const context = {
    location: {origin},
    navigator: {
      userAgent: 'Site UA', languages: ['zh-TW'], maxTouchPoints: 0,
      userAgentData: {brands: [{brand: 'Browser', version: '1'}], platform: 'Test',
        getHighEntropyValues: async () => ({architecture: 'x86', bitness: '64', platformVersion: '2'})},
    },
    document: {createElement: () => ({
      getContext: kind => kind === '2d' ? {
        fillRect() {}, fillText() {},
        getImageData() { return {data: new Uint8Array([++draws, 2, 3])}; },
      } : null,
    })},
    OfflineAudioContext: class { constructor() { throw {name: 'NotAllowedError'}; } },
  };
  const probe = vm.runInNewContext('(' + MoeProbe.toString() + ')', context);
  const raw = await probe(origin);
  const report = clean(raw);
  assert.equal(draws, 2);
  assert.match(raw.canvas[0], /^[0-9a-f]{8}$/);
  assert.equal(report.canvas.state, '两次不同');
  assert.equal(report.webgl.state, '不可用');
  assert.equal(report.audio.state, '访问被拒');
  assert.equal(report.values.ua, 'Site UA');
  assert.equal(report.values.touch, '0');
  assert.equal(report.values.arch, 'x86');
  assert.equal(report.values.entropy, '返回数据');
  assert.equal(report.values.hints, 'Browser 1');
});

test('only known and bounded values reach the report', () => {
  const result = clean({...sample, values: {
    ua: '\u202e' + 'a'.repeat(800), platform: {}, unknown: 'private', cpu: 5,
  }});
  assert.ok(result.values.ua.length <= 512);
  assert.ok(!result.values.ua.includes('\u202e'));
  assert.equal(result.values.platform, undefined);
  assert.equal(result.values.unknown, undefined);
  assert.equal(result.values.cpu, undefined);
  assert.equal(result.canvas.state, '两次一致');
  assert.equal(result.audio.state, '两次不同');
  for (const canvas of [null, [], ['abcd1234'], ['<html>', '12345678'], ['toString', 'error'], [1, 2]]) {
    assert.throws(() => clean({...sample, canvas}));
  }
});

test('only existing host permissions on ordinary loaded HTTP(S) tabs qualify', async () => {
  const api = {permissions: {contains: async ({origins}) => origins[0] === 'https://example.org/*'}};
  assert.deepEqual(await authorized(api, tab), target);
  for (const item of [null, {}, {...tab, discarded: true}, {...tab, url: 'about:blank'},
    {...tab, url: 'http://example.org'}, {...tab, url: 'file:///example'}, {...tab, url: 'chrome://settings'}]) {
    assert.equal(await authorized(api, item), null);
  }
});

test('site detection runs once in the main frame with no path or query and verifies the origin again', async () => {
  let current = tab;
  let calls = 0;
  const api = {
    tabs: {get: async () => current},
    permissions: {contains: async () => true},
    scripting: {executeScript: async options => {
      assert.deepEqual(options, {target: {tabId: 12, frameIds: [0]}, world: 'MAIN', func: MoeProbe, args: [origin]});
      if (++calls === 2) current = {...tab, url: 'https://other.example.org/'};
      return [{frameId: 0, result: sample}];
    }},
  };
  assert.equal((await inspect(api, target)).values.ua, 'Browser');
  await assert.rejects(inspect(api, target));
  await assert.rejects(inspect(api, target));
  current = tab;
  api.permissions.contains = async () => false;
  await assert.rejects(inspect(api, target));
  assert.equal(calls, 2);
});
