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
