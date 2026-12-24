'use strict';

// The DNR redirect carries its destination in the private page's fragment.
// A user-selected startup page has no fragment and starts with a blank form.
// Never send either destination to the worker or write it to storage.
(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const $ = id => document.getElementById(id);
  const fragment = location.hash.slice(1);
  const form = $('launch'), input = $('address'), retry = $('retry');
  let busy = false;
  $('settings').onclick = () => chrome.runtime.openOptionsPage();

  function destination(value) {
    if (!/^https?:\/\//i.test(value)) throw Error();
    const url = new URL(value);
    if (url.username || url.password) throw Error();
    return url.href;
  }

  async function check(type, manualTarget) {
    if (busy) return;
    busy = true;
    form.hidden = retry.hidden = true;
    $('status').textContent = tr('正在核对站点保护…');
    $('hint').textContent = tr('检查完成前，请勿直接打开敏感网站。');
    try {
      if (window !== top) throw Error();
      const target = fragment ? destination(fragment) : manualTarget;
      const state = await chrome.runtime.sendMessage({type});
      // A DNR hold already matched a registered destination. Missing grants on
      // unrelated sites must not strand it. The blank launch page has no such
      // match, so it requires a fully ready configuration before proceeding.
      const ready = state?.protection === 'normal' && !state.fallbackPending;
      const matched = fragment && state?.protection === 'partial';
      if ((!ready && !matched) || state.error || state.recovered) {
        if (state?.protection === 'idle') $('hint').textContent = tr('请先在设置中启用站点保护。');
        else $('hint').textContent = tr('请检查网站权限和保护规则，再重新检查。');
        throw Error();
      }
      if (target) {
        location.replace(target);
        return;
      }
      $('status').textContent = tr('已配置的保护规则已就绪');
      $('hint').textContent = tr('仅已授权且命中保护规则的网站受相应保护。此页不会保存输入的网址，已打开的其他标签页不受此次检查影响。');
      form.hidden = false;
      input.focus();
    } catch {
      $('status').textContent = tr('未能确认站点保护，已暂停打开网页。');
      retry.hidden = false;
    } finally {
      busy = false;
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (form.hidden || fragment) return;
    $('error').hidden = true;
    let target;
    try { target = destination(input.value.trim()); }
    catch {
      $('error').textContent = tr('请输入以 https:// 或 http:// 开头的完整网址，不含账号和密码。');
      $('error').hidden = false;
      input.focus();
      return;
    }
    return check('refresh', target);
  };
  retry.onclick = () => check('refresh');
  check('status');
})();
