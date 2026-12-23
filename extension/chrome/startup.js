'use strict';

// A private extension document, never web-accessible. The destination stays
// in its fragment, out of network requests, extension storage and messages.
(() => {
  const retry = document.getElementById('retry');
  const status = document.getElementById('status');
  document.getElementById('settings').onclick = () => chrome.runtime.openOptionsPage();
  async function resume(type) {
    retry.hidden = true;
    status.textContent = '正在核对站点保护…';
    try {
      const target = new URL(location.hash.slice(1));
      if (window !== top || !['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
        throw Error();
      }
      const state = await chrome.runtime.sendMessage({type});
      if (!state || state.error || state.recovered || state.protection === 'failed') throw Error();
      location.replace(target.href);
    } catch {
      status.textContent = '未能确认站点保护，已暂停打开网页。';
      document.getElementById('hint').textContent = '请检查网站权限和规则，再重新检查。';
      retry.hidden = false;
    }
  }
  retry.onclick = () => resume('refresh');
  resume('status');
})();
