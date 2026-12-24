import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import '../extension/common/exit-zone.js';
import '../extension/common/rules.js';
import '../extension/common/hints.js';
import '../extension/common/isolation.js';
import '../extension/common/profiles.js';

const settings = {group:'reading', url:'https://proxy.example/timezone'};
const configure = {type:'setExitZone', settings};
const check = {type:'checkExitZone'};
const source = readFileSync(new URL('../extension/common/exit-zone.js', import.meta.url), 'utf8');

function setup() {
  const data = {}, events = {}, calls = [], alarms = new Map();
  const event = name => ({addListener: f => { events[name] = f; }});
  const api = {
    storage:{local:{get:async () => structuredClone(data), remove:async k => { delete data[k]; },
      set:async input => Object.assign(data, structuredClone(input))}},
    runtime:{id:'test', getURL:s => 'moz-extension://test/' + s, onMessage:event('message'),
      onStartup:event('startup'), onInstalled:event('install')},
    alarms:{onAlarm:event('alarm'), create:async (id,s) => alarms.set(id,s), clear:async id => alarms.delete(id)},
    permissions:{contains:async ({origins}) => origins[0] === 'https://proxy.example/*' && !api.denied},
    response: () => new Response('Pacific/Auckland\n'), refreshes:0,
  };
  const context = vm.createContext({URL, AbortController, TextDecoder, setTimeout, clearTimeout,
    fetch(url, options) {
      calls.push({url, options});
      return api.response(options);
    }});
  vm.runInContext(source, context);
  context.MoeExitZone.start(api, async () => {
    api.refreshes++;
    if (api.failApply) throw Error('Script update failed');
  });
  const send = (msg, page='options.html') => new Promise(resolve => {
    if (!events.message(msg, {id:'test', url:api.runtime.getURL(page)}, resolve)) resolve(null);
  });
  return {api, data, events, calls, alarms, send};
}

test('endpoint and clock accept only HTTPS and packaged IANA zone names', () => {
  for (const url of ['http://example.org/', 'https://name:pass@example.org/', 'file:///etc/test',
    'https://example.org/zone?token=123', 'https://example.org/#token', 'https://example.org:1234']) {
    assert.throws(() => MoeExitZone.endpoint(url));
  }
  for (const invalid of ['US/Pacific\nAsia/Tokyo', '+03:00', 'Invalid', '../../evil', 'America/Fake',
    '{"timezone":"Asia/Tokyo"}', '<script>']) assert.throws(() => MoeExitZone.parse(invalid));
  assert.equal(MoeExitZone.parse(' Asia/Tokyo\n'), 'Asia/Tokyo');
  assert.equal(MoeExitZone.parse('Europe/Amsterdam'), 'Europe/Amsterdam');
  assert.equal(MoeExitZone.parse('Asia/Kathmandu'), new Intl.DateTimeFormat('en', {
    timeZone:'Asia/Kathmandu'}).resolvedOptions().timeZone);
});

test('explicit opt-in only, silent retries, change-only reconciliation and erase on disable', async () => {
  const {api, data, events, calls, alarms, send} = setup();
  await events.startup();
  await events.install();
  assert.equal(await send(configure,'popup.html'), null);
  assert.equal(await send(configure,'other.html'), null);
  assert.equal((await send(check)).ok, false);
  assert.equal(calls.length, 0);
  assert.equal((await send(configure)).ok, true);
  assert.equal(alarms.get('moemask-exit-zone').periodInMinutes, 5);
  const [{url, options}] = calls;
  assert.equal(url, settings.url);
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.redirect, 'error');
  assert.equal(options.cache, 'no-store');
  assert.equal(options.body, undefined);
  assert.equal(data.exitZone.zone, 'Pacific/Auckland');
  assert.ok(data.exitZone.checked);
  const before = api.refreshes;
  await send(check,'popup.html');
  assert.equal(api.refreshes, before);
  api.response = () => new Response('Europe/London');
  await events.startup();
  assert.equal(api.refreshes, before + 1);
  assert.equal(data.exitZone.zone, 'Europe/London');
  for (const body of ['x'.repeat(129), 'not a zone', '']) {
    api.response = () => new Response(body);
    assert.equal((await send(check)).ok, false);
    assert.equal(data.exitZone.zone, 'Europe/London');
    assert.ok(data.exitZone.failed);
  }
  const n = calls.length;
  api.denied = true;
  await send(check);
  assert.equal(calls.length, n);
  assert.ok((await send({type:'setExitZone',settings:null})).ok);
  assert.equal(alarms.size, 0);
  assert.equal(data.exitZone, undefined);
  assert.equal((await send(check)).ok, false);
  assert.equal(calls.length, n);
});

test('an alarm and manual check share one lookup, late responses cannot revive disabled mode', async () => {
  const {api, data, events, calls, send} = setup();
  await send(configure);
  let resolve;
  api.response = () => new Promise(r => { resolve = r; });
  events.alarm({name:'moemask-exit-zone'});
  const pending = send(check);
  await new Promise(r => setImmediate(r));
  assert.equal(calls.length, 2);
  await send({type:'setExitZone',settings:null});
  assert.equal(calls.at(-1).options.signal.aborted, true);
  resolve(new Response('Asia/Tokyo'));
  await pending;
  assert.equal(data.exitZone, undefined);
});

test('fallback uses fixed or UTC, preserves site overrides and never changes the other group', () => {
  const config = MoeRules.defaults();
  const effective = saved => MoeExitZone.effective(config, saved)?.value;
  assert.equal(effective(null), undefined);
  assert.equal(effective(settings), 'UTC');
  config.groups.personal.timezone = 'Asia/Shanghai';
  config.groups.reading.timezone = 'Asia/Tokyo';
  assert.equal(effective(settings), 'Asia/Tokyo');
  config.groups.reading.timezone = effective({...settings,zone:'Pacific/Auckland'});
  config.rules = [
    {match:'exact',host:'static.example', group:'personal'},
    {match:'exact',host:'override.example',group:'reading',timezone:'Europe/London'},
    {match:'exact',host:'native.example',group:'reading',timezone:''},
  ];
  const plan = MoeProfiles.plan(config,[true,true,true],'Chrome/159',new Map(),null,MoeRules.fallback('reading'));
  assert.deepEqual(plan.scripts.map(s=>s.js), [
    ['profiles/timezone-Asia_Shanghai.js'], ['profiles/timezone-Europe_London.js'],
    ['profiles/zone-Pacific_Auckland.js','profiles/zone-apply.js']]);
});


test('failed registration keeps the last usable time zone and retries on the next check', async () => {
  const {api, data, send} = setup();
  await send(configure);
  api.response = () => new Response('Europe/London');
  api.failApply = true;
  assert.ok((await send(check)).error);
  assert.equal(data.exitZone.zone, 'Pacific/Auckland');
  assert.equal(data.exitZone.failed, true);
  api.failApply = false;
  assert.ok((await send(check)).ok);
  assert.equal(data.exitZone.zone, 'Europe/London');
  assert.equal(data.exitZone.failed, false);
});
