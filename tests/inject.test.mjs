import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function page(globals = {}) {
  const context = vm.createContext(globals);
  const run = code => vm.runInContext(code, context);
  function apply(key, value) {
    const source = readFileSync(new URL('../scripts/inject/' + key + '.js', import.meta.url), 'utf8');
    run("'use strict';\n" + source + '(' + JSON.stringify(value) + ');');
  }
  return {run, apply};
}

function webObject(initial) {
  const prototype = {};
  for (const [key, value] of Object.entries(initial)) {
    Object.defineProperty(prototype, key, {configurable: true, enumerable: true, get: () => value});
  }
  return Object.create(prototype);
}

const rules = vm.createContext({});
vm.runInContext(readFileSync(new URL('../extension/common/rules.js', import.meta.url), 'utf8'), rules);

test('navigator presets use the browser-specific appVersion and leave Client Hints alone', () => {
  for (const browser of ['firefox', 'chrome']) {
    const navigator = webObject({
      userAgent: '', appVersion: '', platform: '', oscpu: '', userAgentData: 'original',
    });
    const value = rules.MoeRules.identity(browser, 'windows');
    page({navigator}).apply('identity', value);
    assert.equal(navigator.userAgent, value.ua);
    assert.equal(navigator.appVersion, browser === 'firefox' ? '5.0 (Windows)' : value.ua.slice(8));
    assert.equal(navigator.platform, 'Win32');
    assert.equal(navigator.oscpu, value.oscpu);
    assert.equal(navigator.userAgentData, 'original');
  }
});

test('screen and hardware preferences are numeric and preserve unrelated fields', () => {
  const screen = webObject({width: 600, height: 300, availWidth: 500, availHeight: 250, colorDepth: 24});
  const navigator = webObject({hardwareConcurrency: 2, deviceMemory: 8, maxTouchPoints: 5});
  const {apply} = page({navigator, screen});
  apply('screen', '1920x1080');
  apply('cpu', '12');
  apply('memory', '4');
  apply('touch', '0');
  assert.deepEqual([screen.width, screen.height, screen.availWidth, screen.availHeight, screen.colorDepth],
    [1920, 1080, 1920, 1080, 24]);
  assert.deepEqual([navigator.hardwareConcurrency, navigator.deviceMemory, navigator.maxTouchPoints],
    [12, 4, 0]);
});

test('absent or protected browser fields remain untouched', () => {
  const navigator = webObject({userAgent: 'old'});
  Object.defineProperty(navigator, 'hardwareConcurrency', {value: 4});
  const {apply} = page({navigator});
  apply('identity', rules.MoeRules.identity('firefox', 'linux'));
  apply('cpu', '8');
  apply('memory', '4');
  apply('touch', '5');
  assert.equal(navigator.hardwareConcurrency, 4);
  for (const name of ['oscpu', 'appVersion', 'platform', 'deviceMemory', 'maxTouchPoints']) {
    assert.equal(name in navigator, false);
  }
});

test('New York local getters, text and offset track both sides of each DST transition', () => {
  const {apply, run} = page();
  apply('timezone', 'America/New_York');
  for (const [iso, expected, offset] of [
    ['2025-03-09T06:59:59.123Z', 'Sun Mar 09 2025 01:59:59 GMT-0500', 300],
    ['2025-03-09T07:00:00.123Z', 'Sun Mar 09 2025 03:00:00 GMT-0400', 240],
    ['2025-11-02T05:30:00.123Z', 'Sun Nov 02 2025 01:30:00 GMT-0400', 240],
    ['2025-11-02T06:30:00.123Z', 'Sun Nov 02 2025 01:30:00 GMT-0500', 300],
  ]) {
    const date = run("new Date('" + iso + "')");
    assert.equal(date.toString().slice(0, expected.length), expected);
    assert.equal(date.toString(), date.toDateString() + ' ' + date.toTimeString());
    assert.equal(date.getTimezoneOffset(), offset);
    assert.equal(date.toISOString(), iso);
    assert.equal(date.getTime(), Date.parse(iso));
    assert.equal(date.getUTCHours(), new Date(iso).getUTCHours());
    assert.equal(date.getDay(), 0);
    assert.equal(date.getHours(), Number(expected.slice(16, 18)));
    assert.equal(date.getMinutes(), Number(expected.slice(19, 21)));
    assert.equal(date.getSeconds(), Number(expected.slice(22, 24)));
    assert.equal(date.getMilliseconds(), 123);
  }
  assert.match(run('Date()'), /GMT-0[45]00/);
});

test('year rollover, partial-hour offsets and zero offset remain consistent', () => {
  for (const [zone, expected] of [
    ['Asia/Kolkata', [2025, 125, 0, 1, 0, 30, -330]],
    ['UTC', [2024, 124, 11, 31, 19, 0, 0]],
  ]) {
    const {apply, run} = page();
    apply('timezone', zone);
    const d = run("new Date('2024-12-31T19:00:00Z')");
    assert.deepEqual([d.getFullYear(), d.getYear(), d.getMonth(), d.getDate(),
      d.getHours(), d.getMinutes(), d.getTimezoneOffset()], expected);
  }
});

test('Intl and Date locale formatting respect explicit and inherited time zones', () => {
  const {apply, run} = page();
  apply('timezone', 'Asia/Taipei');
  for (const expression of ['Intl.DateTimeFormat()', 'new Intl.DateTimeFormat()', 'new (class extends Intl.DateTimeFormat {})()']) {
    assert.equal(run(expression + '.resolvedOptions().timeZone'), 'Asia/Taipei');
  }
  const d = run('new Date(0)');
  for (const method of ['toLocaleString', 'toLocaleTimeString', 'toLocaleDateString']) {
    assert.equal(d[method]('en-US'), new Date(0)[method]('en-US', {timeZone: 'Asia/Taipei'}));
    const explicit = Object.freeze(Object.create({timeZone: 'America/New_York'}));
    assert.equal(d[method]('en-US', explicit), new Date(0)[method]('en-US', explicit));
  }
  let reads = 0;
  d.toLocaleString('en-US', {get timeZone() { reads++; return 'UTC'; }});
  assert.equal(reads, 1);
  assert.equal(run("Intl.DateTimeFormat('en', {timeZone: 'UTC'}).resolvedOptions().timeZone"), 'UTC');
  assert.throws(() => run("new Intl.DateTimeFormat('en', {timeZone: 'Invalid/Zone'})"), {name: 'RangeError'});
});

test('invalid dates and native parsing, mutation and UTC methods keep engine behavior', () => {
  const {apply, run} = page();
  const sample = "(() => {const d = new Date(2024, 4, 2); return [Date.parse('2025-01-02T03:04:05'), d.getTime(), d.setHours(4), d.toUTCString()].join('|')})()";
  const native = run(sample);
  apply('timezone', 'Pacific/Auckland');
  assert.equal(run(sample), native);
  const invalid = run('new Date(NaN)');
  assert.equal(invalid.toTimeString(), 'Invalid Date');
  assert.ok(Number.isNaN(invalid.getTimezoneOffset()));
  assert.ok(Number.isNaN(invalid.getYear()));
  assert.throws(() => run('Date.prototype.getHours.call({})'), {name: 'TypeError'});
  assert.equal(run('new Date() instanceof Date'), true);
});
