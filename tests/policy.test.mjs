import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function fixture(name) {
  return JSON.parse(readFileSync(new URL('../docs/' + name, import.meta.url), 'utf8'));
}

const policy = fixture('policy.example.json');
const cases = fixture('policy.cases.json');

// Reference for the example data, not an importer for untrusted rules.
function decide(url) {
  const host = new URL(url).hostname.replace(/\.$/, '');
  let winner;
  for (const rules of [policy.localRules, policy.bundledRules]) {
    const exact = rules.find(r => r.match === 'exact' && host === r.host);
    const children = rules.filter(r => r.match === 'subdomains' && host.endsWith('.' + r.host));
    winner = exact ?? children.sort((a, b) => b.host.length - a.host.length)[0];
    if (winner) break;
  }
  const group = winner?.group ?? 'unknown';
  const allowed = policy.isolatedMode[group]?.allowedTopLevelHosts.includes(host);
  return {
    group,
    template: winner?.template ?? policy.groups[group].template,
    rule: winner?.id ?? null,
    allowIn: allowed ? group : null,
  };
}

test('example references and rule keys are unambiguous', () => {
  assert.ok(cases.length > 0);
  const ids = new Set();
  for (const { template } of Object.values(policy.groups)) {
    assert.ok(Object.hasOwn(policy.templates, template));
  }
  for (const rules of [policy.localRules, policy.bundledRules]) {
    const keys = new Set();
    for (const r of rules) {
      assert.ok(!ids.has(r.id));
      ids.add(r.id);
      assert.ok(['subdomains', 'exact'].includes(r.match));
      assert.equal(new URL('https://' + r.host).hostname, r.host);
      const key = r.match + ':' + r.host;
      assert.ok(!keys.has(key));
      keys.add(key);
      assert.ok(Object.hasOwn(policy.groups, r.group));
      if (r.template) assert.ok(Object.hasOwn(policy.templates, r.template));
    }
  }
  for (const [group, config] of Object.entries(policy.isolatedMode)) {
    for (const host of config.allowedTopLevelHosts) {
      assert.equal(decide('https://' + host).allowIn, group);
    }
  }
});

for (const {url, ...expected} of cases) {
  test(url, () => assert.deepEqual(decide(url), expected));
}
