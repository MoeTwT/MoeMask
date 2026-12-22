import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import '../extension/common/hints.js';

const source = readFileSync(new URL('../scripts/inject/hints.js', import.meta.url), 'utf8');
const run = (globals, mode = 'block') =>
  vm.runInNewContext("'use strict';\n" + source + '(' + JSON.stringify(mode) + ');', globals);

test('blocking removes the native accessor and high-entropy method without reading either', () => {
  class NavigatorUAData {
    getHighEntropyValues() { throw new Error('must not call'); }
    toJSON() { return {}; }
  }
  const prototype = {userAgent: 'browser', deviceMemory: 4};
  Object.defineProperty(prototype, 'userAgentData', {
    configurable: true, get() { throw new Error('must not read'); },
  });
  const navigator = Object.create(prototype);
  const captured = new NavigatorUAData();
  run({navigator, NavigatorUAData});
  run({navigator, NavigatorUAData});
  assert.equal('userAgentData' in navigator, false);
  assert.equal('getHighEntropyValues' in captured, false);
  assert.equal(typeof captured.toJSON, 'function');
  assert.equal(navigator.userAgent, 'browser');
  assert.equal(navigator.deviceMemory, 4);
});

test('missing and protected interfaces are left alone, including on non-secure pages', () => {
  const navigator = Object.freeze({userAgent: 'browser'});
  const globals = {navigator};
  run(globals);
  assert.equal('userAgentData' in navigator, false);
  assert.equal('NavigatorUAData' in globals, false);

  const data = Object.freeze({getHighEntropyValues() {}});
  const locked = Object.freeze({userAgentData: data});
  run({navigator: locked, NavigatorUAData: {prototype: data}});
  assert.equal(locked.userAgentData, data);
  assert.equal(typeof data.getHighEntropyValues, 'function');
});

test('only the block preset affects an own userAgentData property', () => {
  const navigator = {userAgentData: {}};
  run({navigator}, '');
  assert.ok(Object.hasOwn(navigator, 'userAgentData'));
  run({navigator});
  assert.equal('userAgentData' in navigator, false);
});

test('DNR removes only literal UA and device hints and their opt-in headers', () => {
  const {requestHeaders, responseHeaders} = globalThis.MoeHints;
  for (const headers of [requestHeaders, responseHeaders]) {
    const names = new Set();
    for (const entry of headers) {
      assert.deepEqual(entry, {header: entry.header, operation: 'remove'});
      assert.match(entry.header, /^[a-z0-9-]+$/i);
      names.add(entry.header.toLowerCase());
    }
    assert.equal(headers.length, names.size);
  }
  const requests = requestHeaders.map(item => item.header);
  for (const name of requests) {
    assert.match(name, /^(?:Sec-CH-UA(?:-[a-z0-9-]+)?|(?:Sec-CH-)?(?:Device-Memory|DPR|Width|Viewport-Width)|Sec-CH-Viewport-Height)$/i);
  }
  for (const name of ['Sec-CH-UA', 'Sec-CH-UA-Mobile', 'Sec-CH-UA-Platform', 'Sec-CH-UA-Arch',
    'Sec-CH-UA-Full-Version-List', 'Sec-CH-UA-Form-Factors', 'Sec-CH-UA-Platform-Version',
    'Device-Memory', 'Sec-CH-Device-Memory', 'Sec-CH-Viewport-Height', 'DPR', 'Viewport-Width']) {
    assert.ok(requests.includes(name), name);
  }
  assert.deepEqual(responseHeaders.map(item => item.header).sort(),
    ['Accept-CH', 'Accept-CH-Lifetime', 'Critical-CH']);
});
