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
