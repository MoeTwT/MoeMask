'use strict';

if (typeof importScripts === 'function') importScripts('psl.js', 'rules.js', 'compiled.js', 'lists.js', 'hints.js', 'isolation.js', 'profiles.js');

(() => {
  const api = globalThis.browser ?? chrome;
  const rules = globalThis.MoeRules;
  const dnr = api.declarativeNetRequest;
  const limit = 'disable_non_proxied_udp';
  const ours = setting => setting?.levelOfControl === 'controlled_by_this_extension';
  let context;
  let queue = Promise.resolve();

  // Serialize reconciliations so a slow, stale update cannot win a later revocation.
  function enqueue(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  // Persistent registrations must survive a sleeping worker. Keep matching
  // entries in place while reconciling changes to other sites.
  async function syncScripts(scripts) {
    const current = (await api.scripting.getRegisteredContentScripts())
      .filter(script => script.id.startsWith('moe-'));
    const wanted = new Map(scripts.map(script => [script.id, script]));
    const obsolete = [];
    const same = (a = [], b = []) => a.length === b.length && a.every((v, i) => v === b[i]);
    function samePatterns(a = [], b = []) {
      if (a.length !== b.length) return false;
      const expected = new Set(b);
      return a.every(pattern => expected.has(pattern));
    }
    for (const old of current) {
      const next = wanted.get(old.id);
      if (next && same(old.js, next.js) && samePatterns(old.matches, next.matches)
          && samePatterns(old.excludeMatches, next.excludeMatches)
          && old.world === next.world && old.runAt === next.runAt && Boolean(old.allFrames) === next.allFrames
          && Boolean(old.matchOriginAsFallback) === Boolean(next.matchOriginAsFallback)) {
        wanted.delete(old.id);
      } else {
        obsolete.push(old.id);
      }
    }
    if (obsolete.length) await api.scripting.unregisterContentScripts({ids: obsolete});
    if (wanted.size) await api.scripting.registerContentScripts([...wanted.values()]);
  }

  async function load() {
    const {config: saved, domainLists = []} = await api.storage.local.get(['config', 'domainLists']);
    let config;
    let error;
    try {
      config = rules.validate(saved ?? rules.defaults());
    } catch {
      config = rules.defaults();
      error = '配置无效，已停用站点偏好。';
    }
    const granted = await Promise.all(config.rules.map(rule =>
      api.permissions.contains({origins: rules.patterns(rule)})));
    let lists = null, snapshot;
    let plan = {active: []};
    let phase = '页面指纹';
    try {
      const items = [];
      if (domainLists.length) {
        for (const item of MoeLists.validate(domainLists, context?.lists?.items)) {
          if (await api.permissions.contains({origins: MoeLists.permissions(item)})) {
            items.push(item);
            granted.push(true);
          }
        }
        // A storage notification and the UI refresh often arrive together.
        // Avoid registering or re-indexing an unchanged large set twice.
        snapshot = JSON.stringify([config, granted, items.map(({name, group, text, compiled}) =>
          [name, group, text, compiled])]);
        if (!error && context?.snapshot === snapshot && !context.error) return;
        // The lookup tables contain list positions, independent of profiles.
        // Reuse them only when the manual boundaries and ordered text match.
        const previous = context?.lists;
        const boundaries = JSON.stringify(config.rules.map(({host, match}) => [host, match]));
        const reusable = previous?.boundaries === boundaries && previous.items.length === items.length
          && items.every((item, i) => item.text === previous.items[i].text &&
            item.compiled === previous.items[i].compiled);
        lists = {...(reusable ? previous : MoeLists.index(config.rules, items)), boundaries, items};
      }
      const seeds = await MoeProfiles.deriveSeeds(config, granted, api.storage.local, items);
      plan = MoeProfiles.plan(config, granted, globalThis.navigator?.userAgent ?? '', seeds, lists);
      await syncScripts(plan.scripts);
      phase = 'UA、语言及隐私请求规则';
      const current = await dnr.getDynamicRules();
      if (current.length || plan.headers.length) {
        await dnr.updateDynamicRules({removeRuleIds: current.map(r => r.id), addRules: plan.headers});
      }
    } catch {
      // Registration and DNR are distinct APIs. Do not leave only one half of a
      // profile active when a browser rejects a rule or a quota is exhausted.
      error = phase + '加载失败，已停用指纹与网络规则。请检查权限和规则数量。';
      const cleanup = await Promise.allSettled([syncScripts([]), (async () => {
        const old = await dnr.getDynamicRules();
        if (old.length) await dnr.updateDynamicRules({removeRuleIds: old.map(r => r.id)});
      })()]);
      if (cleanup.some(item => item.status === 'rejected')) {
        error = '旧规则可能仍在生效，请停用扩展后重试。';
      }
    }
    context = {config, granted, lists, snapshot, error, active: plan.active};
  }

  // Executed in the top frame's isolated world. Never send the ruleset to the page.
  function installFont(host, family) {
    if (location.hostname !== host) return false;
    const runtime = (globalThis.browser ?? chrome).runtime;
    const key = '__moeMaskFont';
    const old = globalThis[key];
    if (old?.family === family && document.adoptedStyleSheets.includes(old.sheet)) return true;
    old?.clear();
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('body, p, li, article, h1, h2, h3, h4, h5, h6 { font-family: ' + family + ' !important; }');
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    function clear() {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(s => s !== sheet);
      runtime.onMessage.removeListener(receive);
      removeEventListener('pageshow', resume);
      delete globalThis[key];
    }
    function receive(message) {
      if (message.type === 'clearFont') clear();
    }
    function resume(event) {
      if (event.persisted) {
        clear();
        runtime.sendMessage({type: 'resumeFont'}).catch(() => {});
      }
    }
    runtime.onMessage.addListener(receive);
    addEventListener('pageshow', resume);
    globalThis[key] = {family, sheet, clear};
    return true;
  }

  async function apply(tab, cleanup = false) {
    const {config, granted, error} = context;
    const state = {fontApplied: false, languageReady: false, fingerprintReady: false, error};
    let font;
    let hostname;
    if (/^https?:\/\//.test(tab.url ?? '')) {
      hostname = new URL(tab.url).hostname;
      const listIndex = context.lists?.lookup(hostname.replace(/\.$/, ''));
      const item = context.lists?.items[listIndex];
      const fallback = item ? {group: item.group, match: 'list', host: hostname} : null;
      const choice = rules.resolve(config, hostname, fallback);
      if (choice.rule && choice.group !== 'native') {
        const fromList = choice.rule === fallback;
        if (fromList) state.list = {group: item.group, name: MoeLists.displayName(item.name), host: hostname};
        const index = fromList ? config.rules.length + listIndex : config.rules.indexOf(choice.rule);
        if (granted[index]) {
          font = choice.font;
          state.fingerprintReady = Boolean(context.active[index] && !error);
          if ((choice.ua || choice.os) && !rules.identity(choice.ua, choice.os, globalThis.navigator?.userAgent)) {
            state.error ||= '未能推断身份预设，请同时选择 UA 和系统。';
            state.fingerprintReady = false;
          }
          state.languageReady = Boolean(choice.language && !error);
        } else {
          state.error ||= '尚未授予此站点所需的访问权限。';
        }
      }
    }
    if (font) {
      try {
        const [result] = await api.scripting.executeScript({
          target: {tabId: tab.id, frameIds: [0]}, func: installFont, args: [hostname, font],
        });
        state.fontApplied = result?.result === true;
      } catch {
        state.error ||= '此页面无法应用字体，请检查权限或刷新网页。';
      }
    } else if (cleanup) {
      // A previously injected listener may still be reachable after host access is lost.
      await api.tabs.sendMessage(tab.id, {type: 'clearFont'}, {frameId: 0}).catch(() => {});
    }
    return state;
  }

  async function sync(tabId) {
    await load();
    const tabs = await api.tabs.query({});
    const states = await Promise.all(tabs.map(tab => apply(tab, true)));
    return states[tabs.findIndex(t => t.id === tabId)];
  }

  async function rtc(mode) {
    const permission = await api.permissions.contains({permissions: ['privacy']});
    const network = permission && api.privacy?.network;
    const policy = network?.webRTCIPHandlingPolicy;
    const peer = network?.peerConnectionEnabled;
    if (!policy) {
      if (mode) throw new Error('请先授权扩展管理隐私设置。');
      return {mode: 'native', controlled: false, policy: '', level: 'permission_required',
        canDisable: typeof api.runtime.getBrowserInfo === 'function'};
    }
    if (mode) {
      if (!['native', 'off', 'limit'].includes(mode)) throw new Error('未知的 WebRTC 模式。');
      if (mode !== 'native') {
        const target = mode === 'off' ? peer : policy;
        if (!target) throw new Error('此浏览器不支持关闭对等连接。');
        const setting = await target.get({});
        if (!ours(setting) && setting.levelOfControl !== 'controllable_by_this_extension') {
          throw new Error('此设置由其他扩展或浏览器策略控制。');
        }
        if (mode === 'limit' && setting.value === 'proxy_only') {
          throw new Error('当前浏览器已限制为仅代理，保留更严格的设置。');
        }
        const value = mode === 'off' ? false : limit;
        await target.set({value});
        const applied = await target.get({});
        if (!ours(applied) || applied.value !== value) throw new Error('浏览器未接受 WebRTC 设置。');
      }
      // clear removes this extension's preference, including a hidden lower-priority value.
      if (mode !== 'limit') await policy.clear({});
      if (peer && mode !== 'off') await peer.clear({});
    }
    const [p, c] = await Promise.all([policy.get({}), peer?.get({})]);
    const off = ours(c) && c.value === false;
    const effective = off ? 'off' : ours(p) && p.value === limit ? 'limit' : 'native';
    if (mode && (effective !== mode || (ours(p) && ours(c)))) {
      throw new Error('设置未完全生效，请检查浏览器权限后重试。');
    }
    return {
      mode: effective,
      controlled: ours(p) || ours(c), canDisable: Boolean(peer),
      level: off ? c.levelOfControl : p.levelOfControl, policy: p.value,
    };
  }

  async function respond(message) {
    const state = {fontApplied: false, languageReady: false, fingerprintReady: false};
    try {
      if (message.type === 'refresh') Object.assign(state, await sync(message.tabId));
      else if (Number.isInteger(message.tabId)) {
        if (!context) await load();
        Object.assign(state, await apply(await api.tabs.get(message.tabId)));
      }
      state.error ||= context?.error;
    } catch {
      state.error = '无法同步当前页面，请刷新后重试。';
    }
    try {
      state.rtc = await rtc(message.type === 'setRTC' ? message.mode : undefined);
    } catch (e) {
      state.error = 'WebRTC 设置失败。' + e.message;
      state.rtc = await rtc().catch(() => ({
        mode: 'native', controlled: false, canDisable: false, level: 'unavailable', policy: '',
      }));
    }
    return state;
  }

  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== api.runtime.id) return;
    if (message.type === 'resumeFont' && sender.tab && sender.frameId === 0) {
      enqueue(async () => {
        if (!context) await load();
        await apply(await api.tabs.get(sender.tab.id));
      });
      return;
    }
    if (sender.tab && !sender.url?.startsWith(api.runtime.getURL(''))) return;
    if (!['status', 'refresh', 'setRTC'].includes(message.type)) return;
    enqueue(() => respond(message)).then(reply);
    return true;
  });
  const refresh = () => { enqueue(() => sync()); };
  api.runtime.onInstalled.addListener(refresh);
  api.runtime.onStartup.addListener(refresh);
  api.permissions.onAdded.addListener(refresh);
  api.permissions.onRemoved.addListener(refresh);
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.config || changes.domainLists)) refresh();
  });
  api.tabs.onUpdated.addListener((id, change, tab) => {
    if (change.status !== 'complete' || !/^https?:\/\//.test(tab.url ?? '')) return;
    enqueue(async () => {
      if (!context) await load();
      await apply(tab);
    });
  });
})();
