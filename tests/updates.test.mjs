import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../extension/common/updates.js';

const {newer, validate} = MoeUpdates;
const digest = 'a'.repeat(64);
const base = 'https://github.com/MoeTwT/MoeMask/releases/download/v0.2.10/MoeMask-';

test('compare signed stable releases numerically and ignore equal or older versions', () => {
  assert.ok(newer('0.2.10', '0.2.9'));
  assert.ok(newer('1.0.0', '0.99.99'));
  assert.ok(!newer('0.2.10', '0.2.10'));
  assert.ok(!newer('0.2.9', '0.2.11'));
  for (const value of ['0.2.11-beta', 'v1.0.0', '1.2.3.4', '0.2.03', '65536.0.0', null]) {
    assert.throws(() => newer(value, '0.2.10'));
  }
});

test('only accept signed package links for the expected project, version and browser', () => {
  for (const firefox of [true, false]) {
    const link = base + (firefox ? 'firefox-0.2.10.xpi' : 'chrome-0.2.10.crx');
    const record = {version: '0.2.10', link, digest};
    assert.equal(validate(record, firefox).link, link);
    assert.throws(() => validate(record, !firefox));
    for (const replacement of [{digest: ''}, {version: '1.2.3'}, {link: link + '?redirect=x'},
      {link: link.replace('github.com', 'github.com.example')}, {link: 'javascript:alert(0)'}]) {
      assert.throws(() => validate({...record, ...replacement}, firefox));
    }
  }
});

test('popup checks require consent, throttle failures and cache only trusted version numbers', async t => {
  const db = {};
  const local = {get: async () => ({...db}), set: async patch => Object.assign(db, patch)};
  const link = base + 'firefox-0.2.10.xpi';
  const fetch = t.mock.method(globalThis, 'fetch', async (endpoint, init) => {
    assert.equal(endpoint, 'https://raw.githubusercontent.com/MoeTwT/MoeMask/updates/firefox.json');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.referrerPolicy, 'no-referrer');
    return Response.json({addons: {'moemask@moetwt.github.io': {updates: [{
      version: '0.2.10', update_link: link, update_hash: 'sha256:' + digest,
    }]}}});
  });
  const check = () => MoeUpdates.reminder(local, true, '0.2.9');
  assert.equal(await check(), undefined);
  assert.equal(fetch.mock.callCount(), 0);
  db.updateAlerts = true;
  assert.equal((await check()).link, link);
  assert.deepEqual(Object.keys(db.updateCache).sort(), ['at', 'version']);
  db.updateCache.link = 'https://example.org/';
  assert.equal((await check()).link, link);
  assert.equal(await MoeUpdates.reminder(local, true, '0.2.10'), undefined);
  assert.equal(fetch.mock.callCount(), 1);
  db.updateAlerts = false;
  assert.equal(await check(), undefined);
  db.updateAlerts = true;
  db.updateCache.at -= 86400000;
  fetch.mock.mockImplementation(async () => { throw Error('offline'); });
  await assert.rejects(check(), /offline/);
  assert.equal(await check(), undefined);
  assert.equal(fetch.mock.callCount(), 2);
});
