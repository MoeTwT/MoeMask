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
    onChange: event(), value: initial, levelOfControl: 'controllable_by_this_extension',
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

function setup(firefox = false, fast = false) {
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
    action: {
      setBadgeText({text}) { api.badge = text; }, setBadgeBackgroundColor() {}, setTitle() {},
    },
    storage: {local: {
      get: async () => ({config: api.config, domainLists: api.domainLists, exitZone: api.exitZone, fallback: api.fallback, fallbackRotation: api.fallbackRotation, mediaKey: api.mediaKey,
        verifiedProfiles: api.verifiedProfiles, rtcIntent: api.rtcIntent, tracking: api.tracking}),
      set: async data => Object.assign(api, structuredClone(data)),
    }, onChanged: event()},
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
  const context = vm.createContext({[firefox ? 'browser' : 'chrome']: api, URL, atob, btoa, crypto, TextEncoder});
  const load = (...files) => files.forEach(file => vm.runInContext(source(file), context, {filename: file}));
  if (firefox) load('exit-zone.js', 'psl.js', 'rules.js', 'compiled.js', 'lists.js', 'hints.js', 'isolation.js', 'profiles.js', 'tracking.js', 'navigation.js');
  else context.importScripts = (...names) => load(...names.map(name => name === 'accelerate.js' ? '../chrome/' + name : name));
  if (fast) {
    api.runtime.getURL = path => 'chrome-extension://test/' + path;
    api.runtime.getManifest = () => ({version: '0.6.1'});
    api.session = [];
    api.reads = 0;
    api.declarativeNetRequest.getSessionRules = async () => api.session;
    api.declarativeNetRequest.updateSessionRules = async ({removeRuleIds, addRules}) => {
      api.session = api.session.filter(r => !removeRuleIds.includes(r.id)).concat(addRules);
    };
    context.fetch = async () => {
      ++api.reads;
      return {ok: true, text: async () => '[]'};
    };
  }
  load('background.js');
  api.config = context.MoeRules.defaults();
  api.config.groups.reading.language = 'en-US';
  api.config.rules.push({match: 'subdomains', host: 'example.org', group: 'reading'});
  const send = (type, extra) => new Promise(resolve =>
    api.runtime.onMessage.fire({type, ...extra}, {id: 'test'}, resolve));
  const restart = () => {
    api.runtime.onMessage = event();
    load('background.js');
  };
  return {api, network, tab, send, restart, sheets: () => content.document.adoptedStyleSheets};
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

test('DNR failure retains the last verified preferences and reports failure', async () => {
  const {api, send} = setup();
  await send('refresh');
  assert.equal(api.installed.length, 2);
  api.reject = true;
  api.config.groups.reading.language = 'ja-JP';
  const status = await send('refresh', {tabId: 1});
  assert.equal(status.languageReady, false);
  assert.match(status.error, /语言/);
  assert.equal(status.recovered, true);
  assert.equal(status.protection, 'partial');
  assert.equal(api.badge, '!');
  assert.equal(api.installed[0].action.requestHeaders[0].value, 'en-US');
  assert.deepEqual([...api.registered.values()][0].js[0], 'profiles/language-en-US.js');
  api.reject = false;
  assert.equal((await send('refresh')).protection, 'normal');
  assert.equal(api.badge, 'OK');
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

test('rollback restores paired rules or explicitly reports loss of protection', async () => {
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
    if (failure === 'rejectScripts') {
      assert.equal(api.installed.length, 0);
      assert.equal(api.registered.size, 0);
      assert.equal(state.protection, 'failed');
      assert.equal(api.badge, '×');
    } else {
      assert.equal(api.installed.length, 2);
      assert.equal(api.registered.size, 1);
      assert.equal(state.recovered, true);
    }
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


for (const firefox of [false, true]) {
  const name = firefox ? 'Firefox' : 'Chrome';
  test(name + ' recovers after restart without reviving deleted scopes or touching tracker rules', async () => {
    const {api, send, restart} = setup(firefox);
    const tracker = {id: 2000000, action: {type: 'block'}};
    api.installed.push(tracker);
    api.config.rules.push({host: 'other.example', match: 'exact', group: 'reading'});
    await send('refresh');
    restart();
    api.config.rules.pop();
    api.config.groups.reading.language = 'ja-JP';
    const install = api.scripting.registerContentScripts;
    api.scripting.registerContentScripts = async entries => {
      if (entries.some(entry => entry.js.includes('profiles/language-ja-JP.js'))) throw Error();
      return install(entries);
    };
    assert.equal((await send('refresh')).recovered, true);
    assert.equal(api.registered.size, 1);
    assert.equal(api.installed.length, 3);
    assert.ok(!JSON.stringify(api.installed).includes('other'));
    assert.ok(!JSON.stringify(api.verifiedProfiles).includes('other'));
    assert.ok(api.installed.includes(tracker));
    api.hosts = false;
    assert.equal((await send('refresh')).protection, 'partial');
    assert.deepEqual(api.installed, [tracker]);
    assert.equal(api.registered.size, 0);
  });
}

test('inspectOnly does not modify the document, WebRTC takeover and lost permission are reported', async () => {
  const {api, send, network, sheets} = setup(true);
  const result = await send('status', {tabId: 1, inspectOnly: true});
  assert.equal(result.host, 'a.example.org');
  assert.equal(sheets().length, 0);
  api.privacyGranted = true;
  await send('setRTC', {mode: 'off'});
  network.peerConnectionEnabled.levelOfControl = 'controlled_by_other_extensions';
  network.peerConnectionEnabled.value = true;
  network.peerConnectionEnabled.onChange.fire();
  const status = await send('status');
  assert.equal(status.rtc.external, true);
  assert.equal(status.rtc.peerEnabled, true);
  assert.equal(status.rtc.interrupted, true);
  assert.equal(status.protection, 'partial');
  api.privacyGranted = false;
  assert.equal((await send('refresh')).rtc.interrupted, true);
});

for (const firefox of [false, true]) {
  const name = firefox ? 'Firefox' : 'Chrome';
  test(name + ' tracker remains active across a profile failure and respects revocation', async () => {
    const {api, send} = setup(firefox);
    api.config.rules.push({match: 'exact', host: 'hm.baidu.com', group: 'native'});
    api.config.rules.push({match: 'domain', host: 'baidu.com', group: 'reading'});
    api.tracking = {enabled: true};
    const initial = await send('refresh');
    assert.equal(initial.tracking.active, true);
    const block = api.installed.find(rule => rule.action.type === 'block');
    const allows = api.installed.filter(rule => rule.action.type === 'allow');
    assert.ok(allows.length && allows.every(rule => rule.priority < block.priority));
    api.reject = true;
    api.config.groups.reading.language = 'zh-TW';
    const rolledBack = await send('refresh');
    assert.equal(rolledBack.recovered, true);
    assert.equal(rolledBack.tracking.active, true);
    assert.ok(api.installed.includes(block));
    api.hosts = false;
    const revoked = await send('refresh');
    assert.equal(revoked.tracking.active, false);
    assert.equal(revoked.protection, 'partial');
    assert.equal(api.installed.length, 0);
  });
}

test('preflight rejects excessive rules before touching the old plan, persists only list references', async () => {
  const {api, send, restart} = setup();
  api.config.rules = [];
  api.domainLists = [{name: 'set.list', group: 'reading', text: 'first.example'}];
  await send('refresh');
  assert.ok(!JSON.stringify(api.verifiedProfiles).includes('first.example'));
  restart();
  api.declarativeNetRequest.MAX_NUMBER_OF_REGEX_RULES = 2;
  api.declarativeNetRequest.updateDynamicRules = () => assert.fail('unexpected DNR update');
  api.config.rules.push({match: 'exact', host: 'second.example', group: 'reading'});
  const result = await send('refresh');
  assert.equal(result.recovered, true);
  assert.equal(api.installed.length, 2);
  assert.ok(api.installed.every(rule => rule.condition.regexFilter.includes('first')));
});

test('a failed update cannot revive a native exception or a revoked site', async () => {
  const {api, send} = setup();
  const rule = api.config.rules[0];
  api.config.rules.push({match: 'exact', host: 'second.example', group: 'reading'});
  api.config.rules.push({match: 'exact', host: 'third.example', group: 'reading'});
  await send('refresh');
  rule.group = 'native';
  api.permissions.contains = async ({origins}) => Boolean(origins && !origins[0].includes('second'));
  api.config.groups.reading.language = 'ja-JP';
  const update = api.declarativeNetRequest.updateDynamicRules;
  api.declarativeNetRequest.updateDynamicRules = args => {
    if (JSON.stringify(args.addRules).includes('ja-JP')) throw Error();
    return update(args);
  };
  const result = await send('refresh');
  assert.equal(result.recovered, true);
  assert.equal(api.installed.length, 2);
  assert.ok(api.installed.every(rule => rule.condition.regexFilter.includes('third')));
  assert.equal(api.registered.size, 1);
  assert.ok([...api.registered.values()][0].matches.every(pattern => pattern.includes('third')));
});

test('a corrupt replacement list cannot erase unrelated verified site preferences', async () => {
  const {api, send} = setup();
  api.domainLists = [{name: 'set.list', group: 'reading', text: 'first.example'}];
  await send('refresh');
  api.domainLists = [{name: 'set.list', group: 'reading', text: 'https://bad.test'}];
  const result = await send('refresh');
  assert.equal(result.recovered, true);
  assert.equal(api.installed.length, 2);
  assert.equal(api.verifiedProfiles.refs.length, 0);
});

for (const firefox of [false, true]) {
  const name = firefox ? 'Firefox' : 'Chrome';
  test(name + ' never infers a default from broad grants and suspends it on revocation', async () => {
    const {api, send, restart} = setup(firefox);
    api.config.rules = [];
    api.tracking = {enabled: true};
    const refresh = () => send('refresh', {tabId: 1});
    assert.equal((await refresh()).fallback, undefined);
    assert.equal(api.registered.size, 0);
    api.fallback = 'strict';
    api.storage.onChanged.fire({fallback: {}}, 'local');
    const strict = await send('status', {tabId: 1});
    assert.equal(strict.fallback, 'strict');
    assert.ok(strict.fingerprintReady && strict.tracking.active && !strict.fontApplied);
    const js = [...api.registered.values()][0].js;
    assert.ok(js.includes('profiles/workers-block.js'));
    assert.ok(js.includes('profiles/fixed-site-7.js'));
    assert.equal(api.mediaKey.length, 32);
    assert.ok(!JSON.stringify(strict).includes('mediaKey'));
    restart();
    assert.equal((await refresh()).fallback, 'strict');
    assert.deepEqual([...api.registered.values()][0].js.join(), js.join());
    api.hosts = false;
    api.permissions.onRemoved.fire({});
    const revoked = await send('status', {tabId: 1});
    assert.equal(revoked.protection, 'partial');
    assert.ok(revoked.fallbackPending && !revoked.fallback && !revoked.fingerprintReady);
    assert.equal(api.registered.size, 0);
    assert.equal(api.installed.length, 0);
    api.hosts = true;
    api.permissions.onAdded.fire({});
    assert.equal((await send('status', {tabId: 1})).fallback, 'strict');
    api.fallback = 'native';
    assert.equal((await refresh()).fallback, undefined);
    assert.equal(api.registered.size, 0);
    assert.ok(api.installed.every(rule => rule.action.type === 'block'));
  });
}

test('fallback needs both origin grants, independently of manual host access', async () => {
  const {api, send, tab} = setup();
  api.fallback = 'site';
  api.permissions.contains = async ({origins}) => Boolean(origins && !origins.includes('https://*/*'));
  const state = await send('refresh', {tabId: 1});
  assert.equal(state.fallback, undefined);
  assert.ok(!state.fallbackPending && state.languageReady);
  tab.url = 'https://other.test/';
  assert.equal((await send('status', {tabId: 1})).fallbackPending, true);
  assert.equal((await send('status')).fallbackPending, true);
  assert.ok([...api.registered.values()].every(s => s.matches.every(p => p.includes('example.org'))));
});

test('failed changes preserve explicit native exceptions and never revive a disabled default', async () => {
  const {api, send} = setup();
  api.fallback = 'reading';
  api.config.rules = [];
  const refresh = () => send('refresh', {tabId: 1});
  assert.equal((await refresh()).fallback, 'reading');
  const register = api.scripting.registerContentScripts;
  api.scripting.registerContentScripts = async scripts => {
    if (scripts.some(s => s.js.includes('profiles/cpu-4.js'))) throw Error();
    return register(scripts);
  };
  api.config.groups.reading.cpu = '4';
  api.config.rules.push({match:'exact', host:'a.example.org', group:'native'});
  const recovered = await refresh();
  assert.ok(recovered.recovered && !recovered.fallback && !recovered.languageReady);
  assert.ok([...api.registered.values()][0].excludeMatches.includes('https://a.example.org/*'));
  api.fallback = 'native';
  api.config.rules.push({match:'exact', host:'other.example', group:'reading'});
  const failed = await refresh();
  assert.equal(failed.protection, 'failed');
  assert.equal(api.registered.size, 0);
  assert.equal(api.installed.length, 0);
});

test('warm status and display edits avoid re-reading script plans and messaging all tabs', async () => {
  const {api, send} = setup();
  api.domainLists = [{name:'test', group:'reading', text:'+.other.test'}];
  await send('refresh');
  const calls = {scripts:0, tabs:0, rules:0, badge:0};
  api.scripting.getRegisteredContentScripts = async () => { calls.scripts++; return [...api.registered.values()]; };
  api.tabs.query = async () => { calls.tabs++; return []; };
  api.declarativeNetRequest.getDynamicRules = async () => { calls.rules++; return api.installed; };
  api.action.setBadgeText = () => { calls.badge++; };
  await send('status');
  assert.deepEqual(calls, {scripts:0, tabs:0, rules:0, badge:0});
  api.config.groups.reading.name = 'new label';
  await send('refresh');
  assert.equal(calls.scripts + calls.tabs + calls.badge, 0);
  api.tracking = {enabled: true};
  api.storage.onChanged.fire({tracking: {}}, 'local');
  assert.equal((await send('status')).tracking.active, true);
  api.config.groups.reading.language = 'ja-JP';
  await send('refresh');
  assert.ok(calls.scripts && calls.tabs);
  assert.ok(JSON.stringify(api.installed).includes('ja-JP'));
});


test('large-list startup reuses only verified browser state and repairs missing registrations', async () => {
  const {api, send, restart} = setup(false, true);
  const text = Array.from({length: 1000}, (_, i) => '+.host' + i + '.test').join('\n');
  api.domainLists = [{name: 'large.list', group: 'reading', text}];
  assert.equal((await send('refresh')).protection, 'normal');
  assert.equal(api.reads, 1);
  assert.ok(api.verifiedProfiles.receipt.digest);
  assert.ok(api.session.length);
  api.session = [];
  restart();
  assert.equal((await send('status')).protection, 'normal');
  assert.equal(api.reads, 1);
  assert.ok(api.session.length);
  api.registered.clear();
  restart();
  assert.equal((await send('status')).protection, 'normal');
  assert.equal(api.reads, 2);
  assert.ok(api.registered.size);
  api.installed = api.installed.filter(r => r.action.type !== 'redirect');
  restart();
  assert.equal((await send('status')).protection, 'normal');
  assert.equal(api.reads, 3);
  assert.ok(api.installed.some(r => r.action.type === 'redirect'));
  api.domainLists[0].text = text.replace('host1.test', 'replacement.test');
  restart();
  assert.equal((await send('status')).protection, 'normal');
  assert.equal(api.reads, 4);
  api.hosts = false;
  restart();
  assert.equal((await send('status')).protection, 'partial');
  assert.equal(api.session.length, 0);
  assert.equal(api.registered.size, 0);
  assert.equal(api.installed.length, 0);
});


for (const firefox of [false, true]) {
  test((firefox ? 'Firefox' : 'Chrome') + ' rotates only unmatched pages across restarts and permission changes', async () => {
    const {api, send, restart, tab} = setup(firefox);
    api.config.groups.reading.canvas = 'site';
    api.config.groups.reading.audio = 'group';
    api.fallback = 'reading';
    api.domainLists = [{name:'test.list', group:'reading', text:'+.listed.test'}];
    const state = () => send('status', {tabId:1});
    const setSchedule = value => {
      api.fallbackRotation = value;
      api.storage.onChanged.fire({fallbackRotation:{}}, 'local');
    };
    tab.url = 'https://unknown.test/';
    assert.equal((await state()).rotationDays, undefined);
    const original = api.registered.get('moe-default').js.join();
    const manual = api.registered.get('moe-0').js.join();
    setSchedule({days:3, start:1234567890});
    assert.equal((await state()).rotationDays, 3);
    const rotating = api.registered.get('moe-default').js.join();
    assert.notEqual(rotating, original);
    assert.match(rotating, /rotate-3-site-group/);
    assert.equal(api.registered.get('moe-0').js.join(), manual);
    const list = [...api.registered.values()].find(s => s.id.startsWith('moe-list-'));
    assert.equal(list.js.join(), original);
    assert.ok(api.registered.get('moe-default').excludeMatches.includes('*://*.listed.test/*'));
    tab.url = 'https://listed.test/';
    assert.equal((await state()).rotationDays, undefined);
    tab.url = 'https://unknown.test/';
    restart();
    assert.equal((await state()).rotationDays, 3);
    assert.equal(api.registered.get('moe-default').js.join(), rotating);
    api.hosts = false;
    assert.equal((await send('refresh', {tabId:1})).rotationDays, undefined);
    assert.ok(!api.registered.has('moe-default'));
    api.hosts = true;
    await send('refresh');
    assert.equal(api.registered.get('moe-default').js.join(), rotating);
    setSchedule(null);
    assert.equal((await send('refresh', {tabId:1})).rotationDays, undefined);
    assert.equal(api.registered.get('moe-default').js.join(), original);
  });
}

for (const firefox of [false, true]) {
  test((firefox ? 'Firefox' : 'Chrome') + ' custom groups work for manual, list and default scopes', async () => {
    const {api, send, restart, tab} = setup(firefox);
    const work = 'g_' + 'a'.repeat(32), video = 'g_' + 'b'.repeat(32);
    api.config.groups[work] = {...api.config.groups.personal, name:'工作', cpu:'4', canvas:'group'};
    api.config.groups[video] = {...api.config.groups.personal, name:'视频', cpu:'8', canvas:'group'};
    api.config.rules[0].group = work;
    api.domainLists = [{name:'test.list', group:video, text:'+.listed.test'}];
    api.fallback = work;
    api.fallbackRotation = {days:7, start:1234567890};
    const status = () => send('status', {tabId:1});
    assert.equal((await status()).protection, 'normal');
    assert.ok(api.registered.get('moe-0').js.includes('profiles/cpu-4.js'));
    const manual = api.registered.get('moe-0').js.join();
    tab.url = 'https://listed.test/';
    assert.equal((await status()).list.group, video);
    const list = [...api.registered.values()].find(s => s.id.startsWith('moe-list-'));
    assert.ok(list.js.includes('profiles/cpu-8.js'));
    tab.url = 'https://unlisted.test/';
    api.config.groups[work].name = '改名';
    api.storage.onChanged.fire({config:{}}, 'local');
    assert.equal((await status()).fallback, work);
    restart();
    assert.equal((await status()).rotationDays, 7);
    assert.equal(api.registered.get('moe-0').js.join(), manual);
  });
}

for (const firefox of [false, true]) {
  test((firefox ? 'Firefox' : 'Chrome') + ' applies one exit to selected groups and an independent default', async () => {
    const {api, tab, send, restart} = setup(firefox);
    const custom = 'g_' + 'b'.repeat(32);
    api.config.groups[custom] = {...api.config.groups.personal, name:'Custom', timezone:'Asia/Tokyo'};
    api.config.groups.personal.timezone = 'Asia/Shanghai';
    api.config.rules.push({host:'fixed.test', match:'exact', group:'reading', timezone:'Europe/London'},
      {host:'native.test', match:'exact', group:'reading', timezone:''},
      {host:'personal.test', match:'exact', group:'personal'});
    api.domainLists = [{name:'listed.list', group:custom, text:'+.listed.test'}];
    api.exitZone = {groups:['reading',custom],fallback:true, url:'https://exit.example/zone',zone:'Pacific/Auckland'};
    api.fallback = 'strict';
    const status = host => {
      tab.url = 'https://' + host + '/';
      return send('refresh', {tabId: 1});
    };
    for (const host of ['fresh.test','a.example.org','listed.test']) {
      assert.equal((await status(host)).exitTimezone, 'Pacific/Auckland');
    }
    for (const host of ['fixed.test','native.test','personal.test']) {
      assert.equal((await status(host)).exitTimezone, undefined);
    }
    assert.ok(api.registered.get('moe-1').js.includes('profiles/timezone-Europe_London.js'));
    assert.ok(!api.registered.get('moe-2').js.some(file => /timezone-|zone-/.test(file)));
    assert.ok(api.registered.get('moe-3').js.includes('profiles/timezone-Asia_Shanghai.js'));
    const root = () => [...api.registered.values()].find(s => s.matches.includes('https://*/*'));
    assert.ok(root().js.includes('profiles/zone-Pacific_Auckland.js'));
    assert.ok(root().js.includes('profiles/workers-block.js'));
    restart();
    assert.equal((await status('fresh.test')).exitTimezone, 'Pacific/Auckland');
    api.fallback = 'personal';
    assert.equal((await status('fresh.test')).exitTimezone, 'Pacific/Auckland');
    api.exitZone.fallback = false;
    assert.equal((await status('fresh.test')).exitTimezone, undefined);
    assert.ok(root().js.includes('profiles/timezone-Asia_Shanghai.js'));
    api.fallback = custom;
    assert.equal((await status('fresh.test')).exitTimezone, 'Pacific/Auckland');
    api.fallback = 'site';
    api.exitZone.groups.push('personal');
    assert.equal((await status('fresh.test')).exitTimezone, undefined);
    assert.ok(!root().js.some(file => /timezone-|zone-/.test(file)));
    api.exitZone = null;
    assert.equal((await status('listed.test')).exitTimezone, undefined);
    assert.ok([...api.registered.values()].some(s => s.js.includes('profiles/timezone-Asia_Tokyo.js')));
  });
}
