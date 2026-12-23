import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../extension/common/requests.js';

const {targetFor, permission, observe} = MoeRequests;
const target = {id: 7, origin: 'https://portal.test'};
const sensitive = 'https://account:password@portal.test/private?token=private#secret';

function event() {
  const handlers = new Set();
  return {
    addListener(fn, ...args) { handlers.add(fn); this.args = args; },
    removeListener(fn) { handlers.delete(fn); },
    fire(...args) { handlers.forEach(fn => fn(...args)); },
    get size() { return handlers.size; },
  };
}

function fixture() {
  const request = event();
  const tabs = {onRemoved: event(), onReplaced: event(), onUpdated: event()};
  const permissions = {onRemoved: event(), onAdded: event()};
  const api = {tabs, permissions, webRequest: {onBeforeRequest: request}};
  const reports = [], endings = [];
  const start = () => observe(api, target, (rows, total) => reports.push({rows, total}), text => endings.push(text));
  function detached() {
    for (const value of [request, ...Object.values(tabs), ...Object.values(permissions)]) assert.equal(value.size, 0);
  }
  return {request, tabs, permissions, api, reports, endings, start, detached};
}

test('optional webRequest only, never ask for a host grant or retain credentials, path or query', async () => {
  assert.deepEqual(permission, {permissions: ['webRequest']});
  const api = {permissions: {contains: async ({origins}) => origins[0] === 'https://portal.test/*'}};
  assert.deepEqual(await targetFor(api, {id: 7, url: sensitive}), target);
  for (const tab of [{id: -1, url: sensitive}, {id: 7}, {id: 7, url: 'file:///private'},
    {id: 7, url: 'https://ungranted.test'}, {id: 7, url: sensitive, discarded: true},
    {id: 7, url: sensitive, pendingUrl: 'https://new.test'}]) {
    assert.equal(await targetFor(api, tab), null);
  }
});

test('observe one tab using a read-only filter and only emit aggregate host/type/count', () => {
  const {start, request, reports, detached, endings} = fixture();
  detached();
  const stop = start();
  assert.deepEqual(request.args, [{tabId: 7, urls: ['http://*/*', 'https://*/*']}]);
  const send = (url, type = 'script', tabId = 7) => request.fire({url, type, tabId,
    get requestHeaders() { throw Error('Headers must be ignored'); }});
  send(sensitive);
  send(target.origin + '/different');
  send('https://img.test:1234/hidden', 'image');
  send('https://other.test', 'image', 8);
  send('data:text/plain,private');
  send('file:///private');
  send('https://' + 'a'.repeat(300) + '.test/');
  stop();
  stop();
  detached();
  send('https://ignored.test');
  assert.equal(endings.length, 1);
  assert.deepEqual(reports, [{total: 3, rows: [
    {host: 'portal.test', type: '脚本', count: 2}, {host: 'img.test', type: '图片', count: 1},
  ]}]);
});

test('same-origin reload is allowed, origin changes and permission loss stop before attribution', () => {
  for (const finish of [
    f => f.request.fire({tabId: 7, type: 'main_frame', url: 'https://new.test'}),
    f => f.tabs.onUpdated.fire(7, {status: 'loading'}, {}),
    f => f.tabs.onUpdated.fire(7, {url: 'https://portal.test:444/'}, {url: sensitive}),
    f => f.tabs.onRemoved.fire(7),
    f => f.tabs.onReplaced.fire(99, 7),
    f => f.permissions.onRemoved.fire(permission),
    f => f.permissions.onAdded.fire({origins: ['https://*/*']}),
  ]) {
    const f = fixture();
    f.start();
    f.permissions.onAdded.fire(permission);
    f.tabs.onUpdated.fire(7, {url: sensitive}, {url: sensitive});
    f.tabs.onRemoved.fire(8);
    f.request.fire({tabId: 7, type: 'main_frame', url: sensitive});
    assert.equal(f.endings.length, 0);
    finish(f);
    f.detached();
    assert.equal(f.reports[0].total, 1);
    assert.equal(f.endings.length, 1);
  }
});

test('stop on bounded memory or elapsed time, including throttled background timers', t => {
  const f = fixture();
  f.start();
  for (let i = 0; i < 550; i++) f.request.fire({tabId: 7, type: 'image', url: 'https://h' + i + '.test/'});
  f.detached();
  assert.equal(f.reports[0].total, 500);
  f.start();
  const late = Date.now() + 120001;
  t.mock.method(Date, 'now', () => late);
  f.request.fire({tabId: 7, type: 'image', url: sensitive});
  f.detached();
  assert.equal(f.endings.length, 2);
  assert.equal(f.reports.length, 1);
});

test('a rejected webRequest listener leaves no session behind', () => {
  const f = fixture();
  f.request.addListener = () => { throw Error('unsupported'); };
  assert.throws(f.start);
  f.detached();
});
