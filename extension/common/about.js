'use strict';

(() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const {runtime, storage} = globalThis.browser ?? chrome;
  const manifest = runtime.getManifest();
  const firefox = Boolean(manifest.browser_specific_settings?.gecko);
  const edition = firefox ? 'Firefox' : 'Chrome';
  const signedChrome = !firefox && runtime.id === MoeUpdates.chromeID;
  const version = 'v' + manifest.version;
  const $ = id => document.getElementById(id);
  $('edition').textContent = edition + tr(' 版');
  $('version').textContent = version;
  $('updateMode').textContent = firefox
    ? tr('正式安装的签名 XPI 由 Firefox 自动更新。可在附加组件管理器中查看自动更新设置。临时扩展需手动更新。')
    : signedChrome
      ? tr('支持自托管更新的浏览器会自动获取新版签名 CRX。更新可能在关闭扩展页面或重启浏览器后生效。')
      : tr('当前扩展 ID 与官方签名版不同。解压版需要手动更新，可在这里检查 GitHub 发布的版本。');
  $('install').textContent = firefox
    ? tr('下载签名 XPI，在附加组件管理器中选择「从文件安装附加组件」。')
    : tr('使用 CRX 时，将同一签名的新版 CRX 拖入扩展管理页并确认更新。部分浏览器限制安装。使用解压版时，用新版 ZIP 内容替换原目录的文件，再点扩展卡片上的重新加载按钮。');
  const alerts = $('updateAlerts');
  storage.local.get('updateAlerts').then(data => {
    alerts.checked = data.updateAlerts === true;
    alerts.disabled = false;
  }).catch(() => { $('updateStatus').textContent = tr('无法读取新版提醒设置。'); });
  alerts.onchange = async () => {
    alerts.disabled = true;
    try {
      await storage.local.set({updateAlerts: alerts.checked});
    } catch {
      alerts.checked = !alerts.checked;
      $('updateStatus').textContent = tr('无法保存新版提醒设置。');
    } finally {
      alerts.disabled = false;
    }
  };
  $('checkUpdate').onclick = async () => {
    const status = $('updateStatus');
    $('checkUpdate').disabled = true;
    $('downloads').hidden = true;
    status.textContent = tr('正在检查 GitHub 上的签名版本…');
    try {
      const latest = await MoeUpdates.check(firefox);
      if (!MoeUpdates.newer(latest.version, manifest.version)) {
        status.textContent = latest.version === manifest.version ? tr('已是最新签名版本。') :
          tr('当前版本高于已发布的签名版本。');
        return;
      }
      $('signed').href = latest.link;
      $('signed').textContent = firefox ? tr('下载签名 XPI') : tr('下载签名 CRX');
      $('zip').hidden = firefox;
      $('zip').href = latest.zip;
      $('downloads').hidden = false;
      status.textContent = tr('发现新版本 v') + latest.version + tr('。');
      if (signedChrome && runtime.requestUpdateCheck) {
        // Some Chromium builds disable the updater and never call back.
        status.textContent += tr('已请求浏览器检查更新，也可手动安装。');
        runtime.requestUpdateCheck().catch(() => {});
      }
    } catch {
      status.textContent = tr('暂时无法确认版本。请稍后重试或查看下方的发布记录。');
    } finally {
      $('checkUpdate').disabled = false;
    }
  };
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(manifest.name + ' ' + version + ' · ' + edition);
      $('result').textContent = tr('已复制');
    } catch {
      $('result').textContent = tr('请手动选择版本号复制');
    }
  };
})();
