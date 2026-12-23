import assert from 'node:assert/strict';
import test from 'node:test';
import '../extension/common/containers.js';

const {site, choices, open, mount} = MoeContainers;
const tab = {id: 3, windowId: 5, index: 1, active: true, cookieStoreId: 'firefox-default',
  url: 'https://user:pass@sub.example.org:8443/secret/?token=abc#private'};
const target = {id: 5, index: 0, windowId: 5, cookieStoreId: 'firefox-container-7'};

function fixture() {
  const api = {
    granted: true, created: [], tabsNow: [{...tab}, {...target}], queries: 0,
    permissions: {contains: async request => {
      assert.deepEqual(request, {permissions: ['cookies']});
      return api.granted;
    }},
    tabs: {
      query: async query => {
        assert.deepEqual(query, {currentWindow: true});
        api.queries++;
        return api.tabsNow;
      },
      create: async options => api.created.push(options),
    },
  };
  return api;
}

test('Chrome never requests permissions or inspects tabs for the Firefox panel', async () => {
  const panel = {hidden: true};
  let calls = 0;
  const api = {
    runtime: {getManifest: () => ({})},
    tabs: {query: () => { calls++; }},
    permissions: {contains: () => { calls++; }},
  };
  await mount({api, $: () => panel});
  assert.equal(panel.hidden, true);
  assert.equal(calls, 0);
});

test('only a non-private HTTP(S) origin is retained', () => {
  assert.deepEqual(site(tab), {id: 3, windowId: 5, origin: 'https://sub.example.org:8443'});
  assert.equal(site({...tab, url: 'http://[::1]:8080/a'}).origin, 'http://[::1]:8080');
  assert.equal(site({...tab, incognito: true}), null);
  for (const url of [undefined, 'bad url', 'file:///home', 'moz-extension://id/options.html', 'about:blank',
    'blob:https://example.org/id', 'data:text/html,test', 'javascript:alert(1)']) {
    assert.equal(site({...tab, url}), null);
  }
});

test('only distinct, visible, non-current containers from the same window are offered', async () => {
  const api = fixture();
  api.granted = false;
  assert.deepEqual(await choices(api, site(tab)), []);
  assert.equal(api.queries, 0);
  api.granted = true;
  api.tabsNow[0].cookieStoreId = 'firefox-container-2';
  api.tabsNow.push(...[
    {cookieStoreId: 'firefox-container-2'}, {cookieStoreId: 'firefox-container-0'},
    {cookieStoreId: 'firefox-default'}, {cookieStoreId: 'firefox-private'},
    {cookieStoreId: 'firefox-container-100', hidden: true},
    {cookieStoreId: 'firefox-container-101', windowId: 6},
    {cookieStoreId: 'firefox-container-102', incognito: true}, {},
  ].map((item, i) => ({...target, index: i + 2, id: i + 10, ...item})));
  assert.deepEqual(await choices(api, site(tab)), [{id: 5, cookieStoreId: 'firefox-container-7', position: 1}]);
});

test('open creates a fresh tab in the chosen container, stripping path, query, credentials and fragment', async () => {
  const api = fixture();
  const source = site(tab);
  const [selected] = await choices(api, source);
  assert.ok(await open(api, source, selected));
  assert.deepEqual(api.created, [{active: true, windowId: 5, url: 'https://sub.example.org:8443/',
    cookieStoreId: 'firefox-container-7'}]);
});

test('lost permission, stale origin, moved tab or replaced container never fall back to a default tab', async () => {
  for (const mutate of [
    api => { api.granted = false; },
    api => { api.tabsNow[0].url = 'https://other.example.org/'; },
    api => { api.tabsNow[0].id++; },
    api => { api.tabsNow[1].index = 2; },
    api => { api.tabsNow[1].id++; },
    api => { api.tabsNow[1].cookieStoreId = 'firefox-container-23'; },
    api => { api.tabsNow.pop(); },
  ]) {
    const api = fixture();
    const source = site(tab);
    const [selected] = await choices(api, source);
    mutate(api);
    assert.equal(await open(api, source, selected), false);
    assert.equal(api.created.length, 0);
  }
});

test('the Firefox panel asks for cookies only on click and lets users remove access', async () => {
  const api = fixture();
  api.runtime = {getManifest: () => ({browser_specific_settings: {gecko: {}}})};
  const query = api.tabs.query;
  api.tabs.query = opts => opts.active ? [tab] : query(opts);
  api.granted = false;
  const requests = [];
  api.permissions.request = async data => { requests.push(data); return api.granted = true; };
  api.permissions.remove = async data => { requests.push(data); api.granted = false; return true; };
  const nodes = [];
  function node(tag, textContent) {
    const element = {tag, textContent, children: [], setAttribute() {},
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; this.value = children[0].value; }};
    nodes.push(element);
    return element;
  }
  const panel = node('section');
  await mount({api, $: () => panel, node});
  const [details] = panel.children;
  const [grant, revoke, launch] = nodes.filter(n => n.tag === 'button');
  details.open = true;
  details.ontoggle();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.length, 0);
  assert.equal(grant.hidden, false);
  await grant.onclick();
  assert.equal(requests.length, 1);
  assert.equal(grant.hidden, true);
  assert.equal(revoke.hidden, false);
  assert.equal(launch.disabled, true);
  assert.equal(nodes.find(n => n.tag === 'select').children.length, 2);
  await revoke.onclick();
  assert.equal(revoke.hidden, true);
  assert.equal(grant.hidden, false);
  assert.deepEqual(requests, [{permissions: ['cookies']}, {permissions: ['cookies']}]);
  assert.equal(api.created.length, 0);
});
