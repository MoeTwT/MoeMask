'use strict';

// Firefox requires contextualIdentities at install time and enabling it also
// changes browser preferences. Use the optional cookies permission to identify
// existing container tabs instead. No cookie values or tab titles are needed.
globalThis.MoeContainers = (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const access = {permissions: ['cookies']};

  function site(tab) {
    if (tab?.incognito || !Number.isInteger(tab?.id) || !Number.isInteger(tab.windowId)) return null;
    try {
      const url = new URL(tab.url);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      return {id: tab.id, windowId: tab.windowId, origin: url.origin};
    } catch {
      return null;
    }
  }

  async function choices(api, source) {
    if (!await api.permissions.contains(access)) return [];
    const tabs = (await api.tabs.query({currentWindow: true}))
      .filter(tab => !tab.hidden && !tab.incognito && tab.windowId === source.windowId)
      .sort((a, b) => a.index - b.index);
    const active = tabs.find(tab => tab.active);
    const current = site(active);
    if (!current || current.id !== source.id || current.origin !== source.origin) return [];

    const stores = new Map();
    tabs.forEach(({id, cookieStoreId}, i) => {
      if (!/^firefox-container-[1-9][0-9]*$/.test(cookieStoreId) ||
          cookieStoreId === active.cookieStoreId || stores.has(cookieStoreId)) return;
      stores.set(cookieStoreId, {id, cookieStoreId, position: i + 1});
    });
    return [...stores.values()];
  }

  async function open(api, source, selected) {
    // Reject stale choices after navigation, reorder, closure or permission loss.
    const fresh = await choices(api, source);
    const store = fresh.find(item => item.id === selected.id && item.position === selected.position &&
      item.cookieStoreId === selected.cookieStoreId);
    if (!store) return false;
    await api.tabs.create({active: true, windowId: source.windowId, url: source.origin + '/',
      cookieStoreId: store.cookieStoreId});
    return true;
  }

  async function mount({api, $, node}) {
    const root = $('containers');
    if (!root || !api.runtime.getManifest().browser_specific_settings?.gecko) return;
    const source = site((await api.tabs.query({active: true, currentWindow: true}))[0]);
    if (!source) return;

    const details = node('details', '', 'fingerprint');
    const grant = node('button', tr('启用容器选择'), 'link');
    const revoke = node('button', tr('撤回 Cookie 权限'), 'link');
    const controls = node('div', '', 'row');
    const select = node('select');
    select.setAttribute('aria-label', tr('目标容器'));
    const launch = node('button', tr('打开首页'), 'link');
    grant.hidden = revoke.hidden = controls.hidden = true;
    const status = node('p');
    status.setAttribute('role', 'status');
    const preview = node('p', tr('仅在新标签页打开 ') + source.origin + '/');
    preview.dir = 'ltr';
    details.append(node('summary', tr('在 Firefox 容器中打开')),
      node('p', tr('在 Firefox 设置中启用容器标签页，长按「+」打开目标容器，再回到本站选择。新标签页会沿用该容器的登录状态。容器不隔离网络出口或扩展规则。')),
      node('p', tr('仅列出本窗口中已打开的其他容器。需申请 Cookie 权限以识别容器编号，MoeMask 不读取或修改 Cookie 内容。')),
      preview, grant, controls, status);
    const field = node('label', tr('目标容器'));
    field.append(select);
    controls.append(field, launch);
    details.append(revoke);
    root.append(details);
    root.hidden = false;

    let stores = [];
    let busy = false;
    async function run(work) {
      if (busy) return;
      busy = true;
      for (const el of [grant, revoke, select, launch]) el.disabled = true;
      try {
        status.textContent = '';
        await work();
      } catch {
        status.textContent = tr('容器或权限不可用。请检查 Firefox 设置后重新打开扩展。');
      } finally {
        busy = false;
        for (const el of [grant, revoke, select]) el.disabled = false;
        launch.disabled = !select.value;
      }
    }

    async function render() {
      stores = [];
      const placeholder = node('option', tr('请选择容器'));
      placeholder.value = '';
      select.replaceChildren(placeholder);
      const allowed = await api.permissions.contains(access);
      grant.hidden = allowed;
      revoke.hidden = !allowed;
      controls.hidden = true;
      if (!allowed) return;
      stores = await choices(api, source);
      if (!stores.length) {
        status.textContent = tr('未找到其他容器。请在本窗口打开另一个容器的标签页后重试。');
        return;
      }
      for (const {cookieStoreId, position} of stores) {
        const option = node('option', tr('第 ') + position + tr(' 个可见标签页 · 容器 ') + cookieStoreId.split('-').pop());
        option.value = cookieStoreId;
        select.append(option);
      }
      controls.hidden = false;
    }

    details.ontoggle = () => { if (details.open) run(render); };
    grant.onclick = () => run(async () => {
      if (!await api.permissions.request(access)) {
        status.textContent = tr('未获得 Cookie 权限。');
        return;
      }
      await render();
    });
    revoke.onclick = () => run(async () => {
      await api.permissions.remove(access);
      await render();
      if (!revoke.hidden) status.textContent = tr('未能撤回权限，请在 Firefox 扩展管理中检查。');
    });
    select.onchange = () => { launch.disabled = !select.value; };
    launch.onclick = () => run(async () => {
      const selected = stores.find(item => item.cookieStoreId === select.value);
      if (selected && await open(api, source, selected)) return;
      await render();
      status.textContent = tr('页面、容器或权限已变化。请重新打开扩展并确认。');
    });
  }

  return Object.freeze({site, choices, open, mount});
})();

if (globalThis.MoeUI) MoeContainers.mount(MoeUI).catch(() => {
  // A tab may close while the popup opens. Keep this optional panel hidden.
});
