'use strict';

(() => {
  const {runtime} = globalThis.browser ?? chrome;
  const manifest = runtime.getManifest();
  const edition = manifest.browser_specific_settings?.gecko ? 'Firefox' : 'Chrome';
  const version = 'v' + manifest.version;
  const $ = id => document.getElementById(id);
  $('edition').textContent = edition + ' 版';
  $('version').textContent = version;
  $('install').textContent = edition === 'Firefox'
    ? '下载签名 XPI，在附加组件管理器中选择「从文件安装附加组件」。'
    : '使用 CRX 时，将同一签名的新版 CRX 拖入扩展管理页并确认更新。部分浏览器限制安装。使用解压版时，用新版 ZIP 内容替换原目录的文件，再点扩展卡片上的重新加载按钮。';
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(manifest.name + ' ' + version + ' · ' + edition);
      $('result').textContent = '已复制';
    } catch {
      $('result').textContent = '请手动选择版本号复制';
    }
  };
})();
