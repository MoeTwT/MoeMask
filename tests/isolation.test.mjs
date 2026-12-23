import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import '../extension/common/isolation.js';

const {responseHeaders} = MoeIsolation;
const source = readFileSync(new URL('../scripts/inject/workers.js', import.meta.url), 'utf8');
function apply(page, mode = 'block') {
  vm.runInNewContext("'use strict';\n" + source + '(' + JSON.stringify(mode) + ');', page);
}

test('each opt-in policy appends a single additional CSP without replacing existing policies', () => {
  for (const [workers, frames, value] of [
    ['block', '', "worker-src 'none'"],
    ['', 'same', "frame-src 'self'"],
    ['', 'block', "frame-src 'none'"],
    ['block', 'same', "worker-src 'none'; frame-src 'self'"],
    ['block', 'block', "worker-src 'none'; frame-src 'none'"],
  ]) {
    const headers = responseHeaders(Object.freeze({workers, frames}));
    assert.deepEqual(headers, [{header: 'Content-Security-Policy', operation: 'append', value}]);
  }
});

test('same-origin connection limits compose with distinct worker and frame preferences', () => {
  assert.deepEqual(responseHeaders({resources: 'same'}), [
    {header: 'Content-Security-Policy', operation: 'append', value: "connect-src 'self'"},
  ]);
  assert.equal(responseHeaders({resources: 'same', workers: 'block', frames: 'same'})[0].value,
    "worker-src 'none'; frame-src 'self'; connect-src 'self'");
});

test('static reading appends one restrictive policy with no duplicate or weaker directives', () => {
  const expected = [
    "default-src 'none'", "script-src 'none'", "worker-src 'none'", "frame-src 'none'",
    "connect-src 'none'", "object-src 'none'", "form-action 'none'", "base-uri 'self'",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self'",
  ];
  for (const workers of ['', 'block']) {
    for (const frames of ['', 'match', 'same', 'block']) {
      const headers = responseHeaders(Object.freeze({resources: 'static', workers, frames}));
      assert.equal(headers.length, 1);
      assert.equal(headers[0].header, 'Content-Security-Policy');
      assert.equal(headers[0].operation, 'append');
      const directives = headers[0].value.split('; ');
      assert.deepEqual(directives.sort(), [...expected].sort());
    }
  }
});

test('native or unknown modes never add directives or interpolate arbitrary CSP', () => {
  assert.deepEqual(responseHeaders(), []);
  assert.deepEqual(responseHeaders({workers: '', frames: '', resources: ''}), []);
  assert.deepEqual(responseHeaders({workers: true, frames: 'other'}), []);
  assert.deepEqual(responseHeaders({resources: 'static; script-src *'}), []);
  assert.equal(responseHeaders({workers: 'block', frames: "same; script-src *"})[0].value,
    "worker-src 'none'");
});

test('constructors reject new workers but existing instances retain their prototypes', () => {
  for (const name of ['Worker', 'SharedWorker']) {
    let starts = 0;
    class Native {
      constructor() { starts++; }
      postMessage(value) { return value; }
    }
    const existing = new Native();
    const page = {DOMException, [name]: Native};
    apply(page);
    assert.throws(() => new page[name]('worker.js', {type: 'module'}), {name: 'SecurityError'});
    assert.throws(() => new existing.constructor('worker.js'), {name: 'SecurityError'});
    assert.ok(existing instanceof page[name]);
    assert.equal(existing.postMessage('ping'), 'ping');
    assert.equal(starts, 1);
  }
});

test('service worker registration rejects asynchronously and leaves existing state alone', async () => {
  let registrations = 0;
  class ServiceWorkerContainer {
    async register() { registrations++; }
    async getRegistrations() { return [this.controller]; }
  }
  const container = new ServiceWorkerContainer();
  const controller = container.controller = {active: true};
  const ready = container.ready = Promise.resolve(controller);
  const page = {DOMException, ServiceWorkerContainer, navigator: {serviceWorker: container}};
  apply(page);
  const result = container.register('/sw.js');
  await assert.rejects(result, {name: 'SecurityError'});
  assert.equal(registrations, 0);
  assert.equal(container.controller, controller);
  assert.equal(container.ready, ready);
  assert.deepEqual(await container.getRegistrations(), [controller]);
});

test('missing, restricted and immutable APIs do not prevent independent protections', async () => {
  const empty = {};
  apply(empty);
  assert.deepEqual(Object.keys(empty), []);
  const sandbox = {DOMException, Worker: class {}, navigator: {
    get serviceWorker() { throw new DOMException('sandbox', 'SecurityError'); },
  }};
  apply(sandbox);
  assert.throws(() => new sandbox.Worker(), {name: 'SecurityError'});

  class Locked {}
  const container = {register: async () => true};
  const page = {DOMException, navigator: {serviceWorker: container}};
  Object.defineProperty(page, 'SharedWorker', {value: Locked});
  apply(page);
  assert.equal(page.SharedWorker, Locked);
  assert.equal(Locked.prototype.constructor, Locked);
  await assert.rejects(container.register('/sw.js'), {name: 'SecurityError'});
});

test('native mode leaves browser APIs intact and opt-in only changes the current realm', () => {
  const page = {DOMException, Worker: class {}};
  const other = {Worker: class {}};
  const original = page.Worker;
  apply(page, '');
  assert.equal(page.Worker, original);
  apply(page);
  assert.throws(() => new page.Worker(), {name: 'SecurityError'});
  assert.ok(new other.Worker() instanceof other.Worker);
});
