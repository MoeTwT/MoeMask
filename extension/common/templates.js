'use strict';

// A template is a one-time edit to the group form. It is never stored as a
// second source of truth, and it cannot grant permissions or change global settings.
globalThis.MoeTemplates = (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const media = {localFonts: '', canvas: 'site', webgl: 'site', audio: 'site'};
  const presets = Object.freeze({
    standard: Object.freeze({...media, hints: '', workers: '', frames: '', resources: ''}),
    enhanced: Object.freeze({...media, hints: 'block', workers: '', frames: 'same', resources: ''}),
    strict: Object.freeze({...media, localFonts: 'block', hints: 'block', workers: 'block', frames: 'block', resources: 'same'}),
  });
  const names = {standard: tr('标准'), enhanced: tr('增强'), strict: tr('严格')};
  const descriptions = {
    standard: tr('设备提示随指纹偏好联动。允许后台线程，按网址保护匹配的框架，沿用站点的网络策略。'),
    enhanced: tr('限制设备提示，仅允许同源框架。保留后台线程和站点的网络策略。第三方登录或视频可能失效。'),
    strict: tr('限制本地字体探测和设备提示，阻止新建后台线程和加载框架，仅允许同源连接。跨域脚本和图片仍可加载，已有线程仍可运行。登录、视频和在线编辑可能失效。'),
  };
  const controls = new Map();
  const pending = new Map();

  function install(id, fillGuard) {
    const {$, node} = MoeUI;
    const panel = node('details', '', 'fingerprint');
    panel.id = id + 'Templates';
    const heading = node('summary', tr('隐私模板'));
    const status = node('span');
    heading.append(status);
    const choices = node('div', '', 'switch');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', tr('预览隐私模板'));
    const preview = node('p');
    preview.setAttribute('aria-live', 'polite');
    const apply = node('button', '', 'link');
    apply.type = 'button';
    let selected;
    function select(key) {
      selected = key;
      for (const button of choices.children) {
        button.setAttribute('aria-pressed', String(button.dataset.template === key));
      }
      preview.textContent = descriptions[key];
      apply.textContent = tr('将「') + names[key] + tr('」填入本组');
    }
    for (const [key, title] of Object.entries(names)) {
      const button = node('button', title);
      button.type = 'button';
      button.dataset.template = key;
      button.onclick = () => select(key);
      choices.append(button);
    }
    apply.onclick = () => {
      if (!$(id + 'Name').value.trim()) {
        $(id + 'Name').focus();
        return;
      }
      fillGuard(id, presets[selected]);
      pending.set(id, selected);
      status.textContent = tr('已填入') + names[selected] + tr(' · 待保存');
      $('saveGroups').disabled = false;
    };
    panel.append(heading, choices,
      node('p', tr('三档都按网站固定 Canvas、WebGL 和音频读数，可能影响专业编辑。')),
      preview,
      node('p', tr('填入会替换本组「防止指纹读取」全部设置。单站覆盖、指纹偏好、WebRTC 和第三方拦截保持不变。请核对后点击「保存分组」。')),
      apply);
    $(id + 'Fingerprint').before(panel);
    controls.set(id, () => {
      status.textContent = tr('预览');
      select('standard');
    });
    reset(id);
  }

  function reset(id) {
    pending.delete(id);
    controls.get(id)?.();
  }

  function uninstall(id) {
    pending.delete(id);
    controls.delete(id);
  }

  function confirmSave() {
    if (!pending.size) return true;
    const labels = [...pending].map(([id, key]) => MoeUI.$(id + 'Name').value + ' · ' + names[key]);
    return confirm(tr('已使用模板编辑以下分组\n') + labels.join('\n') +
      tr('\n保存将采用表单当前值，影响所有继承这些设置的站点和规则集。确认保存分组吗？'));
  }

  return Object.freeze({presets, install, uninstall, reset, confirmSave});
})();
