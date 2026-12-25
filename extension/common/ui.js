'use strict';

globalThis.MoeUI = (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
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
      throw new Error(tr('设置已在其他页面更新。请刷新后重试。'));
    }
    // Import replaces site rules but not lists, default protection or exit detection.
    const removed = Object.keys(previous.groups).filter(id => !Object.hasOwn(config.groups, id));
    if (removed.length) {
      const local = await api.storage.local.get(['domainLists', 'fallback', 'exitZone']);
      for (const id of removed) {
        const used = MoeRules.groupUsage(id, {...local, config});
        if (used.length) throw Error(tr('请先在') + used.join(tr('、')) + tr('中替换分组「') + previous.groups[id].name + tr('」。'));
      }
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
    return rule.match === 'domain' ? rule.host + tr(' 及所有子域') :
      (rule.match === 'exact' ? '' : '*.') + rule.host;
  }

  const fingerprintLabels = {
    ua: tr('浏览器标识'), os: tr('操作系统'), screen: tr('屏幕分辨率'), timezone: tr('显示时区'),
    cpu: tr('逻辑处理器'), memory: tr('设备内存'), touch: tr('触控点数'),
  };
  const fingerprintKeys = Object.keys(fingerprintLabels);
  const guardLabels = {
    hints: 'Client Hints', workers: tr('后台线程'), frames: tr('嵌入页面'), resources: tr('网络与脚本'),
    localFonts: tr('字体指纹'), canvas: 'Canvas', webgl: 'WebGL', audio: 'Web Audio',
  };
  const guardKeys = Object.keys(guardLabels);

  function hasOverrides(rule) {
    return ['font', 'language', ...fingerprintKeys, ...guardKeys].some(key => Object.hasOwn(rule, key));
  }

  function guardSummary(profile) {
    const linked = !profile.hints && MoeRules.linkedHints(profile, describe(profile).identity);
    const count = guardKeys.filter(key => profile[key]).length + (linked ? 1 : 0);
    if (linked && count === 1) return tr('设备提示联动');
    if (profile.resources === 'static') return tr('静态阅读');
    if (guardKeys.every(key => key === 'resources' || profile[key] === 'block')) return tr('严格保护');
    for (const mode of ['site', 'group']) {
      if (['canvas', 'webgl', 'audio'].every(key => profile[key] === mode)) {
        const extra = count > 3 ? ' + ' + (count - 3) + tr(' 项') : '';
        return MoeRules.protections.canvas[mode] + extra;
      }
    }
    return count ? tr('已选 ') + count + tr(' 项') : tr('原生');
  }

  // Present the same effective identity as the network and page plan.
  function describe(profile) {
    const identity = MoeRules.identity(profile.ua ?? '', profile.os ?? '', navigator.userAgent);
    const [ua, os] = identity?.key.split('-') ?? [];
    const adjusted = Boolean(ua && profile.ua && ua !== profile.ua);
    const values = {};
    for (const key of fingerprintKeys) {
      const selected = profile[key];
      const linked = key === 'ua' ? ua : key === 'os' ? os : null;
      const options = MoeRules.fingerprints[key];
      if (key === 'ua' && adjusted) {
        values[key] = options[ua] + tr('（跟随内核）');
        continue;
      }
      values[key] = selected ? options[selected] : linked ? options[linked] + tr('（联动）') : tr('原生');
    }
    return {identity, values, adjusted, count: fingerprintKeys.filter(key => profile[key]).length};
  }

  $('buildVersion').textContent = 'v' + api.runtime.getManifest().version;
  $('buildVersion').title = tr('当前启用的版本');

  const rtc = $('rtc');
  const header = node('div', '', 'row');
  const control = node('div', '', 'switch');
  const status = node('span', '', 'badge');
  const hint = node('p');
  control.setAttribute('role', 'group');
  control.setAttribute('aria-label', tr('WebRTC 全局设置'));
  header.append(node('h2', 'WebRTC'), status);
  const actual = node('p');
  status.setAttribute('role', 'status');
  rtc.append(header, control, hint, actual);
  const labels = {native: tr('浏览器管理'), limit: tr('限制非代理 UDP'), off: tr('关闭对等连接')};
  for (const [mode, label] of Object.entries(labels)) {
    const button = node('button', label);
    button.dataset.rtc = mode;
    button.disabled = true;
    button.hidden = mode === 'off';
    button.onclick = () => run(async () => {
      if (mode !== 'native' && !await api.permissions.request({permissions: ['privacy']})) {
        throw new Error(tr('未获得隐私设置权限，WebRTC 保持原状。'));
      }
      await sync('setRTC', undefined, mode);
    });
    control.append(button);
  }

  const externalControl = level => ['controlled_by_other_extensions', 'not_controllable'].includes(level);
  const controlLabels = {
    controlled_by_this_extension: 'MoeMask',
    controllable_by_this_extension: tr('浏览器'),
    controlled_by_other_extensions: tr('其他扩展'),
    not_controllable: tr('浏览器策略'),
  };

  function showRTC(state) {
    const external = state.external || externalControl(state.level);
    const unavailable = state.level === 'unavailable';
    const unauthorized = state.level === 'permission_required';
    for (const button of control.children) {
      const mode = button.dataset.rtc;
      button.hidden = mode === 'off' && !state.canDisable;
      button.disabled = unavailable || (mode === 'native' ? unauthorized :
        externalControl(mode === 'off' ? state.peerLevel : state.policyLevel));
      button.setAttribute('aria-pressed', !unavailable && !unauthorized && mode === state.mode);
    }
    status.classList.toggle('warning', Boolean(external || unavailable || state.interrupted));
    status.textContent = tr('全局') + (external ? tr(' · 外部控制') : state.interrupted ? tr(' · 保护中断') :
      unavailable ? tr(' · 无法读取') : unauthorized ? tr(' · 未授权') : state.controlled ? tr(' · 已启用') : '');
    const notes = {
      native: tr('由浏览器管理。限制 UDP 仍允许其他连接。'),
      limit: tr('已限制非代理 UDP，仍可能建立其他连接。'),
      off: tr('已关闭网页对等连接，语音和视频通话可能无法使用。'),
    };
    hint.textContent = (state.interrupted ? tr('原 WebRTC 偏好未生效。') : '') +
      (unavailable ? tr('无法读取当前设置。') : unauthorized ? tr('启用限制时会申请隐私权限，当前策略未验证。') :
        external ? tr('其他扩展或浏览器策略管理部分设置。请核对实际值。') : tr('影响所有网站。') + notes[state.mode]);
    actual.hidden = unavailable || unauthorized;
    const owner = level => controlLabels[level] || tr('控制方未知');
    const policy = (state.policy || tr('未知')) + tr('（') + owner(state.policyLevel ?? state.level) + tr('）');
    const peer = state.peerEnabled == null ? '' :
      (state.peerEnabled ? tr(' · 对等连接开启') : tr(' · 对等连接关闭')) + tr('（') + owner(state.peerLevel) + tr('）');
    actual.textContent = actual.hidden ? '' : tr('IP 策略 ') + policy + peer;
  }

  function showStatus(state) {
    showRTC(state.rtc);
    const protection = $('protection');
    if (!protection) return;
    const labels = {normal: tr('全局规则正常'), partial: tr('部分保护生效'), failed: tr('保护失效'), idle: tr('无启用规则')};
    protection.textContent = state.recovered ? tr('已恢复上次规则') : labels[state.protection] || tr('状态未知');
    protection.classList.toggle('warning', !['normal', 'idle'].includes(state.protection) || Boolean(state.recovered));
    const tracking = $('trackingState');
    const info = state.tracking;
    tracking.hidden = !info;
    if (info) {
      const problem = Boolean(info.error || (info.enabled && !info.active));
      tracking.classList.toggle('warning', problem);
      tracking.textContent = tr('第三方拦截 · ') + (problem ? tr('需检查') : info.active ? tr('已启用') : tr('已关闭')) +
        (info.scripts ? tr(' · 脚本') : '') + (info.frames ? tr(' · 嵌入页') : '') +
        (state.isolation?.active ? tr(' · 跨组隔离') : '');
    }
  }

  // Refresh the control owner when another extension or policy takes over.
  // Leave any in-progress form and its notice alone.
  function updateControl() {
    api.runtime.sendMessage({type: 'status'}).then(showStatus).catch(() => {
      showRTC({level: 'unavailable'});
    });
  }
  function watchRTC() {
    const network = api.privacy?.network;
    for (const setting of [network?.webRTCIPHandlingPolicy, network?.peerConnectionEnabled]) {
      const change = setting?.onChange;
      if (change && !change.hasListener(updateControl)) change.addListener(updateControl);
    }
  }
  for (const event of [api.permissions.onAdded, api.permissions.onRemoved]) {
    event.addListener(change => {
      if (change.permissions?.includes('privacy')) {
        watchRTC();
        updateControl();
      }
    });
  }

  async function sync(type = 'status', tabId, mode) {
    const state = await api.runtime.sendMessage({type, tabId, mode});
    if (!state?.rtc) throw new Error(tr('无法读取扩展状态，请重新打开页面。'));
    showStatus(state);
    if (state.rtc.level !== 'permission_required') watchRTC();
    const message = state.error || state.tracking?.error || state.isolation?.error;
    notice(message, Boolean(message));
    return state;
  }

  return {api, $, node, notice, run, read, save, grant, hasPermission, ruleName, sync,
    fingerprintLabels, fingerprintKeys, guardLabels, guardKeys, guardSummary, hasOverrides, describe};
})();
