import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../extension/common/psl.js';
import '../extension/common/rules.js';

const {defaults, normalizeHost, validate, resolve, patterns, fingerprints, identity} = globalThis.MoeRules;
const exact = (host, group = 'personal') => ({host, group, match: 'exact'});
const children = (host, group = 'reading') => ({host, group, match: 'subdomains'});
const config = (...rules) => validate({...defaults(), rules});
const empty = {ua: '', os: '', screen: '', timezone: '', cpu: '', memory: '', touch: '',
  hints: '', workers: '', frames: '', resources: '', localFonts: '', canvas: '', webgl: '', audio: ''};
const native = {group: 'native', rule: null, font: '', language: '', ...empty};

test('defaults are independent and validation does not mutate its input', () => {
  const raw = defaults();
  raw.groups.personal.name = ' 自选 ';
  raw.rules.push(exact(' 例子。测试. '));
  const clean = validate(raw);
  assert.equal(clean.groups.personal.name, '自选');
  assert.equal(defaults().groups.personal.name, '日常');
  assert.equal(raw.rules[0].host, ' 例子。测试. ');
  assert.equal(clean.rules[0].host, 'xn--fsqu00a.xn--0zwm56d');
  assert.equal(resolve(clean, '例子.测试').group, 'personal');
  assert.deepEqual(validate(clean), clean);
});

test('only unambiguous hosts can generate permission patterns', () => {
  for (const value of ['', null, 42, '*', '*.example.org', 'https://example.org',
    'example.org:90', 'alice@host', 'a/b', 'a\\b', 'a?b', 'abc#d', 'exa\nmple.org',
    'host..', 'a..b', '-a.example', 'a-.example', 'a'.repeat(64) + '.example',
    'a%2eb.example', '[::1]', '127.1', '0177.0.0.1', '0x7f000001']) {
    assert.throws(() => normalizeHost(value), String(value));
    assert.throws(() => patterns(exact(value)), String(value));
  }
  assert.equal(normalizeHost(' EXAMPLE.ORG. '), 'example.org');
  assert.deepEqual(patterns(exact('127.0.0.1')), ['http://127.0.0.1/*', 'https://127.0.0.1/*']);
  assert.deepEqual(patterns(children('Example.org.')), ['http://*.example.org/*', 'https://*.example.org/*']);
});

test('no wildcard permissions on IPs, public suffixes, private tenants or wildcard namespaces', () => {
  for (const host of ['127.0.0.1', 'com', 'co.uk', '公司.cn', 'github.io', 'pages.dev',
    'blogspot.com', 'kawasaki.jp', 'user.kawasaki.jp', 'test.ck']) {
    assert.throws(() => config(children(host)), host);
    assert.throws(() => patterns(children(host)), host);
  }
  for (const host of ['user.github.io', 'example.co.uk', 'city.kawasaki.jp', 'www.ck']) {
    assert.equal(config(children(host)).rules[0].host, host);
  }
});

test('only true children match, with exact and longest suffix taking priority in any order', () => {
  const rules = [children('example.org'), children('a.example.org', 'personal'),
    exact('b.a.example.org', 'native')];
  for (const set of [config(...rules), config(...rules.reverse())]) {
    for (const host of ['example.org', 'fakeexample.org', 'example.org.test', '[::1]']) {
      assert.deepEqual(resolve(set, host), native);
    }
    assert.equal(resolve(set, 'a.example.org').group, 'reading');
    assert.equal(resolve(set, 'c.a.example.org').group, 'personal');
    assert.deepEqual(resolve(set, 'B.A.EXAMPLE.ORG.'), {...native, rule: exact('b.a.example.org', 'native')});
  }
});

test('absent fields inherit independently and empty strings explicitly restore native values', () => {
  const raw = defaults();
  raw.groups.personal.language = 'zh-CN';
  raw.rules = [exact('a.org'), {...exact('b.org'), font: ''},
    {...exact('c.org'), language: '', font: 'monospace'},
    {...exact('d.org', 'native'), language: 'ja-JP', font: 'serif'}];
  const set = validate(raw);
  const prefs = host => {
    const {font, language} = resolve(set, host);
    return [font, language];
  };
  assert.deepEqual(prefs('a.org'), ['system-ui', 'zh-CN']);
  assert.deepEqual(prefs('b.org'), ['', 'zh-CN']);
  assert.deepEqual(prefs('c.org'), ['monospace', '']);
  assert.deepEqual(prefs('d.org'), ['', '']);
});

test('invalid and duplicate rules fail validation without silently changing scope', () => {
  assert.throws(() => config(exact('TEST.org.'), exact('test.org', 'reading')));
  assert.doesNotThrow(() => config(exact('test.org'), children('test.org')));
  for (const invalid of [null, [], {version: 2}, {surprise: true}, {groups: {}}, {rules: {}},
    {rules: Array(1001).fill(exact('test.org'))}, {rules: [null]}]) {
    assert.throws(() => validate(Array.isArray(invalid) || !invalid ? invalid : {...defaults(), ...invalid}));
  }
  for (const field of [{group: 'unknown'}, {match: '*'}, {font: 'constructor'}, {language: 'xx'},
    {font: 'serif; color:red'}, {language: 'en-US\r\nOther: value'}, {language: null},
    {font: ['serif']}, {other: 'ignored'}]) {
    assert.throws(() => config({...exact('test.org'), ...field}));
  }
  const raw = defaults();
  raw.groups.personal.name = '   ';
  assert.throws(() => validate(raw));
});

test('the documented import file works with the shipped engine', async () => {
  const {readFile} = await import('node:fs/promises');
  const example = JSON.parse(await readFile(new URL('../docs/example-v1.json', import.meta.url)));
  const policy = validate(example);
  assert.equal(resolve(policy, 'example.org').group, 'personal');
  assert.equal(resolve(policy, 'blog.example.org').group, 'reading');
  assert.equal(resolve(policy, 'books.example.org').language, 'en-US');
  assert.equal(resolve(policy, 'login.example.org').group, 'native');
});

test('version 1 stays compatible and each field supports inheritance or an explicit reset', () => {
  const raw = defaults();
  raw.rules = [exact('old.example')];
  assert.deepEqual(validate(raw), raw);
  const old = resolve(validate(raw), 'old.example');
  for (const key of Object.keys(empty)) assert.equal(old[key], '');

  const values = {
    ua: 'firefox', os: 'macos', screen: '1920x1080', timezone: 'Asia/Taipei',
    cpu: '4', memory: '8', touch: '0',
  };
  Object.assign(raw.groups.personal, values);
  raw.rules.push({...exact('custom.example'), cpu: '8', os: '', timezone: 'UTC'},
    {...exact('reset.example'), ...empty}, {...exact('native.example', 'native'), ...values});
  const policy = validate(raw);
  const custom = resolve(policy, 'custom.example');
  for (const [key, value] of Object.entries(values)) {
    assert.equal(resolve(policy, 'old.example')[key], value);
    assert.equal(resolve(policy, 'reset.example')[key], '');
    assert.equal(custom[key], raw.rules[1][key] ?? value);
  }
  assert.deepEqual(resolve(policy, 'native.example'), {...native, rule: exact('native.example', 'native')});
  assert.deepEqual(resolve(policy, 'other.example'), native);
});

test('only documented string presets pass group and rule validation', () => {
  assert.deepEqual(Object.keys(fingerprints), Object.keys(empty));
  for (const [key, choices] of Object.entries(fingerprints)) {
    assert.ok(choices['']);
    for (const option of Object.keys(choices)) {
      const policy = config({...exact('a.example'), [key]: option});
      assert.equal(resolve(policy, 'a.example')[key], option);
      if (key === 'timezone' && option) new Intl.DateTimeFormat('en', {timeZone: option});
    }
    for (const invalid of [0, 4, null, false, ['chrome'], 'constructor', 'arbitrary']) {
      const raw = defaults();
      raw.groups.personal[key] = invalid;
      assert.throws(() => validate(raw));
      assert.throws(() => config({...exact('a.example'), [key]: invalid}));
    }
  }
});

test('desktop presets agree across UA, platform, OS and partial choices', () => {
  const expected = {
    windows: ['Win32', 'Windows', 'Windows NT 10.0; Win64; x64'],
    macos: ['MacIntel', 'macOS', 'Intel Mac OS X 10.15'],
    linux: ['Linux x86_64', 'Linux', 'Linux x86_64'],
  };
  for (const [os, [platform, system, oscpu]] of Object.entries(expected)) {
    for (const ua of ['chrome', 'firefox']) {
      const preset = identity(ua, os);
      assert.equal(preset.key, ua + '-' + os);
      assert.deepEqual([preset.platform, preset.system, preset.oscpu], [platform, system, oscpu]);
      assert.ok(preset.ua.includes(os === 'macos' && ua === 'chrome' ? 'Mac OS X 10_15_7' : oscpu));
      assert.match(preset.ua, ua === 'chrome' ? /Chrome\/158\.0\.0\.0 Safari\/537\.36$/
        : /rv:161\.0\) Gecko\/20100101 Firefox\/161\.0$/);
      const other = ua === 'chrome' ? 'firefox' : 'chrome';
      assert.deepEqual(identity(other, '', preset.ua), preset);
      assert.deepEqual(identity(other, os, identity(ua, 'linux').ua), preset);
      assert.deepEqual(identity('', os, identity(ua, os === 'linux' ? 'macos' : 'linux').ua), preset);
      assert.equal(identity('', '', preset.ua), null);
    }
  }
  assert.equal(identity('firefox', '', 'Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile'), null);
  assert.equal(identity('', 'linux', 'Unknown'), null);
  assert.equal(identity('unknown', 'macos'), null);
});

test('indexed manual lookup respects boundaries and keeps original rule references', () => {
  const policy = config(
    {host: 'example.org', match: 'domain', group: 'personal'},
    children('sub.example.org'), exact('child.sub.example.org', 'native'),
    exact('例子.测试', 'reading'),
  );
  const lookup = MoeRules.resolver(policy);
  const otherwise = MoeRules.fallback('strict');
  const inputs = [
    ['example.org', 0], ['sub.example.org', 0], ['a.sub.example.org', 1],
    ['CHILD.SUB.EXAMPLE.ORG.', 2], ['grand.child.sub.example.org', 1],
    ['例子。测试', 3],
  ];
  for (const [host, index] of inputs) {
    assert.equal(lookup(host, otherwise).rule, policy.rules[index]);
    assert.deepEqual(lookup(host), resolve(policy, host));
  }
  assert.equal(lookup('lookalikeexample.org', otherwise).rule, otherwise);
  assert.equal(lookup('unmatched.test', otherwise).rule, otherwise);
  assert.deepEqual(lookup('http://wrong.test', otherwise), native);
  assert.deepEqual(lookup('[::1]', otherwise), native);
});

test('template defaults never inherit personal identity or allow imported default rules', () => {
  const policy = config(exact('except.test', 'native'));
  Object.assign(policy.groups.personal, {ua: 'firefox', os: 'linux', cpu: '4', memory: '4',
    screen: '1920x1080', timezone: 'Asia/Tokyo', touch: '5', language: 'zh-CN', workers: 'block'});
  for (const mode of ['native', undefined, 'constructor', '', 'unknown', ['site']]) {
    assert.equal(MoeRules.fallback(mode), null);
  }
  const lookup = MoeRules.resolver(policy);
  for (const mode of ['site', 'strict']) {
    const synthetic = MoeRules.fallback(mode);
    assert.equal(synthetic.match, 'default');
    const expected = {...native, rule: synthetic, group: 'personal', canvas: 'site', webgl: 'site', audio: 'site'};
    if (mode === 'strict') Object.assign(expected, {localFonts: 'block', frames: 'block', workers: 'block', hints: 'block', resources: 'same'});
    assert.deepEqual(lookup('example.org', synthetic), expected);
    assert.equal(lookup('except.test', synthetic).group, 'native');
    assert.throws(() => config(synthetic));
    assert.throws(() => patterns(synthetic));
  }
  assert.equal(lookup('example.org', MoeRules.fallback('personal')).ua, 'firefox');
  assert.equal(lookup('example.org', MoeRules.fallback('reading')).font, 'serif');
});

test('custom group IDs survive config round trips and cannot collide with templates or object keys', () => {
  const config = defaults();
  const id = 'g_' + 'f'.repeat(32);
  config.groups[id] = {...config.groups.personal, name:'工作', canvas:'group', cpu:'4'};
  config.rules = [exact('custom.test', id)];
  const clean = validate(JSON.parse(JSON.stringify(config)));
  assert.deepEqual(clean, config);
  assert.equal(resolve(clean, 'custom.test').cpu, '4');
  assert.equal(MoeRules.canRotate(id, clean.groups), true);
  assert.equal(MoeRules.fallbackLabel(id, clean.groups), '跟随分组 · 工作');
  assert.equal(MoeRules.fallback(id, defaults().groups), null);
  assert.deepEqual(MoeRules.groupUsage(id, {config, fallback:id, domainLists:[{group:id}], exitZone:{group:id}}),
    ['站点规则', '域名规则集', '默认保护', '出口时区']);
  assert.throws(() => validate({...config, groups:defaults().groups}));
  for (const bad of ['__proto__', 'constructor', 'site', 'native', 'strict', 'rule', id + '-extra']) {
    assert.throws(() => validate({...config, groups:{...config.groups, [bad]:config.groups[id]}}));
  }
  for (let i = 0; i < MoeRules.maxGroups - 3; i++) {
    config.groups['g_' + i.toString(16).padStart(32,'0')] = {...config.groups.personal, name:'Example ' + i};
  }
  assert.doesNotThrow(() => validate(config));
  config.groups['g_' + 'a'.repeat(32)] = config.groups.personal;
  assert.throws(() => validate(config), /32/);
});

test('extension scheme identifies the installed engine even if the browser UA is overridden', t => {
  t.after(() => { delete globalThis.location; });
  for (const [protocol, ua, actual] of [
    ['chrome-extension:', 'firefox', 'chrome'],
    ['moz-extension:', 'chrome', 'firefox'],
  ]) {
    globalThis.location = {protocol};
    const uaString = ua === 'firefox' ? 'Firefox/161.0' : 'Chrome/158.0';
    assert.equal(identity(ua, 'windows', uaString).key, actual + '-windows');
    assert.equal(identity('', 'macos', uaString).key, actual + '-macos');
    assert.equal(identity('', '', uaString), null);
  }
});
