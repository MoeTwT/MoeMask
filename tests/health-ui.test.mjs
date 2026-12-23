import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

function popup() {
  function element() {
    return {
      dataset: {}, children: [], classList: {toggle() {}},
      append(...nodes) { this.children.push(...nodes); },
      setAttribute(name, value) { this[name] = String(value); },
    };
  }
  const ids = Object.fromEntries(['rtc', 'buildVersion', 'notice', 'protection', 'trackingState']
    .map(key => [key, element()]));
  const listeners = [];
  const event = {hasListener: fn => listeners.includes(fn), addListener: fn => listeners.push(fn)};
  const browser = {
    runtime: {getManifest: () => ({version: '0.3.0'})},
    permissions: {onAdded: {addListener() {}}, onRemoved: {addListener() {}}},
    privacy: {network: {webRTCIPHandlingPolicy: {onChange: event}}},
  };
  const context = {browser, document: {getElementById: id => ids[id], createElement: element}};
  vm.runInNewContext(readFileSync(new URL('../extension/common/ui.js', import.meta.url), 'utf8'), context);
  async function display(rtc, status = {}) {
    browser.runtime.sendMessage = async () => ({rtc, ...status});
    await context.MoeUI.sync();
  }
  const [header, control, hint, actual] = ids.rtc.children;
  return {ids, listeners, display, header, control, hint, actual};
}

test('partial WebRTC ownership identifies each setting and disables only the overridden preference', async () => {
  const {header, actual, control, display, listeners, hint} = popup();
  const state = {
    mode: 'off', canDisable: true, controlled: true, external: true, policy: 'proxy_only',
    policyLevel: 'controlled_by_other_extensions', peerLevel: 'controlled_by_this_extension', peerEnabled: false,
  };
  await display(state);
  await display(state);
  assert.equal(listeners.length, 1);
  assert.match(header.children[1].textContent, /外部控制/);
  assert.match(actual.textContent, /proxy_only（其他扩展）.*对等连接关闭（MoeMask）/);
  assert.equal(control.children[1].disabled, true);
  assert.equal(control.children[2].disabled, false);
  await display({level: 'permission_required', interrupted: true, mode: 'native'});
  assert.equal(actual.hidden, true);
  assert.match(hint.textContent, /未生效/);
  assert.equal(control.children[0]['aria-pressed'], 'false');
  assert.equal(control.children[1].disabled, false);
});

test('global profile status and tracking status remain separate on rollback and loss of host permission', async () => {
  const {ids, display} = popup();
  const rtc = {level: 'permission_required', mode: 'native'};
  await display(rtc, {recovered: true, protection: 'partial', tracking: {active: true, enabled: true}});
  assert.match(ids.protection.textContent, /恢复/);
  assert.match(ids.trackingState.textContent, /已启用/);
  await display(rtc, {protection: 'failed', tracking: {enabled: true, error: '未授权'}});
  assert.match(ids.protection.textContent, /失效/);
  assert.match(ids.trackingState.textContent, /需检查/);
  assert.equal(ids.notice.textContent, '未授权');
});
