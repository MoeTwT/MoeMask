import assert from 'node:assert/strict';
import {test} from 'node:test';
import vm from 'node:vm';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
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

test('site detection runs once in the main frame with no path or query and verifies the origin again', async t => {
  globalThis.location = {origin:'moz-extension://test'};
  t.after(() => {delete globalThis.location;});
  let current = tab;
  let calls = 0;
  const api = {
    tabs: {get: async () => current},
    permissions: {contains: async () => true},
    scripting: {executeScript: async options => {
      assert.deepEqual(options, {target: {tabId: 12, frameIds: [0]}, world: 'MAIN', func: MoeProbe, args: [origin, MoeCheck.families]});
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

test('site plan requests only read-only status, resolves list and manual overrides, and handles changed hosts', async () => {
  const config = MoeRules.defaults();
  Object.assign(config.groups.reading, {os: 'macos', language: 'zh-TW', touch: '0', canvas: 'site'});
  const status = {host: 'example.org', list: {host: 'example.org', group: 'reading'}, fingerprintReady: true};
  const api = {
    storage: {local: {get: async key => {
      assert.equal(key, 'config');
      return {config};
    }}},
    runtime: {sendMessage: async message => {
      assert.deepEqual(message, {type: 'status', tabId: 12, inspectOnly: true});
      return status;
    }},
  };
  const read = () => MoeCheck.settings(api, target, 'Chrome/150');
  const plan = await read();
  assert.equal(plan.expected.platform, 'MacIntel');
  assert.equal(plan.expected.touch, '0');
  assert.equal(plan.profile.canvas, 'site');
  assert.match(plan.summary[0][1], /规则集/);
  assert.match(plan.summary[1][1], /已注册/);
  assert.match(plan.summary[2][1], /限制设备提示/);
  config.rules.push({host: 'example.org', match: 'exact', group: 'personal', cpu: '2'});
  status.fingerprintReady = false;
  const manual = await read();
  assert.equal(manual.expected.cpu, '2');
  assert.equal(manual.expected.platform, undefined);
  assert.equal(manual.summary[1][1], '未就绪');
  status.host = 'other.example.org';
  await assert.rejects(read);
});

test('top-level comparison never counts a missing, denied or native field as a confirmed match', () => {
  for (const item of [undefined, '', '接口不可用', '读取失败', '访问被拒']) {
    assert.equal(MoeCheck.compare(item, '0'), '未验证');
  }
  assert.equal(MoeCheck.compare('0', ''), '');
  assert.equal(MoeCheck.compare('0', '0'), '读数相符');
  assert.equal(MoeCheck.compare('Win32', 'MacIntel'), '读数不符');
});

test('getter failures are distinguished from unavailable APIs without exposing exception text', async () => {
  const probe = vm.runInNewContext('(' + MoeProbe.toString() + ')', {
    location: {origin}, navigator: {
      get platform() { throw {name: 'SecurityError', message: 'Private'}; },
      get userAgentData() { throw {name: 'NotAllowedError'}; },
      get hardwareConcurrency() { throw Error('Private'); },
    },
  });
  const report = clean(await probe(origin));
  assert.equal(report.values.memory, '接口不可用');
  assert.equal(report.values.platform, '访问被拒');
  assert.equal(report.values.uaData, '访问被拒');
  assert.equal(report.values.cpu, '读取失败');
  assert.ok(!JSON.stringify(report).includes('Private'));
});

test('consistency review distinguishes contradictory readings, native matches, and absent evidence', () => {
  const native = 'Mozilla/5.0 Chrome/160.0.0.0';
  const values = {
    ua: native, language: 'en-US · fr', locale: 'en-US-u-ca-gregory',
    cssScreen: '相符', cssDpr: '相符',
  };
  const check = input => MoeCheck.consistency(input, 'Blink', native);
  const warnings = input => check(input).filter(row => row.review).map(row => row.label);
  assert.deepEqual(warnings(values), []);
  assert.ok(check(values).every(row => row.message !== '未验证'));
  assert.ok(check({}).every(row => row.message === '未验证' && !row.review));
  assert.deepEqual(warnings({...values, ua: 'Firefox/161', uaData: '可读取'}),
    ['UA 与浏览器内核', 'UA 与设备提示']);
  assert.deepEqual(warnings({...values, ua: 'Chrome/158', locale: 'en-GB', cssScreen: '不符'}),
    ['UA 主版本', '语言与 Intl', 'CSS 屏幕尺寸']);
  assert.deepEqual(warnings({...values, language: 'zh-Hant-TW', locale: 'zh-TW'}), []);
  assert.deepEqual(warnings({...values, locale: 'not a locale', cssDpr: '访问被拒'}), []);
  const firefox = MoeCheck.consistency({...values, ua: 'Firefox/159'}, 'Gecko', 'Firefox/159');
  assert.ok(firefox.every(row => !row.review && row.message !== '未验证'));
});

test('CSS queries test only reported dimensions and Worker checks never create or register anything', async () => {
  const queries = [];
  let calls = 0;
  function worker() { ++calls; }
  const probe = vm.runInNewContext('(' + MoeProbe.toString() + ')', {
    location: {origin}, screen: {width: 1920, height: 1080}, devicePixelRatio: 1.5,
    Worker: worker, SharedWorker: worker,
    navigator: {serviceWorker: {controller: {scriptURL: 'private'}, register: worker}},
    matchMedia(query) {
      queries.push(query);
      return {matches: query.includes('resolution')};
    },
  });
  const report = clean(await probe(origin));
  assert.deepEqual(queries, ['(device-width: 1920px) and (device-height: 1080px)', '(resolution: 1.5dppx)']);
  assert.equal(report.values.cssScreen, '不符');
  assert.equal(report.values.cssDpr, '相符');
  assert.equal(report.values.worker, '可见');
  assert.equal(report.values.sharedWorker, '可见');
  assert.equal(report.values.controller, '已有服务控制页面');
  assert.ok(!JSON.stringify(report).includes('private'));
  assert.equal(calls, 0);
});

test('iframe diagnostics compare existing same-origin fields without exposing frame URLs or reading foreign documents', async () => {
  const screen = {width: 1920, height: 1080}, navigator = {userAgent:'local', platform:'X'};
  const frames = [
    {location:{origin, protocol:'https:'}, navigator:{...navigator, platform:'other'}, screen},
    {get location() { throw Error('cross-origin'); }},
    {location:{origin:'https://other.test', protocol:'https:'}, get navigator() { throw Error(); }},
  ];
  const probe = vm.runInNewContext('(' + MoeProbe.toString() + ')', {location:{origin}, navigator, screen, window:{frames}});
  const report = clean(await probe(origin));
  assert.equal(report.values.frameCheck, '1 个同源框架 · 差异项 平台');
  assert.ok(MoeCheck.consistency(report.values, 'Blink', '').some(item => item.review && item.label.includes('嵌入页面')));
});

test('site inspection reports the active default mode and distinguishes paused, list and manual cases', async () => {
  const config = MoeRules.defaults();
  config.groups.personal.ua = 'chrome';
  const status = {host: 'example.org', fallback: 'strict', fingerprintReady: true};
  const api = {
    storage: {local: {get: async () => ({config})}},
    runtime: {sendMessage: async () => status},
  };
  const read = () => MoeCheck.settings(api, target, 'Firefox/160');
  const strict = await read();
  assert.match(strict.summary[0][1], /默认保护.*严格/);
  assert.equal(strict.profile.workers, 'block');
  assert.equal(strict.expected.ua, undefined);
  status.fallback = 'reading';
  assert.match((await read()).summary[0][1], /默认保护.*阅读/);
  status.list = {host: status.host, group: 'personal'};
  assert.match((await read()).summary[0][1], /规则集/);
  delete status.list;
  Object.assign(status, {fallback: null, fallbackPending: true, fingerprintReady: false});
  assert.match((await read()).summary[1][1], /缺少全站权限/);
  config.rules.push({host: status.host, match: 'exact', group: 'native'});
  assert.equal((await read()).summary[0][1], '原生');
  assert.doesNotMatch((await read()).summary[1][1], /缺少全站权限/);
});

test('font comparison reads a fixed sample only, avoids web fonts, and never asks for a font list', async () => {
  const attempted = [], measured = [];
  const probe = vm.runInNewContext('(' + MoeProbe.toString() + ')', {
    location: {origin}, setTimeout, clearTimeout,
    queryLocalFonts() { attempted.push('unexpected enumeration'); },
    FontFace: class {
      constructor(name, source) { attempted.push(source); this.source = source; }
      async load() {
        if (this.source.includes('Missing')) throw {name:'NetworkError'};
        if (this.source.includes('Denied')) throw {name:'SecurityError'};
      }
    },
    document: {fonts: [{family:'"Denied"'}], createElement: () => ({
      getContext: () => ({measureText() {
        measured.push(this.font);
        return {width: this.font.includes('Present') ? 101 : 100};
      }}),
    })},
  });
  const fonts = await probe(origin, ['Present', 'Missing', 'Denied'], true);
  assert.deepEqual(structuredClone(fonts), [[true,true],[false,false],['denied',null]]);
  assert.deepEqual(attempted, ['local("Present")','local("Missing")','local("Denied")']);
  assert.equal(measured.some(f => f.includes('Denied')), false);
});

test('website font results accept only known rows and validated signals, never site-supplied names', () => {
  const fonts = MoeCheck.families.map(() => [false, true]);
  fonts[1] = ['<script>', {name:'private'}];
  fonts[2] = [true,false,1];
  const rows = clean({...sample, fonts}).fonts;
  assert.deepEqual(rows.slice(0,3), [[false,true],[null,null],[null,null]]);
  assert.deepEqual(MoeCheck.cleanFonts([...fonts, [true,true]]), MoeCheck.families.map(() => [null,null]));
});
