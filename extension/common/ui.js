'use strict';

globalThis.MoeUI = (() => {
  const api = globalThis.browser ?? chrome;
  const $ = id => document.getElementById(id);

  function node(tag, label, style) {
    const element = document.createElement(tag);
    if (label) element.textContent = label;
    if (style) element.className = style;
    return element;
  }

  function notice(message, error = false, target = $('notice')) {
    target.hidden = !message;
    target.textContent = message || '';
    target.classList.toggle('error', error);
  }

  async function run(work, target) {
    try {
      await work();
    } catch (error) {
      notice(error.message, true, target);
    }
  }

  async function read() {
    const {config} = await api.storage.local.get('config');
    return MoeRules.validate(config ?? MoeRules.defaults());
  }

  async function save(previous, updated) {
    const config = MoeRules.validate(updated);
    if (JSON.stringify(await read()) !== JSON.stringify(previous)) {
      throw new Error('设置已在其他页面更新。请刷新后重试。');
    }
    await api.storage.local.set({config});
  }

  function grant(rule) {
    if (rule.group === 'native') return true;
    return api.permissions.request({origins: MoeRules.patterns(rule)});
  }

  function hasPermission(rule) {
    if (!rule || rule.group === 'native') return true;
    return api.permissions.contains({origins: MoeRules.patterns(rule)});
  }

  function ruleName(rule) {
    return rule.match === 'domain' ? rule.host + ' 及所有子域' :
      (rule.match === 'exact' ? '' : '*.') + rule.host;
  }

  const fingerprintLabels = {
    ua: '浏览器标识', os: '操作系统', screen: '屏幕分辨率', timezone: '显示时区',
    cpu: '逻辑处理器', memory: '设备内存', touch: '触控点数',
  };
  const fingerprintKeys = Object.keys(fingerprintLabels);
  const guardLabels = {
    hints: 'Client Hints', workers: '后台线程', frames: '嵌入页面', resources: '网络与脚本',
    canvas: 'Canvas', webgl: 'WebGL', audio: 'Web Audio',
  };
  const guardKeys = Object.keys(guardLabels);

  function hasOverrides(rule) {
    return ['font', 'language', ...fingerprintKeys, ...guardKeys].some(key => Object.hasOwn(rule, key));
  }

  function guardSummary(profile) {
    const linked = !profile.hints && MoeRules.linkedHints(profile, describe(profile).identity);
    const count = guardKeys.filter(key => profile[key]).length + (linked ? 1 : 0);
    if (linked && count === 1) return '设备提示联动';
    if (profile.resources === 'static') return '静态阅读';
    if (guardKeys.every(key => key === 'resources' || profile[key] === 'block')) return '严格保护';
    for (const mode of ['site', 'group']) {
      if (['canvas', 'webgl', 'audio'].every(key => profile[key] === mode)) {
        const extra = count > 3 ? ' + ' + (count - 3) + ' 项' : '';
        return MoeRules.protections.canvas[mode] + extra;
      }
    }
    return count ? '已选 ' + count + ' 项' : '原生';
  }

  // Infer the paired browser or OS for display only. Keep the saved selection intact.
  function describe(profile) {
    const identity = MoeRules.identity(profile.ua ?? '', profile.os ?? '', navigator.userAgent);
    const [ua, os] = identity?.key.split('-') ?? [];
    const values = {};
    for (const key of fingerprintKeys) {
      const selected = profile[key];
      const linked = key === 'ua' ? ua : key === 'os' ? os : null;
      const options = MoeRules.fingerprints[key];
      values[key] = selected ? options[selected] : linked ? options[linked] + '（联动）' : '原生';
    }
    return {identity, values, count: fingerprintKeys.filter(key => profile[key]).length};
  }

  $('buildVersion').textContent = 'v' + api.runtime.getManifest().version;
  $('buildVersion').title = '当前启用的版本';

  const rtc = $('rtc');
  const header = node('div', '', 'row');
  const control = node('div', '', 'switch');
  const status = node('span', '', 'badge');
  const hint = node('p');
  control.setAttribute('role', 'group');
  control.setAttribute('aria-label', 'WebRTC 全局设置');
  header.append(node('h2', 'WebRTC'), status);
  rtc.append(header, control, hint);
  const labels = {native: '浏览器管理', limit: '限制非代理 UDP', off: '关闭对等连接'};
  for (const [mode, label] of Object.entries(labels)) {
    const button = node('button', label);
    button.dataset.rtc = mode;
    button.disabled = true;
    button.hidden = mode === 'off';
    button.onclick = () => run(async () => {
      if (mode !== 'native' && !await api.permissions.request({permissions: ['privacy']})) {
        throw new Error('未获得隐私设置权限，WebRTC 保持原状。');
      }
      await sync('setRTC', undefined, mode);
    });
    control.append(button);
  }

  function showRTC(state) {
    for (const button of control.children) {
      button.hidden = button.dataset.rtc === 'off' && !state.canDisable;
      button.disabled = state.level === 'unavailable' ||
        (button.dataset.rtc === 'native' && state.level === 'permission_required');
      button.setAttribute('aria-pressed', button.dataset.rtc === state.mode);
    }
    const external = ['controlled_by_other_extensions', 'not_controllable'].includes(state.level);
    status.textContent = state.controlled ? '全局 · 已启用' : external ? '全局 · 外部控制' : '全局';
    status.title = state.policy || '';
    const notes = {
      native: '由浏览器管理。限制 UDP 仍允许其他连接。',
      limit: '已限制非代理 UDP，仍可能建立其他连接。',
      off: '已关闭网页对等连接，语音和视频通话可能无法使用。'
    };
    hint.textContent = state.level === 'unavailable' ? '无法读取当前设置。' :
      '影响所有网站。' + notes[state.mode];
  }

  async function sync(type = 'status', tabId, mode) {
    const state = await api.runtime.sendMessage({type, tabId, mode});
    if (!state?.rtc) throw new Error('无法读取扩展状态，请重新打开页面。');
    showRTC(state.rtc);
    notice(state.error, Boolean(state.error));
    return state;
  }

  return {api, $, node, notice, run, read, save, grant, hasPermission, ruleName, sync,
    fingerprintLabels, fingerprintKeys, guardLabels, guardKeys, guardSummary, hasOverrides, describe};
})();
