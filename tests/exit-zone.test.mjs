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

function setup(data = {}) {
  const events = {}, calls = [], alarms = new Map();
  const event = name => ({addListener: f => { events[name] = f; }});
  const api = {
    storage:{local:{get:async () => structuredClone(data), remove:async k => { delete data[k]; },
      set:async input => Object.assign(data, structuredClone(input))}},
    runtime:{id:'test', getURL:s => 'moz-extension://test/' + s, onMessage:event('message'),
      onStartup:event('startup'), onInstalled:event('install')},
    alarms:{onAlarm:event('alarm'), create:async (id,s) => alarms.set(id,s), clear:async id => alarms.delete(id)},
    permissions:{contains:async ({origins}) => !api.denied &&
      origins.every(origin => api.grants.has(origin))},
    grants: new Set(['https://proxy.example/*']),
    response: () => new Response('Pacific/Auckland\n'), refreshes:0,
  };
  let now = Date.parse('2026-01-01T00:00:00Z');
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({MoeRules, Date:Clock, URL, AbortController, TextDecoder, setTimeout, clearTimeout,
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
  return {api, data, events, calls, alarms, send, tick(ms) { now += ms; }};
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
  const {api, data, events, calls, alarms, send, tick} = setup();
  await events.startup();
  await events.install();
  assert.equal(await send(configure,'popup.html'), null);
  assert.equal(await send(configure,'other.html'), null);
  assert.equal((await send(check)).ok, false);
  assert.equal(calls.length, 0);
  assert.equal((await send(configure)).ok, true);
  assert.equal(alarms.get('moemask-exit-zone').periodInMinutes, 30);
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
  await events.install();
  assert.equal(calls.length, 2);
  tick(1800000);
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
  const {api, data, events, calls, send, tick} = setup();
  await send(configure);
  tick(1800000);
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
  const effective = saved => MoeExitZone.effective(config, saved)?.groups.reading;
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

const backup = 'https://worker.example/zone';
const multiple = {type:'setExitZone', settings:{group:'reading', urls:[settings.url, backup]}};

test('accept legacy single-source settings and up to four distinct opted-in hosts', () => {
  assert.equal(MoeExitZone.standard, '');
  assert.deepEqual(MoeExitZone.selection(settings).urls, [settings.url]);
  const selected = MoeExitZone.selection(multiple.settings);
  assert.deepEqual(selected.origins, ['https://proxy.example/*', 'https://worker.example/*']);
  assert.equal(selected.url, selected.urls[0]);
  const urls = Array.from({length:5}, (_, i) => 'https://host' + i + '.example/');
  assert.equal(MoeExitZone.selection({...settings, urls:urls.slice(1)}).urls.length, 4);
  for (const invalid of [urls, [], null, [null], [settings.url, 'http://worker.example/'],
    [settings.url, 'https://PROXY.EXAMPLE/different'], [settings.url, 'https://proxy.example./']]) {
    assert.equal(MoeExitZone.selection({...settings, urls:invalid}), null);
  }
});

test('rotate one opted-in host per attempt across restarts; never persist IP or JSON data', async () => {
  const {api, data, calls, send} = setup();
  assert.ok((await send(multiple)).error);
  assert.equal(calls.length, 0);
  api.grants.add('https://worker.example/*');
  assert.ok((await send(multiple)).ok);
  assert.deepEqual(calls.map(c => c.url), [settings.url]);
  const next = setup(data);
  next.api.grants.add('https://worker.example/*');
  next.api.response = () => Response.json({timezone:{id:'Asia/Tokyo'}, ip:'192.0.2.3'});
  await next.events.startup();
  assert.equal(next.calls.length, 0);
  next.tick(1800000);
  await next.events.startup();
  assert.equal(data.exitZone.zone, 'Asia/Tokyo');
  assert.equal(data.exitZone.lastSource, backup);
  assert.equal(JSON.stringify(data).includes('192.0.2.3'), false);
  next.api.response = () => Response.json({time_zone:{name:'Asia/Seoul'}});
  assert.ok((await next.send(check)).ok);
  assert.equal(data.exitZone.zone, 'Asia/Seoul');
  next.api.grants.delete('https://worker.example/*');
  next.api.response = () => Response.json({timezone:'Europe/London'});
  assert.ok((await next.send(check)).ok);
  assert.equal(data.exitZone.zone, 'Europe/London');
  assert.deepEqual(next.calls.map(c => c.url), [backup, settings.url, settings.url]);
});

test('honor Retry-After on manual checks and reorder, including when all providers are cooling down', async () => {
  const {api, data, calls, send, tick} = setup();
  api.grants.add('https://worker.example/*');
  api.response = () => new Response(null, {status:429, headers:{'Retry-After':'3600'}});
  assert.equal((await send(multiple)).ok, false);
  assert.equal(calls.length, 1);
  api.response = () => new Response(null, {status:503, headers:{'Retry-After':'Thu, 01 Jan 2026 00:40:00 GMT'}});
  assert.equal((await send(check)).ok, false);
  assert.deepEqual(calls.map(c => c.url), [settings.url, backup]);
  assert.equal((await send({...multiple, settings:{group:'reading', urls:[backup, settings.url]}})).ok, false);
  assert.equal(calls.length, 2);
  assert.equal(data.exitZone.failed, true);
  tick(30 * 60000);
  assert.equal((await send(check)).ok, false);
  assert.equal(calls.length, 2);
  tick(10 * 60000);
  api.response = () => new Response('UTC');
  assert.ok((await send(check)).ok);
  assert.equal(calls.at(-1).url, backup);
  tick(20 * 60000);
  assert.ok((await send(check)).ok);
  assert.equal(calls.at(-1).url, settings.url);
});

test('invalid or oversized JSON leaves the successful time and value intact', async () => {
  const {api, data, send, tick} = setup();
  assert.ok((await send(configure)).ok);
  const checked = data.exitZone.checked;
  tick(1000);
  for (const payload of [{timezone:'Asia/Tokyo', success:false}, {time_zone:'not-a-zone'},
    {timezone:'UTC', extra:'x'.repeat(16384)}, {timezone:{name:'../../other'}}, {timezone:['UTC']}]) {
    api.response = () => Response.json(payload);
    assert.equal((await send(check)).ok, false);
    assert.equal(data.exitZone.zone, 'Pacific/Auckland');
    assert.equal(data.exitZone.checked, checked);
    assert.equal(data.exitZone.failed, true);
  }
});

test('only configured groups may start or continue an exit lookup', async () => {
  const {data, calls, send, events} = setup();
  const group = 'g_' + 'a'.repeat(32);
  const custom = {...configure, settings:{...settings, group}};
  assert.ok((await send(custom)).error);
  assert.equal(calls.length, 0);
  data.config = MoeRules.defaults();
  data.config.groups[group] = {...data.config.groups.personal, name:'第三组'};
  assert.ok((await send(custom)).ok);
  assert.equal(MoeExitZone.effective(data.config, data.exitZone).groups[group], 'Pacific/Auckland');
  delete data.config.groups[group];
  assert.equal(MoeExitZone.effective(data.config, data.exitZone), null);
  await events.startup();
  assert.equal((await send(check)).ok, false);
  assert.equal(calls.length, 1);
});

test('one lookup for many groups and default protection, with per-group fixed backups', async () => {
  const config = MoeRules.defaults();
  const custom = 'g_' + '1'.repeat(32);
  config.groups[custom] = {...config.groups.personal, name:'Custom'};
  config.groups.personal.timezone = 'Asia/Shanghai';
  config.groups.reading.timezone = 'Asia/Tokyo';
  const {data, calls, send} = setup({config, fallback:'personal', exitZone:settings});
  assert.deepEqual(MoeExitZone.selection(data.exitZone).groups, ['reading']);
  const targets = {groups:['reading', custom], fallback:true, urls:[settings.url]};
  const effective = (mode, saved = targets) => MoeExitZone.effective(config, saved, mode);
  assert.deepEqual(effective('personal'), {
    groups:{reading:'Asia/Tokyo', [custom]:'UTC'}, fallback:'Asia/Shanghai',
  });
  assert.equal(effective('strict').fallback, 'UTC');
  assert.equal(effective('site').fallback, 'UTC');
  assert.equal(effective('native').fallback, null);
  assert.deepEqual(MoeRules.groupUsage(custom, {config, exitZone:targets}), ['出口时区']);
  assert.ok((await send({type:'setExitZone', settings:targets})).ok);
  assert.equal(calls.length, 1);
  assert.equal(data.exitZone.group, undefined);
  assert.deepEqual(effective('personal', data.exitZone), {
    groups:{reading:'Pacific/Auckland', [custom]:'Pacific/Auckland'}, fallback:'Pacific/Auckland',
  });
  assert.equal(config.groups.personal.timezone, 'Asia/Shanghai');
  assert.equal(config.groups.reading.timezone, 'Asia/Tokyo');
  const restarted = setup(data);
  await restarted.events.startup();
  assert.equal(restarted.calls.length, 0);
  assert.deepEqual(data.exitZone.groups, targets.groups);
});

test('default-only lookups pause when protection is disabled, malformed scopes never send a request', async () => {
  const {data, calls, send} = setup({fallback:'native'});
  const change = fields => send({type:'setExitZone',settings:{urls:[settings.url],...fields}});
  for (const fields of [{groups:[]}, {groups:[], fallback:true}, {groups:['reading','reading']},
    {groups:['reading','native']}, {groups:['reading','g_' + 'd'.repeat(32)]},
    {groups:['reading'], fallback:1}, {groups:'personal'}, {groups:['__proto__']}]) {
    assert.ok((await change(fields)).error);
  }
  assert.equal(calls.length, 0);
  data.fallback = 'site';
  assert.ok((await change({groups:[],fallback:true})).ok);
  assert.equal(calls.length, 1);
  data.fallback = 'native';
  assert.equal((await send(check)).ok, false);
  assert.equal(calls.length, 1);
  data.fallback = 'strict';
  assert.ok((await send(check)).ok);
  assert.equal(calls.length, 2);
});
