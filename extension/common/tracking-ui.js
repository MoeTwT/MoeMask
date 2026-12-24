'use strict';

(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {api, $} = MoeUI;
  const toggle = $('toggleTracking'), save = $('saveTracking'), badge = $('trackingState');
  const targets = $('trackingTargets'), exceptions = $('trackingExceptions');
  const scripts = $('trackingScripts'), frames = $('trackingFrames'), pairs = $('trackingPairs');
  const message = $('trackingMessage');
  $('trackingSummary').textContent = tr('内置名单 · ') + MoeTracking.builtins.length + tr(' 个域名');
  $('trackingHosts').textContent = MoeTracking.builtins.join(' · ');
  let config;
  let busy = false;

  function report(text, error = false) {
    message.textContent = text;
    message.classList.toggle('error', error);
  }

  async function read() {
    return MoeTracking.validate((await api.storage.local.get('tracking')).tracking);
  }

  async function render(reset = false, note = '') {
    const current = await read();
    const {tracking} = await api.runtime.sendMessage({type: 'status'});
    if (reset) {
      config = current;
      scripts.checked = config.scripts;
      frames.checked = config.frames;
      pairs.value = config.pairs.join('\n');
      targets.value = current.targets.join('\n');
      exceptions.value = current.exceptions.join('\n');
    }
    badge.textContent = tracking.error ? tr('需处理') : tracking.active ? tr('已开启') : tr('已关闭');
    badge.classList.toggle('warning', Boolean(tracking.error));
    toggle.textContent = current.enabled ? tr('关闭拦截') : tr('开启拦截');
    toggle.classList.toggle('primary', !current.enabled);
    toggle.disabled = save.disabled = busy;
    report(tracking.error || note, Boolean(tracking.error));
  }

  async function change(flip) {
    if (busy || !config) return;
    const lines = box => box.value.split(/\s+/).filter(Boolean);
    busy = toggle.disabled = save.disabled = true;
    try {
      // Disabling must always work, even if the editor contains an invalid host.
      const next = flip ? {...config, enabled: !config.enabled} :
        MoeTracking.validate({enabled: config.enabled, targets: lines(targets), exceptions: lines(exceptions),
          scripts: scripts.checked, frames: frames.checked, pairs: pairs.value.split('\n').filter(l => l.trim())});
      if (flip && next.enabled) {
        if (!MoeAccess.confirmAll()) return;
        if (!await api.permissions.request({origins: MoeTracking.origins})) {
          throw Error(tr('未获得网站权限，设置保持不变。'));
        }
      }
      if (JSON.stringify(config) !== JSON.stringify(await read())) throw Error(tr('其他页面已更改拦截设置，请刷新后重试。'));
      await api.storage.local.set({tracking: next});
      config = next;
      await api.runtime.sendMessage({type: 'refresh'});
      await render(!flip, flip ? tr('拦截设置已更新，请刷新相关页面。') : tr('拦截设置已保存，请刷新相关页面。'));
    } catch (error) {
      report(error.message, true);
    } finally {
      busy = toggle.disabled = save.disabled = false;
    }
  }

  toggle.onclick = () => change(true);
  save.onclick = () => change(false);
  const fail = () => report(tr('无法读取拦截状态，请刷新设置页。'), true);
  const update = () => { if (!busy) render().catch(fail); };
  api.permissions.onRemoved.addListener(update);
  api.permissions.onAdded.addListener(update);
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.tracking && !busy) render(true).catch(fail);
  });
  render(true).catch(fail);
})();
