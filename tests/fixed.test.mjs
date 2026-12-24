import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import vm from 'node:vm';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/hints.js';
import '../extension/common/isolation.js';
import '../extension/common/profiles.js';

const files = JSON.parse(execFileSync(process.execPath, ['scripts/compile-presets.cjs', 'extension']));
const exact = {match: 'exact', group: 'personal', host: 'example.org'};
const wildcard = {...exact, match: 'subdomains'};

function storage() {
  const state = {};
  return {
    state, get: async () => structuredClone(state),
    set: async record => Object.assign(state, structuredClone(record)),
  };
}

function sample(paths, hostname) {
  const page = vm.createContext({location: {hostname}});
  vm.runInContext(`
    globalThis.CanvasRenderingContext2D = class {
      getImageData() { return {width: 16, height: 8, data: new Uint8ClampedArray(512).fill(63)}; }
    };
    globalThis.AnalyserNode = class {
      fftSize = 128;
      getFloatTimeDomainData(array) { array.fill(0.5); }
    };
  `, page);
  for (const path of paths) {
    assert.ok(files[path], path);
    vm.runInContext(files[path], page);
  }
  return JSON.parse(vm.runInContext(`
    const data = new Float32Array(128);
    new AnalyserNode().getFloatTimeDomainData(data);
    JSON.stringify({
      image: new CanvasRenderingContext2D().getImageData(0,0,16,8).data.join(','),
      audio: data.join(','),
      retained: Object.getOwnPropertySymbols(globalThis).some(k => String(k).includes('MoeMask')),
    })
  `, page));
}

async function register(config, db, allowed = config.rules.map(() => true)) {
  const checked = MoeRules.validate(config);
  const seeds = await MoeProfiles.deriveSeeds(checked, allowed, db);
  return MoeProfiles.plan(checked, allowed, '', seeds).scripts.map(s => s.js);
}

test('fixed media uses a persistent local key, unrelated edits and a group rename preserve choices', async () => {
  const db = storage();
  const config = MoeRules.defaults();
  config.rules.push(exact);
  Object.assign(config.groups.personal, {canvas: 'site', audio: 'group'});
  assert.deepEqual(await register(config, db, [false]), []);
  assert.deepEqual(db.state, {});
  const before = await register(config, db);
  assert.equal(db.state.mediaKey.length, 32);
  assert.ok(!Object.hasOwn(config, 'mediaKey'));
  config.groups.personal.name = 'Renamed';
  config.rules.unshift({...exact, host: 'other.org', group: 'native'});
  assert.deepEqual(await register(config, db), before);
  assert.notDeepEqual(await register(config, storage()), before);
});

test('one wildcard separates hosts, group selection shares only matching fields and never leaves a page seed', async () => {
  const db = storage();
  const config = MoeRules.defaults();
  Object.assign(config.groups.personal, {canvas: 'site', webgl: 'group', audio: 'group'});
  Object.assign(config.groups.reading, {canvas: 'site', audio: 'group'});
  config.rules.push(wildcard, {...exact, host: 'other.net'}, {...exact, host: 'read.net', group: 'reading'});
  const [wild, other, read] = await register(config, db);
  const a = sample(wild, 'a.example.org');
  const b = sample(wild, 'b.example.org');
  assert.equal(a.retained, false);
  assert.deepEqual(a, sample(wild, 'a.example.org.'));
  assert.notEqual(a.image, b.image);
  assert.equal(a.audio, b.audio);
  assert.equal(a.audio, sample(other, 'other.net').audio);
  assert.notEqual(a.audio, sample(read, 'read.net').audio);
});

test('all mixed combinations have packaged entry points, including native and legacy block exceptions', async () => {
  const config = MoeRules.defaults();
  const modes = ['site', 'group', '', 'block'];
  for (const canvas of modes) for (const audio of modes) for (const webgl of modes) {
    const host = 'host' + config.rules.length + '.example.org';
    config.rules.push({...exact, host, canvas, audio, webgl});
  }
  const scripts = await register(config, storage());
  assert.equal(scripts.length, 63);
  for (const paths of scripts) {
    assert.equal(new Set(paths).size, paths.length);
    const page = vm.createContext({location: {hostname: 'example.org'}});
    paths.forEach(path => {
      assert.ok(files[path]);
      vm.runInContext(files[path], page);
    });
  }
});

function timedDocument(paths, hostname, now) {
  const page = vm.createContext({location: {hostname}, now});
  vm.runInContext(`
    Date.now = () => globalThis.now;
    globalThis.CanvasRenderingContext2D = class {
      getImageData() { return {width:16, height:8, data:new Uint8ClampedArray(512).fill(63)}; }
    };
    globalThis.WebGLRenderingContext = class {
      getParameter() { return 4; }
      isContextLost() { return false; }
      readPixels(x,y,w,h,format,type,dest) { dest.fill(123); }
    };
    globalThis.AnalyserNode = class {
      fftSize = 128;
      getFloatTimeDomainData(array) { array.fill(0.5); }
    };
  `, page);
  for (const path of paths) vm.runInContext(files[path], page);
  assert.equal(vm.runInContext("Object.getOwnPropertySymbols(globalThis).some(k => String(k).includes('MoeMask'))", page), false);
  return time => {
    page.now = time;
    return JSON.parse(vm.runInContext(`(() => {
      const pixels = new Uint8Array(512), audio = new Float32Array(128);
      new WebGLRenderingContext().readPixels(0,0,16,8,0x1908,0x1401,pixels);
      new AnalyserNode().getFloatTimeDomainData(audio);
      return JSON.stringify({webgl:pixels.join(','), audio:audio.join(','),
        canvas:new CanvasRenderingContext2D().getImageData(0,0,16,8).data.join(',')});
    })()`, page));
  };
}

for (const days of [1,3,7]) {
  test('rotating default is stable for ' + (days * 24) + ' hours across worker sleep and DST changes', async () => {
    const start = Date.parse('2026-03-08T06:55:48.321Z');
    const period = days * 86400000;
    const config = MoeRules.defaults();
    const fallback = {...MoeRules.fallback('site'), rotation: {days, start}};
    const db = storage();
    const seeds = await MoeProfiles.deriveSeeds(config, [], db, [], fallback);
    const paths = MoeProfiles.plan(config, [], '', seeds, null, fallback).scripts[0].js;
    const open = time => timedDocument(paths, 'fresh.test', time);
    const first = open(start);
    const before = first(start);
    assert.deepEqual(open(start + period - 1)(start + period - 1), before);
    assert.deepEqual(first(start + period + 3000), before);
    const after = open(start + period)(start + period);
    assert.deepEqual(open(start + period + 5000)(start + period + 5000), after);
    const skipped = open(start + period * 10)(start + period * 10);
    const other = timedDocument(paths, 'example.org', start)(start);
    for (const key of ['canvas','webgl','audio']) {
      assert.notEqual(before[key], after[key], key);
      assert.notEqual(after[key], skipped[key], key);
      assert.notEqual(other[key], before[key], key);
    }
    assert.equal(MoeRules.nextRotation(fallback.rotation, start + period - 1), start + period);
    assert.equal(MoeRules.nextRotation(fallback.rotation, start + period), start + period * 2);
  });
}

test('mixed group and site choices rotate independently without replacing manual seeds', async () => {
  const config = MoeRules.defaults(), db = storage();
  Object.assign(config.groups.personal, {canvas:'site', audio:'group', webgl:'group'});
  config.rules = [exact];
  const [manual] = await register(config, db);
  const start = 1730000000000;
  const fallback = {...MoeRules.fallback('personal'), rotation:{days:1, start}};
  const seeds = await MoeProfiles.deriveSeeds(config, [true], db, [], fallback);
  const {scripts} = MoeProfiles.plan(config, [true], '', seeds, null, fallback);
  assert.deepEqual(scripts[0].js, manual);
  const current = scripts[1].js;
  const one = timedDocument(current, 'a.test', start)(start);
  const two = timedDocument(current, 'b.test', start)(start);
  const later = timedDocument(current, 'a.test', start + 86400000)(start + 86400000);
  assert.notEqual(one.canvas, two.canvas);
  for (const key of ['audio', 'webgl']) {
    assert.equal(one[key], two[key]);
    assert.notEqual(one[key], later[key]);
    assert.notEqual(one[key], timedDocument(manual, exact.host, start)(start)[key]);
  }
});

test('rotation accepts only supported schedules and defaults with fixed media', () => {
  for (const input of [null, {days:'3', start:42}, {days:2, start:42}, {days:7, start:-1},
    {days:1, start:Infinity}, {days:1, start:1.5}, {days:3}]) assert.equal(MoeRules.rotation(input), null);
  const {groups} = MoeRules.defaults();
  groups.personal.audio = 'block';
  groups.reading.canvas = 'group';
  for (const mode of ['native','personal','unknown']) assert.equal(MoeRules.canRotate(mode, groups), false);
  for (const mode of ['site','strict','reading']) assert.equal(MoeRules.canRotate(mode, groups), true);
});
