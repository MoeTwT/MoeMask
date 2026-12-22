import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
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
  assert.deepEqual(page.js, ['profiles/cpu-4.js']);
  const actions = headers.filter(r =>
    new RegExp(r.condition.regexFilter).test('https://wiki.docs.example.org/')
  ).sort((a, b) => b.priority - a.priority).map(r => r.action);
  assert.deepEqual(actions.map(a => a.type), ['modifyHeaders', 'allow', 'modifyHeaders']);
  assert.deepEqual(actions[0].requestHeaders.map(h => h.header), ['Accept-Language']);
  const denied = plan([root, sub], [true, false]);
  assert.equal(scriptsFor(denied.scripts, 'wiki.docs.example.org').length, 0);
  assert.equal(scriptsFor(denied.scripts, sub.host).length, 1);
});
