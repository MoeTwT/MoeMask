import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../extension/common/psl.js';
import '../extension/common/rules.js';

const {defaults, normalizeHost, validate, resolve, patterns} = globalThis.MoeRules;
const exact = (host, group = 'personal') => ({host, group, match: 'exact'});
const children = (host, group = 'reading') => ({host, group, match: 'subdomains'});
const config = (...rules) => validate({...defaults(), rules});
const native = {group: 'native', rule: null, font: '', language: ''};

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
