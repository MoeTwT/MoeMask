'use strict';

// Two session rules per tab. The allow rule skips our extra document CSP.
// The higher-priority rule restores identity, hint and worker restrictions.
// Neither matches subrequests, other tabs, or the site's own CSP.
globalThis.MoeLogin = (() => {
  const first = 4000000;
  const prefix = 'login:';
  const duration = 5 * 60 * 1000;
  const own = rule => rule.id >= first;
  function start(api, enqueue) {
    const dnr = api.declarativeNetRequest;
    const active = new Map();
    let initialized = false;

    async function close(id) {
      const entry = active.get(id);
      if (!entry) return;
      try {
        await dnr.updateSessionRules({removeRuleIds: [entry.base, entry.base + 1]});
      } catch (error) {
        // Do not strand an exception if the browser temporarily rejects cleanup.
        await api.alarms.create(prefix + id, {when: Date.now() + 30000});
        throw error;
      }
      active.delete(id);
      await api.alarms.clear(prefix + id);
    }

    // Recover a sleeping background worker from browser-owned session state.
    // Never persist a browsing URL, domain or login token to disk.
    async function recover() {
      for (const rule of (await dnr.getSessionRules()).filter(own)) {
        if (rule.action.type !== 'allow') continue;
        const id = rule.condition.tabIds[0];
        const origin = rule.condition.urlFilter.slice(1, -1);
        const alarm = await api.alarms.get(prefix + id);
        const until = alarm?.scheduledTime ?? 0;
        active.set(id, {origin, base: rule.id, until});
        const tab = await api.tabs.get(id).catch(() => null);
        if (until <= Date.now() || !tab?.url?.startsWith(origin + '/')) await close(id);
      }
      initialized = true;
    }
    enqueue(recover);

    async function open(id, origin, action) {
      if (!initialized) await recover();
      if (active.has(id) || !/^https?:\/\//.test(origin) || new URL(origin).origin !== origin) {
        throw Error('Invalid login scope');
      }
      const used = new Set(Array.from(active.values(), e => e.base));
      let base = first;
      while (used.has(base)) base += 2;
      const condition = {tabIds: [id], resourceTypes: ['main_frame'], urlFilter: '|' + origin + '/'};
      const addRules = [{id: base, priority: 8000, action: {type: 'allow'}, condition}];
      if (action) addRules.push({id: base + 1, priority: 8001, action, condition});
      const until = Date.now() + duration;
      await api.alarms.create(prefix + id, {when: until});
      try {
        await dnr.updateSessionRules({addRules});
        active.set(id, {origin, base, until});
      } catch (e) {
        await api.alarms.clear(prefix + id);
        throw e;
      }
    }
    api.alarms.onAlarm.addListener(alarm => {
      if (alarm.name.startsWith(prefix)) enqueue(async () => {
        const id = Number(alarm.name.slice(prefix.length));
        const entry = active.get(id);
        if (!entry) return;
        if (entry.until <= Date.now()) await close(id);
        else await api.alarms.create(prefix + id, {when: entry.until});
      });
    });
    api.tabs.onRemoved.addListener(id => {
      if (!initialized || active.has(id)) enqueue(() => close(id));
    });
    api.tabs.onUpdated.addListener((id, change, tab) => {
      if (initialized && !active.has(id)) return;
      if (change.url || change.status === 'loading') enqueue(async () => {
        const entry = active.get(id);
        if (entry && !(change.url ?? tab.url)?.startsWith(entry.origin + '/')) await close(id);
      });
    });
    async function reset() {
      for (const id of active.keys()) await close(id);
    }
    return {open, close, reset, get: id => active.get(id)};
  }
  return {start, own};
})();
