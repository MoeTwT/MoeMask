import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../scripts/inject/language.js', import.meta.url), 'utf8');
function apply(navigator, language) {
  vm.runInNewContext("'use strict';\n" + source + '(' + JSON.stringify(language) + ');', {navigator});
}

test('a language preset exposes a stable frozen list with only the selected language', () => {
  const prototype = {};
  for (const key of ['language', 'languages']) {
    Object.defineProperty(prototype, key, {
      configurable: true, enumerable: true, get() { throw Error('native value should not be read'); },
    });
  }
  const navigator = Object.create(prototype);
  apply(navigator, 'ja-JP');
  assert.equal(navigator.language, 'ja-JP');
  assert.deepEqual([...navigator.languages], ['ja-JP']);
  assert.ok(Object.isFrozen(navigator.languages));
  assert.equal(navigator.languages, navigator.languages);
  assert.ok(!Object.hasOwn(navigator, 'language'));
  assert.ok(Object.getOwnPropertyDescriptor(prototype, 'languages').enumerable);
});

test('native, missing and protected language properties stay untouched', () => {
  const navigator = {language: 'en-US'};
  apply(navigator, '');
  assert.equal(navigator.language, 'en-US');
  apply(navigator, 'zh-TW');
  assert.equal(navigator.language, 'zh-TW');
  assert.ok(!('languages' in navigator));
  Object.freeze(navigator);
  apply(navigator, 'ja-JP');
  assert.equal(navigator.language, 'zh-TW');
  const empty = Object.create(null);
  apply(empty, 'zh-HK');
  assert.deepEqual(Object.keys(empty), []);
});
