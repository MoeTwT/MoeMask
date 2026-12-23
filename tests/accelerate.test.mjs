import assert from 'node:assert/strict';
import test from 'node:test';
import '../extension/chrome/accelerate.js';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/compiled.js';
import '../extension/common/lists.js';
import '../extension/common/hints.js';
import '../extension/common/isolation.js';
import '../extension/common/profiles.js';

const labels = Array.from({length: 10}, (_, i) => 'host' + i);
const dictionary = {id: 'a-com', hosts: labels.map(l => l + '.com')};
const tree = name => '*://*.' + name + '.com/*';
const sibling = (start, names, extra = {}) => ({
  id: 'moe-list-4-domain-0-0-' + start, matches: names.map(tree),
  js: ['profiles/cpu-4.js', 'profiles/language-ja-JP.js'],
  world: 'MAIN', runAt: 'document_start', persistAcrossSessions: true,
  allFrames: true, matchOriginAsFallback: true, ...extra,
});

test('combine sibling positives at 90% coverage, carry their exclusions and retain private residuals', () => {
  const first = sibling(0, labels.slice(0, 4), {excludeMatches: ['https://host0.com/*']});
  const second = sibling(4000, [...labels.slice(4, 9), 'private'], {
    excludeMatches: [tree('login.host5'), 'https://host0.com/*'],
  });
  const exact = sibling(0, ['host0'], {id: 'moe-list-4-exact-0-0-0'});
  const input = [first, exact, second];
  const before = structuredClone([input, dictionary]);
  const [fast, untouched, rest] = MoeAccelerate(input, [dictionary]);
  assert.deepEqual([input, dictionary], before);
  assert.deepEqual(fast, {
    ...first, id: 'moe-fast-4-domain-0-0-a-com', matches: ['*://*.com/*'],
    excludeMatches: ['https://host0.com/*', tree('login.host5'), tree('host9')],
    js: ['fast/a-com.js', 'fast/a/profiles/cpu-4.js', 'fast/a/profiles/language-ja-JP.js', 'fast/a/end.js'],
  });
  assert.deepEqual(untouched, exact);
  assert.deepEqual(rest, {...second, matches: [tree('private')]});
});

test('never pool across owner, depth, inherited mask, script settings, or unrelated registrations', () => {
  const a = sibling(0, labels.slice(0, 5));
  const b = sibling(4000, labels.slice(5));
  for (const override of [
    {id: 'moe-list-7-domain-0-0-4000'}, {id: 'moe-list-4-domain-1-0-4000'},
    {id: 'moe-list-4-domain-0-1-4000'}, {id: 'moe-0'}, {id: 'moe-default'},
    {allFrames: false}, {js: ['profiles/cpu-8.js']},
  ]) {
    const input = [a, {...b, ...override}];
    assert.deepEqual(MoeAccelerate(input, [dictionary]), input);
  }
  // Ancestors, exact domains, descendants and duplicates are not extra positives.
  const input = [sibling(0, [...labels.slice(0, 8), 'host0', 'cdn.host8'])];
  input[0].matches.push('*://*.com/*', '*://host9.com/*');
  assert.deepEqual(MoeAccelerate(input, [dictionary]), input);
});

test('overlapping dictionaries cannot apply twice and sparse leftovers stay explicit', () => {
  const extra = labels.slice(1).map(l => 'alt-' + l);
  const more = {id: 'b-com', hosts: ['host9', ...extra].map(l => l + '.com')};
  const input = [sibling(0, [...labels, ...extra])];
  const pair = MoeAccelerate(input, [dictionary, more]);
  assert.equal(pair.length, 2);
  assert.equal(new Set(pair.map(script => script.id)).size, 2);
  assert.equal(pair[0].excludeMatches, undefined);
  assert.deepEqual(pair[1].excludeMatches, [tree('host9')]);
  const sparse = {...more, hosts: ['host8.com', 'host9.com', ...more.hosts.slice(2)]};
  const result = MoeAccelerate(input, [dictionary, sparse]);
  assert.deepEqual(result[1].matches, extra.map(tree));
});

test('invalid and tiny dictionaries do not widen registrations or supply executable paths', () => {
  const input = [sibling(0, labels)];
  for (const override of [
    {id: '../override'}, {id: 'end'}, {hosts: [...dictionary.hosts, '*.com']}, {hosts: dictionary.hosts.slice(0, 2)},
    {hosts: [...dictionary.hosts, 'host1.com']}, {hosts: [...dictionary.hosts, 'com']},
  ]) assert.deepEqual(MoeAccelerate(input, [{...dictionary, ...override}]), input);
});

test('a real plan keeps manual exceptions, nested owner changes, defaults and uncatalogued trees distinct', () => {
  const config = MoeRules.defaults();
  Object.assign(config.groups.reading, {cpu: '8'});
  Object.assign(config.groups.personal, {cpu: '4'});
  config.rules.push({match: 'exact', host: 'login.host0.com', group: 'native'},
    {match: 'domain', host: 'host1.com', group: 'native'});
  const items = [
    {group: 'personal', text: [...labels, 'private'].map(l => '+.' + l + '.com').join('\n')},
    {group: 'reading', text: '+.sub.host2.com\nx.host3.com'},
  ];
  const lists = {items, ...MoeLists.index(config.rules, items)};
  const {scripts} = MoeProfiles.plan(config, [true, true, true, true], 'Chrome/159',
    new Map(), lists, MoeRules.fallback('reading'));
  const compiled = MoeAccelerate(scripts, [dictionary]);
  assert.ok(compiled.some(s => s.id.startsWith('moe-fast-')));
  // Model the packaged guard independently of Chrome's positive / negative URL filters.
  function profiles(plan, host) {
    function match(pattern) {
      const [scheme, , target] = pattern.split('/');
      if (scheme === 'http:') return false;
      if (target === '*') return true;
      return target.startsWith('*.') ? host === target.slice(2) || host.endsWith(target.slice(1)) : host === target;
    }
    return plan.filter(s => s.matches.some(match) && !s.excludeMatches?.some(match) &&
      (!s.id.startsWith('moe-fast-') || labels.some(l => match(tree(l)))))
      .map(s => s.js.find(path => path.includes('cpu-')).split('/').pop());
  }
  for (const host of ['com', 'other.com', 'host0.com', 'cdn.host0.com', 'login.host0.com',
    'host1.com', 'x.host1.com', 'sub.host2.com', 'x.host3.com', 'private.com', 'host4.com.example']) {
    assert.deepEqual(profiles(compiled, host), profiles(scripts, host), host);
  }
});

test('a mixed dictionary emits only hit TLDs and preserves nested tree boundaries', () => {
  const hosts = [...labels.slice(0, 5).map(l => l + '.example.net'),
    ...labels.slice(5, 9).map(l => 'api.' + l + '.org'), 'missing.cc'];
  const matches = hosts.slice(0, 9).map(host => '*://*.' + host + '/*');
  const input = [sibling(0, [], {matches})];
  const [fast] = MoeAccelerate(input, [{id: 'b-other', hosts}]);
  assert.deepEqual(fast.matches, ['*://*.net/*', '*://*.org/*']);
  assert.deepEqual(fast.excludeMatches, ['*://*.missing.cc/*']);
  assert.deepEqual(fast.js, ['fast/b-other.js', 'fast/b/profiles/cpu-4.js',
    'fast/b/profiles/language-ja-JP.js', 'fast/b/end.js']);
});

test('only complete default exclusions turn into inverse guards, retaining unrelated exceptions', () => {
  const second = {id: 'b-other', hosts: labels.map(name => name + '.example.org')};
  const dictionaries = [dictionary, second];
  const excluded = [...dictionary.hosts, ...second.hosts].map(name => '*://*.' + name + '/*');
  const root = sibling(0, [], {id: 'moe-default', matches: ['http://*/*', 'https://*/*'],
    excludeMatches: excluded});
  const [fast] = MoeAccelerate([root], dictionaries);
  assert.equal(fast.excludeMatches, undefined);
  assert.deepEqual(fast.js, ['fast/start.js', 'fast/not-a-com.js', 'fast/not-b-other.js',
    'fast/default/profiles/cpu-4.js', 'fast/default/profiles/language-ja-JP.js', 'fast/default/end.js']);
  assert.deepEqual(fast.matches, root.matches);
  assert.equal(root.excludeMatches.length, 20);
  const extra = ['*://manual.test/*', 'http://*.host9.example.org/*', 'https://*.host9.example.org/*'];
  const partial = {...root, excludeMatches: [...excluded.slice(0, -1), ...extra]};
  const [next] = MoeAccelerate([partial], dictionaries);
  assert.ok(!next.js.includes('fast/not-b-other.js'));
  assert.deepEqual(next.excludeMatches, [...excluded.slice(10, -1), ...extra]);
  const denied = {...root, excludeMatches: excluded.slice(0, 9)};
  assert.deepEqual(MoeAccelerate([denied], dictionaries), [denied]);
});

test('multi-TLD matches are left alone when the number of positive patterns would barely change', () => {
  const hosts = labels.map(l => 'domain.' + l);
  const input = [sibling(0, [], {matches: hosts.map(h => '*://*.' + h + '/*')})];
  assert.deepEqual(MoeAccelerate(input, [{id: 'a-other', hosts}]), input);
});
