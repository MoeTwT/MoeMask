'use strict';

globalThis.MoeRequests = (() => {
  const permission = {permissions: ['webRequest']};
  const types = {
    main_frame: '主页面', sub_frame: '嵌入页面', script: '脚本', stylesheet: '样式表',
    image: '图片', imageset: '图片集', font: '字体', media: '媒体', xmlhttprequest: '接口请求',
    ping: '信标', beacon: '信标', object: '对象', csp_report: '安全报告', web_manifest: '应用清单',
  };

  function parse(url) {
    try {
      const value = new URL(url);
      return ['http:', 'https:'].includes(value.protocol) && value.hostname.length <= 254 ? value : null;
    } catch { return null; }
  }

  async function targetFor(api, tab) {
    if (!Number.isInteger(tab?.id) || tab.id < 0 || tab.discarded) return null;
    const url = parse(tab.url);
    if (!url || (tab.pendingUrl && parse(tab.pendingUrl)?.origin !== url.origin)) return null;
    const origins = [url.protocol + '//' + url.hostname + '/*'];
    if (!await api.permissions.contains({origins})) return null;
    return {id: tab.id, origin: url.origin};
  }

  // The analysis page owns every listener. No background worker, messaging or
  // storage. Never pass the event object to a timer or keep it in a closure.
  function observe(api, target, render, ended) {
    const counters = new Map();
    const subscriptions = [];
    const deadline = Date.now() + 120000;
    let timer, repaint, total = 0, running = true;

    function paint() {
      repaint = null;
      render([...counters.values()].sort((a, b) => b.count - a.count), total);
    }

    function stop(reason = '已停止分析。') {
      if (!running) return;
      running = false;
      clearTimeout(timer);
      clearTimeout(repaint);
      for (const [event, listener] of subscriptions) {
        try { event.removeListener(listener); } catch { /* Browser revoked access. */ }
      }
      if (repaint) paint();
      ended(reason);
    }

    function listen(event, listener, ...args) {
      event.addListener(listener, ...args);
      subscriptions.push([event, listener]);
    }

    function request({tabId, type, url}) {
      if (!running || tabId !== target.id) return;
      if (Date.now() >= deadline) return stop('已达到 2 分钟，分析自动停止。');
      const address = parse(url);
      if (type === 'main_frame' && address?.origin !== target.origin) return stop('页面来源改变，已停止分析。');
      if (!address) return;
      const host = address.hostname;
      const label = Object.hasOwn(types, type) ? types[type] : '其他';
      const key = host + '/' + label;
      if (!counters.has(key)) {
        if (counters.size >= 500) return stop('已达到 500 种组合，已停止分析。');
        counters.set(key, {host, type: label, count: 0});
      }
      counters.get(key).count++;
      total++;
      if (!repaint) repaint = setTimeout(paint, 250);
    }

    function updated(id, change, tab) {
      if (id !== target.id) return;
      // A navigation to an unauthorized page can omit the URL entirely.
      if (tab.discarded || parse(change.url ?? tab.url)?.origin !== target.origin ||
          (tab.pendingUrl && parse(tab.pendingUrl)?.origin !== target.origin)) {
        stop('页面已变更或不可用，已停止分析。');
      }
    }

    function removed(id) {
      if (id === target.id) stop('目标标签页已关闭或替换，已停止分析。');
    }

    function permissionsChanged(change) {
      if (change.origins?.length || change.permissions?.includes('webRequest')) {
        stop('权限已变化，已停止分析。请更新列表。');
      }
    }

    try {
      listen(api.tabs.onUpdated, updated);
      listen(api.tabs.onRemoved, removed);
      if (api.tabs.onReplaced) listen(api.tabs.onReplaced, (_, old) => removed(old));
      listen(api.permissions.onRemoved, permissionsChanged);
      // A delayed notification of our own webRequest grant is harmless.
      listen(api.permissions.onAdded, ({origins}) => permissionsChanged({origins}));
      listen(api.webRequest.onBeforeRequest, request, {tabId: target.id, urls: ['http://*/*', 'https://*/*']});
      timer = setTimeout(() => stop('已达到 2 分钟，分析自动停止。'), 120000);
      return stop;
    } catch (error) {
      stop('无法启动分析。');
      throw error;
    }
  }
  return Object.freeze({permission, targetFor, observe});
})();

if (typeof document !== 'undefined') (() => {
  const api = globalThis.browser ?? chrome;
  const {permission, targetFor, observe} = MoeRequests;
  const $ = id => document.getElementById(id);
  const targets = new Map();
  const requested = new URLSearchParams(location.search).get('tab');
  if (location.search) history.replaceState(null, '', location.pathname);
  let stop, busy = false, generation = 0;

  function status(text, error = false) {
    $('status').textContent = text;
    $('status').classList.toggle('error', error);
  }

  function controls() {
    $('target').disabled = $('refreshTabs').disabled = busy || !!stop;
    $('start').disabled = busy || !targets.has($('target').value);
    $('start').hidden = !!stop;
    $('clear').disabled = busy || !!stop || !$('rows').childElementCount;
    $('stop').hidden = !stop;
    $('revoke').disabled = busy;
  }

  function render(rows, total) {
    $('rows').replaceChildren(...rows.map(({host, type, count}) => {
      const row = document.createElement('tr');
      for (const value of [host, type, count]) {
        const cell = document.createElement('td');
        cell.textContent = value;
        row.append(cell);
      }
      return row;
    }));
    $('total').textContent = total.toLocaleString() + ' 次';
    $('empty').hidden = total > 0;
  }

  function reset() {
    render([], 0);
    controls();
    status(targets.has($('target').value) ? '准备就绪。开始后可切回目标网页，手动刷新或正常浏览。' :
      targets.size ? '请选择已授权的标签页。' : '未找到已授权的网页。可先在目标网页设置站点规则。');
  }

  async function load(preferred) {
    busy = true;
    targets.clear();
    controls();
    $('target').replaceChildren(new Option('请选择标签页', ''));
    try {
      const tabs = await api.tabs.query({currentWindow: true});
      for (const target of await Promise.all(tabs.map(tab => targetFor(api, tab)))) {
        if (!target) continue;
        targets.set(String(target.id), target);
        $('target').add(new Option(target.origin + ' · 标签页 ' + target.id, target.id));
      }
      if (targets.has(preferred)) $('target').value = preferred;
    } catch { targets.clear(); }
    busy = false;
    reset();
  }

  $('start').onclick = async () => {
    const target = targets.get($('target').value);
    if (!target || stop || busy) return;
    const token = ++generation;
    busy = true;
    controls();
    try {
      if (!await api.permissions.request(permission)) return status('未获得观察权限，未启动分析。', true);
      const current = await targetFor(api, await api.tabs.get(target.id));
      if (token !== generation) return;
      if (current?.origin !== target.origin) throw Error();
      render([], 0);
      stop = observe(api, target, render, reason => {
        stop = null;
        controls();
        status(reason);
      });
      status('正在分析 ' + target.origin + '。请切回目标网页，手动刷新或正常浏览。');
    } catch { status('标签页或权限不可用，请更新列表再试。', true); }
    finally { busy = false; controls(); }
  };
  $('stop').onclick = () => stop?.();
  $('clear').onclick = reset;
  $('target').onchange = reset;
  $('refreshTabs').onclick = () => load($('target').value);
  $('revoke').onclick = async () => {
    stop?.();
    busy = true;
    controls();
    try {
      await api.permissions.remove(permission);
      if (await api.permissions.contains(permission)) throw Error();
      status('已确认无请求观察权限。');
    } catch { status('无法确认是否收回权限，请检查浏览器扩展管理页。', true); }
    finally { busy = false; controls(); }
  };
  window.addEventListener('pagehide', () => {
    generation++;
    stop?.();
    reset();
  });
  load(requested);
})();
