import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = file => readFileSync(new URL('../extension/common/' + file, import.meta.url), 'utf8');

function event() {
  const listeners = new Set();
  return {
    addListener: f => listeners.add(f),
    removeListener: f => listeners.delete(f),
    fire: (...args) => listeners.forEach(f => f(...args)),
  };
}

function setting(initial) {
  return {
    value: initial, levelOfControl: 'controllable_by_this_extension',
    async get() { return {value: this.value, levelOfControl: this.levelOfControl}; },
    async set({value}) { this.value = value; this.levelOfControl = 'controlled_by_this_extension'; },
    async clear() {
      if (this.levelOfControl === 'controlled_by_this_extension') {
        this.value = initial;
        this.levelOfControl = 'controllable_by_this_extension';
      }
    },
  };
}

function setup(firefox = false) {
  const network = {webRTCIPHandlingPolicy: setting('default')};
  if (firefox) network.peerConnectionEnabled = setting(true);
  const tab = {id: 1, url: 'https://a.example.org/page'};
  const content = vm.createContext({
    location: new URL(tab.url), document: {adoptedStyleSheets: []},
    chrome: {runtime: {onMessage: event()}}, CSSStyleSheet: class {
      replaceSync(css) { this.css = css; }
    },
    addEventListener() {}, removeEventListener() {},
  });
  const registered = new Map();
  const api = {
    runtime: {
      id: 'test', onMessage: event(), onInstalled: event(), onStartup: event(),
      getBrowserInfo: firefox ? () => {} : undefined,
    },
    storage: {local: {get: async () => ({config: api.config, domainLists: api.domainLists})}, onChanged: event()},
    permissions: {
      onAdded: event(), onRemoved: event(),
      contains: async ({origins}) => origins ? origins.length === 2 && api.hosts : api.privacyGranted,
    },
    get privacy() { return api.privacyGranted ? {network} : undefined; },
    tabs: {
      onUpdated: event(), get: async () => tab, query: async () => [tab],
      sendMessage: async (_, message) => content.chrome.runtime.onMessage.fire(message),
    },
    registered,
    scripting: {
      getRegisteredContentScripts: async () => [...registered.values()],
      unregisterContentScripts: async ({ids}) => ids.forEach(id => registered.delete(id)),
      async registerContentScripts(entries) {
        if (api.rejectScripts) throw new Error('script limit');
        for (const script of entries) registered.set(script.id, script);
      },
      async executeScript({target, func, args}) {
        assert.equal(target.tabId, tab.id);
        assert.deepEqual([...target.frameIds], [0]);
        const run = vm.runInContext('(' + func.toString() + ')', content);
        return [{result: run(...args)}];
      },
    },
    declarativeNetRequest: {
      getDynamicRules: async () => api.installed,
      async updateDynamicRules({removeRuleIds, addRules = []}) {
        if (api.reject && addRules.length) throw new Error('quota');
        api.installed = api.installed.filter(r => !removeRuleIds.includes(r.id)).concat(addRules);
      },
    },
    installed: [], hosts: true, privacyGranted: false,
  };
  const context = vm.createContext({[firefox ? 'browser' : 'chrome']: api, URL, atob, btoa});
  const load = (...files) => files.forEach(file => vm.runInContext(source(file), context, {filename: file}));
  if (firefox) load('psl.js', 'rules.js', 'compiled.js', 'lists.js', 'hints.js', 'isolation.js', 'profiles.js');
  else context.importScripts = load;
  load('background.js');
  api.config = context.MoeRules.defaults();
  api.config.groups.reading.language = 'en-US';
  api.config.rules.push({match: 'subdomains', host: 'example.org', group: 'reading'});
  const send = (type, extra) => new Promise(resolve =>
    api.runtime.onMessage.fire({type, ...extra}, {id: 'test'}, resolve));
  return {api, network, tab, send, sheets: () => content.document.adoptedStyleSheets};
}

test('only authorized top-level pages get a single removable stylesheet', async () => {
  const {api, send, tab, sheets} = setup();
  api.tabs.onUpdated.fire(tab.id, {status: 'complete'}, tab);
  const status = await send('status', {tabId: 1});
  assert.equal(status.fontApplied, true);
  assert.equal(status.languageReady, true);
  assert.equal(sheets().length, 1);
  assert.match(sheets()[0].css, /font-family: serif/);
  api.config.groups.reading.font = 'system-ui';
  api.storage.onChanged.fire({config: {}}, 'local');
  await send('status');
  assert.equal(sheets().length, 1);
  assert.match(sheets()[0].css, /system-ui/);
  api.hosts = false;
  delete tab.url;
  api.permissions.onRemoved.fire({});
  await send('status');
  assert.equal(sheets().length, 0);
  assert.equal(api.installed.length, 0);
});

test('language matching is anchored, honors native exceptions, and handles deletion', async () => {
  const {api, send, sheets} = setup(true);
  api.config.rules.push({match: 'exact', host: 'a.example.org', group: 'native'});
  const status = await send('refresh', {tabId: 1});
  assert.equal(status.languageReady, false);
  assert.equal(sheets().length, 0);
  const byPriority = [...api.installed].sort((a, b) => b.priority - a.priority);
  const match = url => byPriority.find(r => new RegExp(r.condition.regexFilter).test(url));
  assert.equal(match('http://a.example.org:8080/').action.type, 'allow');
  const change = match('https://nested.a.example.org./');
  assert.equal(change.action.requestHeaders[0].value, 'en-US');
  assert.equal(change.action.requestHeaders[0].header, 'Accept-Language');
  assert.deepEqual([...change.condition.resourceTypes], ['main_frame', 'sub_frame']);
  for (const url of ['https://example.org/', 'https://a.example.org.evil/', 'https://other/?a.example.org/']) {
    assert.equal(match(url), undefined);
  }
  api.config.rules = [];
  await send('refresh');
  assert.equal(api.installed.length, 0);
});

test('DNR failure removes stale preferences and reports failure', async () => {
  const {api, send} = setup();
  await send('refresh');
  assert.equal(api.installed.length, 2);
  api.reject = true;
  api.config.groups.reading.language = 'ja-JP';
  const status = await send('refresh', {tabId: 1});
  assert.equal(status.languageReady, false);
  assert.match(status.error, /语言/);
  assert.equal(api.installed.length, 0);
});

for (const firefox of [false, true]) {
  test((firefox ? 'Firefox' : 'Chrome') + ' WebRTC checks control and restores the native setting', async () => {
    const {api, send, network} = setup(firefox);
    const initial = (await send('status')).rtc;
    assert.equal(initial.canDisable, firefox);
    assert.equal(initial.level, 'permission_required');
    api.privacyGranted = true;
    const set = mode => send('setRTC', {mode});
    assert.equal((await set('limit')).rtc.mode, 'limit');
    const attempt = await set('off');
    if (firefox) {
      assert.equal(attempt.rtc.mode, 'off');
      assert.equal(network.peerConnectionEnabled.value, false);
      assert.equal(network.webRTCIPHandlingPolicy.value, 'default');
    } else {
      assert.match(attempt.error, /不支持/);
      assert.equal(attempt.rtc.mode, 'limit');
    }
    assert.equal((await set('native')).rtc.controlled, false);
    if (firefox) assert.equal(network.peerConnectionEnabled.value, true);
    network.webRTCIPHandlingPolicy.levelOfControl = 'controlled_by_other_extensions';
    assert.match((await set('limit')).error, /其他扩展/);
    assert.equal(network.webRTCIPHandlingPolicy.value, 'default');
  });
}

test('an ineffective WebRTC reset is reported with the actual state', async () => {
  const {api, network, send} = setup(true);
  api.privacyGranted = true;
  await send('setRTC', {mode: 'off'});
  network.peerConnectionEnabled.clear = async () => false;
  const status = await send('setRTC', {mode: 'native'});
  assert.match(status.error, /未完全生效/);
  assert.equal(status.rtc.mode, 'off');
});

test('native exceptions without a language-changing parent need no DNR rules', async () => {
  const {api, send} = setup();
  api.config.groups.reading.language = '';
  api.config.rules.push({match: 'exact', host: 'a.example.org', group: 'native'});
  await send('refresh');
  assert.equal(api.installed.length, 0);
});

test('registration follows site edits, native changes and permission revocation', async () => {
  const {api, send} = setup();
  const prefs = api.config.groups.reading;
  Object.assign(prefs, {ua: 'chrome', os: 'macos', cpu: '8', timezone: 'Asia/Taipei'});
  const status = await send('refresh', {tabId: 1});
  assert.equal(status.fingerprintReady, true);
  const [registered] = api.registered.values();
  assert.equal(registered.runAt, 'document_start');
  assert.equal(registered.world, 'MAIN');
  assert.equal(registered.allFrames, true);
  assert.equal(registered.persistAcrossSessions, true);
  assert.deepEqual([...registered.js], [
    'profiles/language-en-US.js', 'profiles/identity-chrome-macos.js', 'profiles/timezone-Asia_Taipei.js', 'profiles/cpu-8.js',
    'profiles/hints-block.js',
  ]);
  assert.match(api.installed[0].action.requestHeaders[1].value, /Macintosh.*Chrome/);
  await send('refresh');
  assert.equal([...api.registered.values()][0], registered);
  prefs.cpu = '4';
  await send('refresh');
  assert.ok([...api.registered.values()][0].js.includes('profiles/cpu-4.js'));
  api.hosts = false;
  api.permissions.onRemoved.fire({});
  const denied = await send('status', {tabId: 1});
  assert.equal(denied.fingerprintReady, false);
  assert.equal(api.registered.size, 0);
  assert.equal(api.installed.length, 0);
});

test('a failure in either browser API clears the paired UA and content rules', async () => {
  for (const failure of ['rejectScripts', 'reject']) {
    const {api, send} = setup();
    Object.assign(api.config.groups.reading, {ua: 'chrome', os: 'linux'});
    await send('refresh');
    assert.equal(api.registered.size, 1);
    api[failure] = true;
    api.config.groups.reading.ua = 'firefox';
    const state = await send('refresh', {tabId: 1});
    assert.equal(state.fingerprintReady, false);
    assert.match(state.error, /加载失败/);
    assert.equal(api.installed.length, 0);
    assert.equal(api.registered.size, 0);
  }
});

test('changing only the frame scope replaces persistent scripts in both directions', async () => {
  const {api, send} = setup();
  api.config.groups.reading.canvas = 'block';
  for (const frames of ['top', 'match', 'same', 'top', '']) {
    api.config.groups.reading.frames = frames;
    const result = await send('refresh', {tabId: 1});
    assert.equal(result.fingerprintReady, true);
    assert.equal(api.registered.size, 1);
    const [entry] = api.registered.values();
    assert.equal(entry.allFrames, frames !== 'top');
    assert.equal(!!entry.matchOriginAsFallback, frames !== 'top');
  }
});

test('cached domain lists follow grouping, manual boundaries, ordering and permission changes', async () => {
  const {api, send} = setup();
  const refresh = () => send('refresh', {tabId: 1});
  api.config.rules = [];
  const first = {name: 'GeoSite · example', group: 'reading', text: '+.example.org'};
  const second = {name: 'other.list', group: 'personal', text: 'b.example.net'};
  api.domainLists = [first, second];
  const initial = await refresh();
  assert.equal(initial.list.name, '在线分类 · example');
  assert.equal(initial.list.group, 'reading');
  api.domainLists = [{...first, group: 'personal'}, second];
  assert.equal((await refresh()).list.group, 'personal');
  api.domainLists = [second, first];
  assert.equal((await refresh()).list.group, 'reading');
  api.config.rules = [{host:'example.org', match:'domain', group:'native'}];
  assert.equal((await refresh()).list, undefined);
  api.config.rules = [];
  assert.equal((await refresh()).list.group, 'reading');
  api.hosts = false;
  assert.equal((await refresh()).list, undefined);
  api.hosts = true;
  assert.equal((await refresh()).list.group, 'reading');
  api.domainLists = [second, {...first, text:'https://invalid.test/'}];
  assert.ok((await refresh()).error);
  assert.equal(api.installed.length, 0);
});

test('switching compiled lists with the same name invalidates matching, corrupt files fail closed', async () => {
  const {api, send} = setup(true);
  api.config.rules = [];
  const context = vm.createContext({btoa, atob});
  vm.runInContext(source('compiled.js'), context);
  const pack = host => context.MoeCompiled.store(context.MoeCompiled.encode(host));
  const set = compiled => {
    api.domainLists = [{name: 'set.mmr', group: 'reading', compiled}];
    return send('refresh', {tabId: 1});
  };
  assert.equal((await set(pack('+.example.org'))).list.group, 'reading');
  assert.equal((await set(pack('a.example.net'))).list, undefined);
  assert.equal((await set(pack('a.example.org'))).list.group, 'reading');
  assert.ok((await set('aW52YWxpZA==')).error);
  assert.equal(api.installed.length, 0);
  assert.equal(api.registered.size, 0);
});
