import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/hints.js';
import '../extension/common/isolation.js';
import '../extension/common/profiles.js';

const source = name => readFileSync(new URL('../scripts/inject/' + name + '.js', import.meta.url), 'utf8');

function page(mode = 'block', enumeration = true) {
  const context = vm.createContext({DOMException});
  const run = text => vm.runInContext(text, context);
  run(`
    globalThis.FontFace = class FontFace {
      constructor(family, src) {this.family = family; this.src = src;}
    };
    globalThis.FontFaceSet = class FontFaceSet extends Set {
      check(font) { calls.push(font); return true; }
      async load(font, text) { calls.push(font); return [text]; }
    };
    globalThis.CanvasRenderingContext2D = class {
      get font() { return this.current; }
      set font(value) { this.current = value; }
      getImageData() { return {}; }
    };
    globalThis.OffscreenCanvasRenderingContext2D = class {
      get font() { return this.current; }
      set font(value) { this.current = value; }
    };
    const calls = [];
    const style = {
      set font(value) {
        const parts = value.match(/^(.*?px) (.*)$/);
        this.fontSize = parts?.[1] ?? '';
        this.fontFamily = parts?.[2] ?? '';
      },
      get font() { return this.fontSize + ' ' + this.fontFamily; },
    };
    globalThis.document = {fonts:new FontFaceSet(), createElementNS: () => ({style})};
    const html = new CanvasRenderingContext2D(), off = new OffscreenCanvasRenderingContext2D();
    const original = FontFace;
  `);
  if (enumeration) run('globalThis.queryLocalFonts = async () => [42]');
  run("'use strict';\n" + source('localFonts') + '(' + JSON.stringify(mode) + ');');
  return run;
}

test('local fonts are opt in and obey site, group, native and strict defaults', () => {
  const config = MoeRules.defaults();
  const rule = {host:'example.org', match:'domain', group:'personal'};
  config.rules = [rule, {...rule, host:'app.example.org', match:'exact', localFonts:''}];
  assert.equal(MoeProfiles.plan(config, [true, true], '').scripts.length, 0);
  config.groups.personal.localFonts = 'block';
  const validated = MoeRules.validate(config);
  const {scripts, headers} = MoeProfiles.plan(validated, [true, true], '');
  assert.equal(scripts.length, 1);
  assert.equal(headers.length, 0);
  assert.equal(scripts[0].runAt, 'document_start');
  assert.equal(scripts[0].world, 'MAIN');
  assert.deepEqual(scripts[0].js, ['profiles/localFonts-block.js']);
  assert.ok(scripts[0].excludeMatches.includes('https://app.example.org/*'));
  assert.ok(MoeProfiles.presets().some(p => p.path === scripts[0].js[0]));
  assert.equal(MoeRules.fallback('strict').localFonts, 'block');
  assert.equal(MoeRules.fallback('site').localFonts, '');
  assert.equal(MoeProfiles.plan(validated, [false, false], '').scripts.length, 0);
  rule.localFonts = 'anything';
  assert.throws(() => MoeRules.validate(config));
});

test('enumeration is denied without adding missing APIs, URL and binary fonts still work', async () => {
  const run = page();
  await assert.rejects(run('queryLocalFonts()'), {name:'NotAllowedError'});
  assert.equal(page('block', false)('typeof queryLocalFonts'), 'undefined');
  assert.equal(page('')('FontFace === original'), true);
  for (const src of ['local("Example")', 'LOCAL(Face), url(face.woff)', 'l\\6f cal(Face)']) {
    assert.throws(() => run('new FontFace.prototype.constructor("test", ' + JSON.stringify(src) + ')'),
      {name:'NotAllowedError'});
  }
  assert.throws(() => run('new FontFace("test", {toString:() => "local(X)"})'), {name:'NotAllowedError'});
  assert.equal(run('new FontFace("test","url(face.woff)") instanceof FontFace'), true);
  assert.equal(run('new FontFace("test", new Uint8Array(10)).src.byteLength'), 10);
  assert.equal(run('new FontFace("test", new ArrayBuffer(8)).src.byteLength'), 8);
});

test('FontFaceSet and both Canvas types share the page fonts and generic fallback', async () => {
  const run = page();
  assert.equal(run('document.fonts.check("20px Private")'), false);
  assert.equal((await run('document.fonts.load("20px Private")')).length, 0);
  assert.equal(run('calls.length'), 0);
  run('document.fonts.add(new FontFace("Web Family", "url(face.woff2)"))');
  assert.equal(run('document.fonts.check("20px Web Family")'), true);
  assert.equal((await run('document.fonts.load("20px Private, serif", "sample")'))[0], 'sample');
  assert.equal(run('calls.at(-1)'), '20px serif');
  for (const mode of ['fixed', 'block']) {
    run("'use strict';\n" + source('canvas') + '(' + JSON.stringify(mode) + ', 123);');
    for (const ctx of ['html','off']) {
      const set = font => run(ctx + '.font=' + JSON.stringify(font) + '; ' + ctx + '.font');
      assert.equal(set('bold 20px "Private, Font", monospace'), 'bold 20px monospace');
      assert.equal(set('20px Private'), '20px sans-serif');
      assert.equal(set('20px "Web Family", Private, serif'), '20px "Web Family", serif');
      assert.equal(set('20px "serif"'), '20px sans-serif');
    }
  }
  assert.throws(() => run('html.getImageData()'), {name:'SecurityError'});
});
