'use strict';

if (typeof importScripts === 'function' && typeof location !== 'undefined') importScripts('i18n.js');
if (typeof importScripts === 'function') importScripts('psl.js', 'rules.js', 'compiled.js', 'lists.js', 'hints.js', 'isolation.js', 'profiles.js', 'tracking.js', 'navigation.js', 'exit-zone.js', 'login.js');
if (typeof importScripts === 'function' && globalThis.chrome?.runtime?.getURL) importScripts('accelerate.js');

(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const api = globalThis.browser ?? chrome;
  const rules = globalThis.MoeRules;
  const dnr = api.declarativeNetRequest;
  const limit = 'disable_non_proxied_udp';
  const ours = setting => setting?.levelOfControl === 'controlled_by_this_extension';
  let context, tracking, isolation, lastBadge;
  let navigation = MoeNavigation.settings();
  let queue = Promise.resolve();

  // Serialize reconciliations so a slow, stale update cannot win a later revocation.
  function enqueue(work) {
    const result = queue.then(work);
    queue = result.catch(() => {});
    return result;
  }

  const login = api.alarms && globalThis.MoeLogin?.start(api, enqueue);

  // Persistent registrations must survive a sleeping worker. Keep matching
  // entries in place while reconciling changes to other sites.
  async function registered() {
    return (await api.scripting.getRegisteredContentScripts()).filter(script => script.id.startsWith('moe-'));
  }

  async function syncScripts(scripts, verify = false) {
    const current = await registered();
    const wanted = new Map(scripts.map(script => [script.id, script]));
    const obsolete = [], updates = [];
    const same = (a = [], b = []) => a.length === b.length && a.every((v, i) => v === b[i]);
    function samePatterns(a = [], b = []) {
      if (a.length !== b.length) return false;
      const expected = new Set(b);
      return a.every(pattern => expected.has(pattern));
    }
    for (const old of current) {
      const next = wanted.get(old.id);
      if (next && old.persistAcrossSessions !== false && samePatterns(old.matches, next.matches)
          && samePatterns(old.excludeMatches, next.excludeMatches)
          && old.world === next.world && old.runAt === next.runAt && Boolean(old.allFrames) === next.allFrames
          && Boolean(old.matchOriginAsFallback) === Boolean(next.matchOriginAsFallback)) {
        if (!same(old.js, next.js)) {
          if (!api.scripting.updateContentScripts) {
            obsolete.push(old.id);
            continue;
          }
          // Pass the whole registration. With a js-only update Chrome can
          // reset MAIN-world flags and fail the subsequent readback.
          updates.push(next);
        }
        wanted.delete(old.id);
      } else {
        obsolete.push(old.id);
      }
    }
    if (verify && (obsolete.length || wanted.size || updates.length)) throw Error(tr('页面脚本校验失败'));
    if (obsolete.length || wanted.size) await setReady();
    if (updates.length) await api.scripting.updateContentScripts(updates);
    if (obsolete.length) await api.scripting.unregisterContentScripts({ids: obsolete});
    if (wanted.size) await api.scripting.registerContentScripts([...wanted.values()]);
    return obsolete.length || wanted.size || updates.length ? syncScripts(scripts, true) : current;
  }

  // Keep profile rules separate from tracker blocking, including during rollback.
  async function headers() {
    return (await dnr.getDynamicRules()).filter(rule => rule.id < MoeTracking.id);
  }

  function sameHeaders(current, wanted) {
    if (current.length !== wanted.length) return false;
    const actual = new Map(current.map(rule => [rule.id, rule]));
    // Browser APIs may reorder domains and resource types, or normalize header case.
    function signature(rule) {
      const c = rule.condition;
      const sorted = list => list?.slice().sort();
      const ops = list => list?.map(h => [h.header.toLowerCase(), h.operation, h.value]);
      return JSON.stringify([rule.priority ?? 1, rule.action.type, c.regexFilter, c.urlFilter,
        sorted(c.resourceTypes), sorted(c.excludedResourceTypes), sorted(c.requestDomains),
        sorted(c.requestMethods), rule.action.redirect?.regexSubstitution,
        ops(rule.action.requestHeaders), ops(rule.action.responseHeaders)]);
    }
    return wanted.every(rule => actual.has(rule.id) && signature(actual.get(rule.id)) === signature(rule));
  }

  // Startup reconciliation must leave per-tab login rules alone.
  const startupRules = async () => (await dnr.getSessionRules()).filter(r => !globalThis.MoeLogin?.own(r));
  async function setReady(ready = []) {
    if (!globalThis.MoeAccelerate) return;
    const old = await startupRules();
    if (sameHeaders(old, ready)) return;
    await dnr.updateSessionRules({removeRuleIds: old.map(r => r.id), addRules: ready});
    if (!sameHeaders(await startupRules(), ready)) throw Error(tr('启动规则校验失败'));
  }

  async function install(plan, progress) {
    progress.phase = tr('UA、语言及隐私请求规则');
    let current = await headers();
    if (!sameHeaders(current, plan.headers)) {
      if (plan.headers.length > dnr.MAX_NUMBER_OF_DYNAMIC_RULES ||
          plan.headers.filter(r => r.condition.regexFilter).length > dnr.MAX_NUMBER_OF_REGEX_RULES) {
        throw Error(tr('网络规则超限'));
      }
      await setReady();
      await login?.reset();
      // Updating DNR is atomic. If rejected, the old scripts are still untouched.
      await dnr.updateDynamicRules({removeRuleIds: current.map(r => r.id), addRules: plan.headers});
      current = await headers();
      if (!sameHeaders(current, plan.headers)) throw Error(tr('网络规则校验失败'));
    }
    progress.phase = tr('页面指纹');
    const scripts = await syncScripts(plan.scripts);
    progress.phase = tr('启动保护');
    if (globalThis.MoeAccelerate) await setReady(MoeReadyRules(plan.headers));
    return [current, scripts];
  }

  // Retain small references to authorized lists, not a second copy of their contents.
  async function references(items) {
    return Promise.all(items.map(async ({name, group, compiled, text}) => {
      const bytes = new TextEncoder().encode(compiled ?? text);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return {name, group, digest: btoa(String.fromCharCode(...new Uint8Array(digest)))};
    }));
  }

  async function prepare(config, domainLists, mode, zone = null, schedule = null) {
    // Preserve the user's fixed preference for export, rollback and disable.
    const effective = zone ? {...config, groups: {...config.groups}} : config;
    for (const [id, timezone] of Object.entries(zone?.groups ?? {})) {
      effective.groups[id] = {...config.groups[id], timezone};
    }
    const requested = rules.fallback(mode, config.groups);
    const fallback = requested && await api.permissions.contains({origins: MoeLists.all}) ? requested : null;
    const rotation = fallback && rules.canRotate(mode, config.groups) ? rules.rotation(schedule) : null;
    if (rotation) fallback.rotation = rotation;
    if (fallback && zone?.fallback) fallback.timezone = zone.fallback;
    const fallbackPending = Boolean(requested && !fallback);
    const granted = fallback ? config.rules.map(() => true) : await Promise.all(config.rules.map(rule =>
      api.permissions.contains({origins: rules.patterns(rule)})));
    let partial = fallbackPending || config.rules.some((rule, i) => rule.group !== 'native' && !granted[i]);
    const items = [];
    for (const item of MoeLists.validate(domainLists, context?.items, config.groups)) {
      if (fallback || await api.permissions.contains({origins: MoeLists.permissions(item)})) {
        items.push(item);
        granted.push(true);
      } else partial = true;
    }
    const enabled = fallback || items.length || config.rules.some(r => r.group !== 'native');
    const protection = partial ? 'partial' : enabled ? 'normal' : 'idle';
    const fallbackMode = fallback ? mode : null;
    // Display names do not affect the registration plan. Compare large validated
    // payloads directly instead of serializing them into another multi-MB string.
    const groups = Object.entries(config.groups).map(([id, {name, ...prefs}]) => [id, prefs]);
    const snapshot = JSON.stringify([groups, zone, rotation, config.rules, granted, protection, fallbackMode, fallbackPending,
      items.map(({name, group}) => [name, group])]);
    return {config, effective, zone, rotation, granted, items, snapshot, protection, fallback, fallbackMode, fallbackPending,
      resolve: rules.resolver(effective), indices: new Map(config.rules.map((rule, i) => [rule, i]))};
  }

  function samePayloads(items, previous) {
    return items.length === previous?.length && items.every((item, i) =>
      item.text === previous[i].text && item.compiled === previous[i].compiled);
  }

  // Chrome persists the union of positive match patterns. Keep its size small
  // for common large packs without waiting for any navigation events.
  async function compact(scripts) {
    if (!globalThis.MoeAccelerate || !scripts.some(s => s.id.startsWith('moe-list-') && s.matches.length >= 1000)) {
      return scripts;
    }
    if (!await api.permissions.contains({origins: MoeLists.all})) return scripts;
    const read = async file => {
      const response = await fetch(api.runtime.getURL('fast/' + file));
      if (!response.ok) throw Error(tr('域名索引读取失败'));
      return response.text();
    };
    const ids = JSON.parse(await read('ids.json'));
    const tables = await Promise.all(ids.map(async id => ({
      id, hosts: (await read(id + '.txt')).trim().split(' '),
    })));
    return MoeAccelerate(scripts, tables);
  }

  // Reuse only a previously verified plan, including the exact browser
  // readback. A missing script, changed preference, new build or revoked
  // permission falls back to the full compiler. Never store the host index.
  async function digest(values) {
    const bytes = new TextEncoder().encode(JSON.stringify(values));
    const hash = await crypto.subtle.digest('SHA-256', bytes);
    return btoa(String.fromCharCode(...new Uint8Array(hash)));
  }

  async function proof(input, active, installed, scripts) {
    installed.sort((a, b) => a.id - b.id);
    scripts.sort((a, b) => a.id.localeCompare(b.id));
    return digest([input, active, installed, scripts]);
  }

  async function activate(next, progress, refs, saved) {
    const {config, granted, items} = next;
    if (items.length) {
      const previous = context?.lists;
      const boundaries = JSON.stringify(config.rules.map(({host, match}) => [host, match]));
      const reusable = previous?.boundaries === boundaries && samePayloads(items, previous.items);
      next.lists = {...(reusable ? previous : MoeLists.index(config.rules, items)), boundaries, items};
    }
    const seeds = await MoeProfiles.deriveSeeds(config, granted, api.storage.local, items, next.fallback);
    const large = globalThis.MoeAccelerate && items.some(item => (item.lines?.length ?? item.text.split('\n', 1000).length) >= 1000);
    const startupURL = large ? api.runtime.getURL('startup.html') : null;
    const ua = globalThis.navigator?.userAgent ?? '';
    const input = large && await digest([api.runtime.getManifest().version, ua, next.snapshot, refs,
      [...seeds].sort(([a], [b]) => a.localeCompare(b))]);
    if (input && saved?.input === input && Array.isArray(saved.active)) {
      const [installed, scripts] = await Promise.all([headers(), registered()]);
      if (await proof(input, saved.active, installed, scripts) === saved.digest) {
        progress.phase = tr('启动保护');
        await setReady(MoeReadyRules(installed));
        next.active = saved.active;
        next.receipt = saved;
        return;
      }
    }
    const plan = MoeProfiles.plan(next.effective, granted, ua, seeds, next.lists, next.fallback, startupURL);
    plan.scripts = await compact(plan.scripts);
    const [installed, scripts] = await install(plan, progress);
    next.active = plan.active;
    if (input) next.receipt = {input, active: plan.active, digest: await proof(input, plan.active, installed, scripts)};
  }

  async function restore(verified) {
    // Re-read after failure: permissions or scope may have changed mid-update.
    const {config: saved, domainLists = [], fallback, exitZone} = await api.storage.local.get(['config', 'domainLists', 'fallback', 'exitZone']);
    const source = rules.validate(saved ?? rules.defaults());
    const old = rules.validate(verified.config);
    const key = rule => rule.match + ':' + rule.host;
    const prior = new Map(old.rules.map((rule, i) => [key(rule), verified.granted[i] && rule]));
    // Keep new exceptions as boundaries, never revive a deleted rule or a site set to native.
    old.rules = source.rules.map(({match, host, group}) =>
      (group !== 'native' && prior.get(key({match, host}))) || {match, host, group: 'native'});
    // Corrupt/replaced lists must not disable unrelated manual preferences.
    const candidates = Array.isArray(domainLists) ? domainLists.slice(0, 24).filter(item =>
      item && typeof (item.compiled ?? item.text) === 'string') : [];
    const refs = await references(candidates);
    const items = verified.refs.flatMap(({name, digest, group}) => {
      const index = refs.findIndex(item => item.name === name && item.digest === digest);
      return index < 0 ? [] : [{...candidates[index], group}];
    });
    // Do not re-enable global coverage after disabling it or over an unverified list.
    const restoreDefault = verified.fallback === fallback && Array.isArray(domainLists) &&
      domainLists.length === items.length && refs.every((ref, i) =>
        ref.name === items[i].name && ref.group === items[i].group);
    const requestedZone = globalThis.MoeExitZone?.effective(old, exitZone, fallback);
    // Never recover a deleted target, or an old override after opting out.
    const priorZone = verified.zone;
    const previousZone = requestedZone && priorZone?.groups &&
      JSON.stringify(Object.keys(priorZone.groups)) === JSON.stringify(Object.keys(requestedZone.groups)) &&
      Boolean(priorZone.fallback) === Boolean(requestedZone.fallback) &&
      Object.values(priorZone.groups).every(value => MoeExitZone.zones.includes(value)) &&
      (!priorZone.fallback || MoeExitZone.zones.includes(priorZone.fallback)) ? priorZone : requestedZone;
    const previous = await prepare(old, items, restoreDefault ? fallback : null, previousZone, verified.rotation);
    if (!previous.fallback && !previous.items.length && !old.rules.some((r, i) => r.group !== 'native' && previous.granted[i])) {
      throw Error(tr('无可恢复规则'));
    }
    const restoredRefs = await references(previous.items);
    await activate(previous, {}, restoredRefs);
    // Trim deleted scopes from the recovery record too, without overwriting
    // the requested settings or re-granting access to any host.
    await checkpoint(previous, restoredRefs, verified);
    return previous;
  }

  async function checkpoint({config, granted, fallbackMode, receipt, zone, rotation}, refs, verified) {
    const value = {config, granted, refs, fallback: fallbackMode};
    if (zone) value.zone = zone;
    if (rotation) value.rotation = rotation;
    if (receipt) value.receipt = receipt;
    if (JSON.stringify(verified) !== JSON.stringify(value)) {
      await api.storage.local.set({verifiedProfiles: value});
    }
  }

  async function load() {
    await globalThis.MoeI18n?.ready;
    let verified;
    const progress = {phase: tr('站点配置')};
    try {
      const data = await api.storage.local.get(['config', 'domainLists', 'verifiedProfiles', 'navigation', 'fallback', 'exitZone', 'fallbackRotation']);
      navigation = MoeNavigation.settings(data.navigation);
      verified = data.verifiedProfiles;
      const config = rules.validate(data.config ?? rules.defaults());
      const next = await prepare(config, data.domainLists ?? [], data.fallback,
        globalThis.MoeExitZone?.effective(config, data.exitZone, data.fallback), data.fallbackRotation);
      if (context?.snapshot === next.snapshot && !context.error && samePayloads(next.items, context.items)) {
        // Only labels may have changed. Keep the resolver and its rule identities together.
        for (const [id, group] of Object.entries(config.groups)) context.config.groups[id].name = group.name;
        return;
      }
      const refs = await references(next.items);
      await activate(next, progress, refs, verified?.receipt);
      progress.phase = tr('恢复记录');
      await checkpoint(next, refs, verified);
      context = next;
    } catch {
      const error = progress.phase + tr('加载失败。');
      try {
        if (!verified) throw Error();
        const previous = await restore(verified);
        context = {...previous, protection: 'partial', recovered: true,
          error: error + tr('已恢复仍获授权的旧偏好。请检查权限、规则数量并重新保存。')};
      } catch {
        const cleanup = await Promise.allSettled([syncScripts([]), setReady(), (async () => {
          const old = await headers();
          if (old.length) await dnr.updateDynamicRules({removeRuleIds: old.map(r => r.id)});
        })()]);
        const stale = cleanup.some(item => item.status === 'rejected');
        context = {config: rules.defaults(), granted: [], active: [], protection: 'failed',
          error: error + (stale ? tr('旧规则可能仍在生效，请停用扩展后重试。') :
            tr('站点保护已停用。请检查权限和规则数量。'))};
      }
    }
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

  async function apply(tab, cleanup = false, inspectOnly = false, forLogin = false) {
    const {config, granted, error} = context;
    const state = {fontApplied: false, languageReady: false, fingerprintReady: false, error};
    let font;
    let hostname;
    if (/^https?:\/\//.test(tab.url ?? '')) {
      const current = new URL(tab.url);
      hostname = current.hostname;
      const entry = login?.get(tab.id);
      if (entry?.origin === current.origin) state.loginUntil = entry.until;
      state.host = hostname;
      const listIndex = context.lists?.lookup(hostname.replace(/\.$/, ''));
      const item = context.lists?.items[listIndex];
      const candidate = item ? {group: item.group, match: 'list', host: hostname} : context.fallback;
      const choice = context.resolve?.(hostname, candidate);
      if (!choice?.rule) state.fallbackPending = Boolean(context.fallbackPending);
      if (choice?.rule && choice.group !== 'native') {
        const inherited = choice.rule === candidate;
        if (inherited && item) state.list = {group: item.group, name: MoeLists.displayName(item.name), host: hostname};
        if (inherited && !item) {
          state.fallback = context.fallbackMode;
          if (context.rotation) state.rotationDays = context.rotation.days;
        }
        const index = inherited ? config.rules.length + (listIndex ?? context.items.length) : context.indices.get(choice.rule);
        if (state.fallback || granted[index]) {
          if ((state.fallback && context.zone?.fallback) ||
              (context.zone?.groups[choice.group] && !Object.hasOwn(choice.rule, 'timezone'))) {
            state.exitTimezone = choice.timezone;
          }
          if (login && !error && (['same', 'block'].includes(choice.frames) || choice.resources)) {
            state.loginAvailable = true;
            if (forLogin) state.loginAction = MoeProfiles.loginHeaders(choice, globalThis.navigator?.userAgent ?? '');
          }
          font = choice.font;
          state.fingerprintReady = Boolean(context.active[index] && !error);
          if ((choice.ua || choice.os) && !rules.identity(choice.ua, choice.os, globalThis.navigator?.userAgent)) {
            state.error ||= tr('未能推断身份预设，请同时选择 UA 和系统。');
            state.fingerprintReady = false;
          }
          state.languageReady = Boolean(choice.language && !error);
        } else {
          state.error ||= tr('尚未授予此站点所需的访问权限。');
        }
      }
    }
    if (inspectOnly) return state;
    if (navigation.enabled && hostname && MoeNavigation.group(context, hostname)) {
      const [installed] = await api.scripting.executeScript({
        target: {tabId: tab.id, frameIds: [0]}, world: 'ISOLATED',
        func: MoeNavigation.install, args: [hostname, MoeNavigation.prompts()],
      }).catch(() => []);
      state.navigation = installed?.result ? tr('已启用跨组链接提醒') : tr('链接提醒未加载，请刷新网页。');
    } else if (cleanup) {
      await api.tabs.sendMessage(tab.id, {type: 'clearNavigation'}, {frameId: 0}).catch(() => {});
    }
    if (font) {
      try {
        const [result] = await api.scripting.executeScript({
          target: {tabId: tab.id, frameIds: [0]}, func: installFont, args: [hostname, font],
        });
        state.fontApplied = result?.result === true;
      } catch {
        state.error ||= tr('此页面无法应用字体，请检查权限或刷新网页。');
      }
    } else if (cleanup) {
      // A previously injected listener may still be reachable after host access is lost.
      await api.tabs.sendMessage(tab.id, {type: 'clearFont'}, {frameId: 0}).catch(() => {});
    }
    return state;
  }

  async function sync(tabId) {
    const previous = context, before = navigation;
    await load();
    if (previous === context && before.enabled === navigation.enabled && before.unknown === navigation.unknown) {
      if (Number.isInteger(tabId)) return apply(await api.tabs.get(tabId));
      return;
    }
    const tabs = await api.tabs.query({});
    const states = await Promise.all(tabs.map(tab => apply(tab, true)));
    return states[tabs.findIndex(t => t.id === tabId)];
  }

  async function rtc(mode) {
    const {rtcIntent} = await api.storage.local.get('rtcIntent');
    const permission = await api.permissions.contains({permissions: ['privacy']});
    const network = permission && api.privacy?.network;
    const policy = network?.webRTCIPHandlingPolicy;
    const peer = network?.peerConnectionEnabled;
    if (!policy) {
      if (mode) throw new Error(tr('请先授权扩展管理隐私设置。'));
      return {mode: 'native', controlled: false, policy: '', level: 'permission_required',
        external: false, interrupted: Boolean(rtcIntent && rtcIntent !== 'native'), peerEnabled: null,
        canDisable: typeof api.runtime.getBrowserInfo === 'function'};
    }
    watchRTC();
    if (mode) {
      if (!['native', 'off', 'limit'].includes(mode)) throw new Error(tr('未知的 WebRTC 模式。'));
      if (mode !== 'native') {
        const target = mode === 'off' ? peer : policy;
        if (!target) throw new Error(tr('此浏览器不支持关闭对等连接。'));
        const setting = await target.get({});
        if (!ours(setting) && setting.levelOfControl !== 'controllable_by_this_extension') {
          throw new Error(tr('此设置由其他扩展或浏览器策略控制。'));
        }
        if (mode === 'limit' && setting.value === 'proxy_only') {
          throw new Error(tr('当前浏览器已限制为仅代理，保留更严格的设置。'));
        }
        const value = mode === 'off' ? false : limit;
        await target.set({value});
        const applied = await target.get({});
        if (!ours(applied) || applied.value !== value) throw new Error(tr('浏览器未接受 WebRTC 设置。'));
      }
      // clear removes this extension's preference, including a hidden lower-priority value.
      if (mode !== 'limit') await policy.clear({});
      if (peer && mode !== 'off') await peer.clear({});
    }
    const [p, c] = await Promise.all([policy.get({}), peer?.get({})]);
    const off = ours(c) && c.value === false;
    const effective = off ? 'off' : ours(p) && p.value === limit ? 'limit' : 'native';
    if (mode && (effective !== mode || (ours(p) && ours(c)))) {
      throw new Error(tr('设置未完全生效，请检查浏览器权限后重试。'));
    }
    if (mode || (!rtcIntent && effective !== 'native')) {
      await api.storage.local.set({rtcIntent: effective});
    }
    const levels = [p.levelOfControl, c?.levelOfControl];
    const external = levels.find(level => ['controlled_by_other_extensions', 'not_controllable'].includes(level));
    return {
      mode: effective, external: Boolean(external), policyLevel: p.levelOfControl,
      peerLevel: c?.levelOfControl, peerEnabled: c?.value ?? null,
      interrupted: Boolean(!mode && rtcIntent && rtcIntent !== 'native' && rtcIntent !== effective),
      controlled: ours(p) || ours(c), canDisable: Boolean(peer),
      level: external || (off ? c.levelOfControl : p.levelOfControl), policy: p.value,
    };
  }

  // The badge summarizes extension registrations globally, not the active site's traffic.
  async function badge(state, refresh) {
    // Tracker rules have their own ID range. Profile installs never change them.
    // Check on startup, edits, permission changes and explicit refresh, not each popup.
    if (refresh || !tracking || tracking.error) tracking = await MoeTracking.sync(api);
    if (refresh || !isolation) isolation = await MoeIsolation.sync(api, context);
    state.tracking = tracking;
    state.isolation = isolation;
    let protection = context?.protection ?? 'failed';
    if (protection === 'idle' && (state.rtc.controlled || state.tracking.active || isolation.active)) protection = 'normal';
    if (protection !== 'failed' &&
        (state.tracking.error || isolation.error || state.rtc.interrupted || state.rtc.external || state.rtc.level === 'unavailable')) protection = 'partial';
    state.protection = protection;
    state.recovered = Boolean(context?.recovered);
    const [text, color, title] = {
      idle: ['', '#666666', tr('未启用保护规则')],
      normal: ['OK', '#167455', tr('已配置的保护规则已就绪')],
      partial: ['!', '#9b5700', tr('部分保护需检查')],
      failed: ['×', '#b62236', tr('站点保护加载失败')],
    }[protection];
    if (!api.action || lastBadge === protection) return;
    const results = await Promise.allSettled([
      api.action.setBadgeText({text}), api.action.setBadgeBackgroundColor({color}),
      api.action.setTitle({title: 'MoeMask · ' + title}),
    ]);
    lastBadge = results.every(r => r.status === 'fulfilled') ? protection : null;
  }

  async function respond(message) {
    const state = {fontApplied: false, languageReady: false, fingerprintReady: false};
    try {
      if (message.type === 'refresh') Object.assign(state, await sync(message.tabId));
      else {
        if (!context) await load();
        if (Number.isInteger(message.tabId)) {
          Object.assign(state, await apply(await api.tabs.get(message.tabId), false, message.inspectOnly === true));
        }
      }
      state.error ||= context?.error;
    } catch {
      state.error = tr('无法同步当前页面，请刷新后重试。');
    }
    try {
      state.rtc = await rtc(message.type === 'setRTC' ? message.mode : undefined);
    } catch (e) {
      state.error = tr('WebRTC 设置失败。') + e.message;
      state.rtc = await rtc().catch(() => ({
        mode: 'native', controlled: false, canDisable: false, level: 'unavailable', policy: '',
      }));
    }
    if (!state.host) state.fallbackPending = Boolean(context?.fallbackPending);
    await badge(state, message.type === 'refresh' || message.trackingChanged);
    return state;
  }

  async function setLogin({tabId, origin, enable}) {
    if (!login || !Number.isInteger(tabId) || typeof enable !== 'boolean') return false;
    if (enable && !context) await load();
    const tab = await api.tabs.get(tabId);
    const matches = t => t.active && t.url?.startsWith(origin + '/') && !t.pendingUrl;
    if (!matches(tab)) return false;
    if (enable) {
      const state = await apply(tab, false, true, true);
      if (state.error || !state.loginAvailable) return false;
      await login.open(tabId, origin, state.loginAction);
    } else {
      const entry = login.get(tabId);
      if (entry && entry.origin !== origin) return false;
      await login.close(tabId);
    }
    try {
      if (!matches(await api.tabs.get(tabId))) throw Error('Tab changed');
      await api.tabs.reload(tabId);
      return true;
    } catch {
      if (enable) await login.close(tabId);
      return false;
    }
  }

  api.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== api.runtime.id) return;
    if (message.type === 'setLogin' && sender.url === api.runtime.getURL('popup.html')) {
      enqueue(() => setLogin(message)).then(reply, () => reply(false));
      return true;
    }
    if (message.type === 'linkCheck' && sender.tab && sender.frameId === 0 &&
        /^https?:\/\//.test(sender.url) && typeof message.host === 'string' && message.host.length <= 254) {
      enqueue(async () => {
        if (!context) await load();
        return MoeNavigation.decision(context, navigation, new URL(sender.url).hostname, message.host);
      }).then(reply, () => reply('unknown'));
      return true;
    }
    if (message.type === 'resumeFont' && sender.tab && sender.frameId === 0) {
      enqueue(async () => {
        if (!context) await respond({type: 'status'});
        await apply(await api.tabs.get(sender.tab.id));
      });
      return;
    }
    if (sender.tab && !sender.url?.startsWith(api.runtime.getURL(''))) return;
    if (!['status', 'refresh', 'setRTC'].includes(message.type)) return;
    enqueue(() => respond(message)).then(reply);
    return true;
  });
  const refresh = () => { enqueue(() => respond({type: 'refresh'})); };
  const changedRTC = () => { enqueue(() => respond({type: 'status'})); };
  function watchRTC() {
    const network = api.privacy?.network;
    for (const setting of [network?.webRTCIPHandlingPolicy, network?.peerConnectionEnabled]) {
      const event = setting?.onChange;
      if (event && !event.hasListener?.(changedRTC)) event.addListener(changedRTC);
    }
  }
  watchRTC();
  if (api.alarms) MoeExitZone.start(api, () => enqueue(async () => {
    await respond({type: 'refresh'});
    if (context?.error) throw Error(tr('时区应用失败'));
  }));
  api.runtime.onInstalled.addListener(refresh);
  api.runtime.onStartup.addListener(refresh);
  api.permissions.onAdded.addListener(refresh);
  api.permissions.onRemoved.addListener(refresh);
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.uiLanguage && globalThis.MoeI18n) {
      lastBadge = null;
      enqueue(async () => {
        await MoeI18n.load(changes.uiLanguage.newValue);
        await respond({type:'status'});
      });
    }
    if (changes.config || changes.domainLists || changes.navigation || changes.fallback || changes.fallbackRotation) refresh();
    else if (changes.tracking || changes.groupIsolation) enqueue(() => respond({type: 'status', trackingChanged: true}));
  });
  api.tabs.onUpdated.addListener((id, change, tab) => {
    if (change.status !== 'complete' || !/^https?:\/\//.test(tab.url ?? '')) return;
    enqueue(async () => {
      if (!context) await respond({type: 'status'});
      await apply(tab);
    });
  });
})();
