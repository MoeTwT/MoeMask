'use strict';

(() => {
  const {runtime} = globalThis.browser ?? chrome;
  const manifest = runtime.getManifest();
  const firefox = Boolean(manifest.browser_specific_settings?.gecko);
  const edition = firefox ? 'Firefox' : 'Chrome';
  const signedChrome = !firefox && runtime.id === MoeUpdates.chromeID;
  const version = 'v' + manifest.version;
  const $ = id => document.getElementById(id);
  $('edition').textContent = edition + ' 版';
  $('version').textContent = version;
  $('updateMode').textContent = firefox
    ? '正式安装的签名 XPI 由 Firefox 自动更新。可在附加组件管理器中查看自动更新设置。临时扩展需手动更新。'
    : signedChrome
      ? '支持自托管更新的浏览器会自动获取新版签名 CRX。更新可能在关闭扩展页面或重启浏览器后生效。'
      : '当前扩展 ID 与官方签名版不同。解压版需要手动更新，可在这里检查 GitHub 发布的版本。';
  $('install').textContent = firefox
    ? '下载签名 XPI，在附加组件管理器中选择「从文件安装附加组件」。'
    : '使用 CRX 时，将同一签名的新版 CRX 拖入扩展管理页并确认更新。部分浏览器限制安装。使用解压版时，用新版 ZIP 内容替换原目录的文件，再点扩展卡片上的重新加载按钮。';
  $('checkUpdate').onclick = async () => {
    const status = $('updateStatus');
    $('checkUpdate').disabled = true;
    $('downloads').hidden = true;
    status.textContent = '正在检查 GitHub 上的签名版本…';
    try {
      const latest = await MoeUpdates.check(firefox);
      if (!MoeUpdates.newer(latest.version, manifest.version)) {
        status.textContent = latest.version === manifest.version ? '已是最新签名版本。' :
          '当前版本高于已发布的签名版本。';
        return;
      }
      $('signed').href = latest.link;
      $('signed').textContent = firefox ? '下载签名 XPI' : '下载签名 CRX';
      $('zip').hidden = firefox;
      $('zip').href = latest.zip;
      $('downloads').hidden = false;
      status.textContent = '发现新版本 v' + latest.version + '。';
      if (signedChrome && runtime.requestUpdateCheck) {
        const result = await runtime.requestUpdateCheck().catch(() => null);
        status.textContent += result?.status === 'update_available'
          ? '浏览器已检测到更新，请关闭扩展页面，稍后核对版本。'
          : '浏览器可能延后更新，也可手动安装。';
      }
    } catch {
      status.textContent = '暂时无法确认版本。请稍后重试或查看下方的发布记录。';
    } finally {
      $('checkUpdate').disabled = false;
    }
  };
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(manifest.name + ' ' + version + ' · ' + edition);
      $('result').textContent = '已复制';
    } catch {
      $('result').textContent = '请手动选择版本号复制';
    }
  };
})();
