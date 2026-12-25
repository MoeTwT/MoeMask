import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/hints.js';
import '../extension/common/isolation.js';
import '../extension/common/profiles.js';

const root = {host: 'example.org', match: 'subdomains', group: 'personal'};
const sub = {host: 'docs.example.org', match: 'subdomains', group: 'reading'};
const exact = {host: 'login.docs.example.org', match: 'exact', group: 'native'};

function plan(rules, granted = rules.map(() => true)) {
  const config = MoeRules.defaults();
  Object.assign(config.groups.personal, {ua: 'chrome', os: 'windows', cpu: '8', language: 'en-US'});
  Object.assign(config.groups.reading, {cpu: '4', language: 'ja-JP'});
  return MoeProfiles.plan(MoeRules.validate({...config, rules}), granted, 'Firefox/161.0');
}

function scriptsFor(scripts, host) {
  function matches(pattern) {
    if (!pattern.startsWith('https://')) return false;
    const name = pattern.split('/')[2];
    if (!name.startsWith('*.')) return name === host;
    return name.slice(2) === host || host.endsWith(name.slice(1));
  }
  return scripts.filter(s => s.matches.some(matches) && !s.excludeMatches?.some(matches));
}

test('nested wildcard apex inherits its parent while nested pages get exactly one profile', () => {
  for (const rules of [[root, sub, exact], [sub, exact, root]]) {
    const {scripts} = plan(rules);
    for (const [host, cpu] of Object.entries({
      'example.org': '', 'fakeexample.org': '', 'example.org.test': '', 'docs.example.org': '8',
      'www.example.org': '8', 'wiki.docs.example.org': '4', 'login.docs.example.org': '',
      'nested.login.docs.example.org': '4',
    })) {
      const result = scriptsFor(scripts, host);
      assert.equal(result.length, cpu ? 1 : 0, host);
      if (cpu) assert.ok(result[0].js.includes('profiles/cpu-' + cpu + '.js'), host);
    }
  }
});

test('exact, native and unauthorized overrides prevent wider profile fallback', () => {
  const apex = {...exact, host: sub.host};
  const {scripts, headers} = plan([root, apex, sub]);
  assert.equal(scriptsFor(scripts, sub.host).length, 0);
  const [page] = scriptsFor(scripts, 'wiki.docs.example.org');
  assert.deepEqual(page.js, ['profiles/language-ja-JP.js', 'profiles/cpu-4.js']);
  const actions = headers.filter(r =>
    r.condition.resourceTypes?.includes('main_frame') && new RegExp(r.condition.regexFilter).test('https://wiki.docs.example.org/')
  ).sort((a, b) => b.priority - a.priority).map(r => r.action);
  assert.deepEqual(actions.map(a => a.type), ['modifyHeaders', 'allow', 'modifyHeaders']);
  assert.deepEqual(actions[0].requestHeaders.map(h => h.header), ['Accept-Language']);
  const denied = plan([root, sub], [true, false]);
  assert.equal(scriptsFor(denied.scripts, 'wiki.docs.example.org').length, 0);
  assert.equal(scriptsFor(denied.scripts, sub.host).length, 1);
});

const strict = Object.fromEntries(Object.entries(MoeRules.protections)
  .filter(([, values]) => values.block).map(([key]) => [key, 'block']));

test('privacy controls are opt in, inherit separately, and reset on exact exceptions', () => {
  const source = MoeRules.defaults();
  source.rules.push(root, {...exact, group: 'personal', workers: '', canvas: '', frames: 'same'});
  const before = MoeRules.validate(source);
  assert.deepEqual(MoeProfiles.plan(before, [true, true], '').scripts, []);
  Object.assign(source.groups.personal, strict);
  const config = MoeRules.validate(source);
  const {scripts, headers} = MoeProfiles.plan(config, [true, true], '');
  const [child] = scriptsFor(scripts, exact.host);
  assert.equal(child.allFrames, true);
  assert.equal(child.matchOriginAsFallback, true);
  assert.ok(child.js.includes('profiles/audio-block.js'));
  assert.ok(!child.js.includes('profiles/workers-block.js'));
  assert.ok(!child.js.includes('profiles/canvas-block.js'));
  const childNetwork = headers.filter(r => r.priority === 1001);
  assert.equal(childNetwork.length, 2);
  for (const {condition, action} of childNetwork) {
    const csp = action.responseHeaders.find(h => h.header === 'Content-Security-Policy');
    if (condition.resourceTypes) assert.equal(csp.value, "frame-src 'self'");
    else assert.equal(csp, undefined);
    assert.ok(action.requestHeaders.some(h => h.header === 'Sec-CH-UA' && h.operation === 'remove'));
  }
  const denied = MoeProfiles.plan(config, [false, false], '');
  assert.deepEqual(denied.headers, []);
  assert.deepEqual(denied.scripts, []);
});

test('native exceptions stop network restrictions on frames, subresources and main documents', () => {
  const {scripts, headers} = plan([{...root, ...strict}, exact]);
  assert.equal(scriptsFor(scripts, exact.host).length, 0);
  const exceptions = headers.filter(r => r.priority === 1000);
  assert.equal(exceptions.length, 3);
  assert.ok(exceptions.every(r => r.action.type === 'allow'));
  assert.equal(new Set(headers.map(r => r.id)).size, headers.length);
  const resources = headers.find(r => r.action.type === 'modifyHeaders' && r.condition.excludedResourceTypes);
  assert.deepEqual(resources.action.requestHeaders.filter(h => h.operation === 'set').map(h => h.header),
    ['Accept-Language', 'User-Agent']);
  assert.ok(resources.action.requestHeaders.some(h => h.header === 'Sec-CH-UA' && h.operation === 'remove'));
  assert.ok(resources.action.responseHeaders.every(h => h.operation === 'remove'));
});

test('CSP-only settings need no extra script, and selecting no profile remains inert', () => {
  const config = MoeRules.defaults();
  config.rules.push({...root, frames: 'block'});
  const {scripts, headers, active} = MoeProfiles.plan(config, [true], '');
  assert.equal(scripts.length, 0);
  assert.equal(active[0], true);
  assert.equal(headers.length, 1);
  for (const {action} of headers) {
    assert.equal(action.requestHeaders, undefined);
    assert.equal(action.responseHeaders[0].value, "frame-src 'none'");
  }
  config.rules[0].frames = '';
  assert.deepEqual(MoeProfiles.plan(config, [true], ''), {scripts: [], headers: [], active: [false]});
});

test('matching frames use the same language for scripts and network requests', () => {
  const config = MoeRules.defaults();
  config.rules.push({...root, frames: 'match'});
  assert.deepEqual(MoeProfiles.plan(config, [true], ''), {scripts: [], headers: [], active: [false]});
  config.rules[0].language = 'ja-JP';
  const {scripts, headers, active} = MoeProfiles.plan(config, [true], '');
  assert.deepEqual(scripts[0].js, ['profiles/language-ja-JP.js']);
  assert.equal(scripts[0].allFrames, true);
  assert.equal(active[0], true);
  assert.deepEqual(headers.map(h => h.condition.resourceTypes), [['main_frame', 'sub_frame'], undefined]);
  assert.ok(headers.every(h => h.action.requestHeaders[0].value === 'ja-JP'));
});

test('changing the browser or OS alone suppresses conflicting UA-CH in requests and scripts', () => {
  const browser = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/159.0.0.0';
  for (const settings of [{os: 'macos'}, {ua: 'firefox'}, {ua: 'chrome', os: 'windows', hints: 'block'}]) {
    const config = MoeRules.defaults();
    Object.assign(config.groups.personal, settings);
    config.rules.push({...root, match: 'exact'});
    const {scripts, headers} = MoeProfiles.plan(config, [true], browser);
    assert.equal(scripts[0].js.filter(s => s === 'profiles/hints-block.js').length, 1);
    assert.equal(headers.length, 2);
    assert.deepEqual(headers[0].condition.resourceTypes, ['main_frame', 'sub_frame']);
    for (const {action} of headers) {
      for (const key of ['Sec-CH-UA-Platform', 'Sec-CH-UA', 'Sec-CH-UA-Full-Version-List']) {
        assert.deepEqual(action.requestHeaders.filter(h => h.header === key), [{header: key, operation: 'remove'}]);
      }
      assert.ok(action.responseHeaders.some(h => h.header === 'Accept-CH' && h.operation === 'remove'));
    }
    Object.assign(config.rules[0], {ua: '', os: '', hints: ''});
    assert.deepEqual(MoeProfiles.plan(config, [true], browser), {scripts: [], headers: [], active: [false]});
  }
});

test('screen and memory preferences limit hints and an explicit top-only scope is respected', () => {
  for (const selected of [{screen: '1920x1080'}, {memory: '4'}]) {
    const config = MoeRules.defaults();
    config.rules.push({...root, ...selected, frames: 'top', os: '', ua: ''});
    const {scripts, headers} = MoeProfiles.plan(config, [true], '');
    assert.equal(scripts[0].allFrames, false);
    assert.ok(scripts[0].js.includes('profiles/hints-block.js'));
    for (const name of ['Device-Memory', 'Sec-CH-Device-Memory', 'Sec-CH-Viewport-Width']) {
      assert.ok(headers.every(({action}) =>
        action.requestHeaders.some(h => h.header === name && h.operation === 'remove')));
    }
  }
});

test('network policies append only to matched documents and leave resource responses alone', () => {
  for (const resources of ['same', 'static']) {
    const config = MoeRules.defaults();
    config.rules.push({...root, resources});
    const {headers, scripts} = MoeProfiles.plan(config, [true], '');
    assert.equal(scripts.length, 0);
    assert.equal(headers.length, 1);
    assert.deepEqual(headers[0].condition.resourceTypes, ['main_frame', 'sub_frame']);
    assert.equal(headers[0].action.responseHeaders[0].operation, 'append');
    assert.deepEqual(MoeProfiles.plan(config, [false], '').headers, []);
  }
});

test('cross-engine imports use one matching browser family for headers and first script without rewriting the profile', () => {
  for (const [ua, browser, key, pattern] of [
    ['firefox', 'Chrome/159.0', 'chrome', /Macintosh.*Chrome\/158\./],
    ['chrome', 'Firefox/162.0', 'firefox', /Macintosh.*Firefox\/161\./],
  ]) {
    const config = MoeRules.defaults();
    Object.assign(config.groups.personal, {ua, os:'macos', timezone:'America/Los_Angeles'});
    config.rules.push({...root, match:'exact'});
    const {headers, scripts} = MoeProfiles.plan(config, [true], browser);
    assert.equal(config.groups.personal.ua, ua);
    assert.equal(scripts.length, 1);
    assert.ok(scripts[0].js.includes('profiles/identity-' + key + '-macos.js'));
    assert.ok(scripts[0].js.includes('profiles/timezone-America_Los_Angeles.js'));
    assert.ok(headers.length);
    for (const {action} of headers) {
      assert.match(action.requestHeaders.find(h => h.header === 'User-Agent').value, pattern);
    }
  }
});
