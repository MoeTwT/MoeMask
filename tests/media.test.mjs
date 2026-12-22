import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function page() {
  const context = vm.createContext({DOMException});
  const run = source => vm.runInContext(source, context);
  function apply(feature, mode = 'block') {
    const source = readFileSync(new URL('../scripts/inject/' + feature + '.js', import.meta.url), 'utf8');
    run("'use strict';\n" + source + '(' + JSON.stringify(mode) + ');');
  }
  return {run, apply};
}

function canvasPage() {
  const session = page();
  session.run(`
    globalThis.CanvasRenderingContext2D = class {
      getImageData() { return 'pixels'; }
      fillRect() { return 'drawn'; }
      measureText() { return {width: 40}; }
    };
    globalThis.OffscreenCanvasRenderingContext2D = class {
      getImageData() { return 'offscreen pixels'; }
      drawImage() { return 'drawn'; }
    };
    globalThis.HTMLCanvasElement = class {
      getContext(id, options) {
        if (!arguments.length) throw new TypeError('missing id');
        return id === '2d' ? new CanvasRenderingContext2D() : {id, options, canvas: this};
      }
      toDataURL() { return 'data:'; }
      toBlob(callback) { callback({}); }
      captureStream() { return {}; }
    };
    globalThis.OffscreenCanvas = class {
      getContext(id) { return id === '2d' ? new OffscreenCanvasRenderingContext2D() : {id}; }
      convertToBlob() { return Promise.resolve('blob'); }
      transferToImageBitmap() { return 'bitmap'; }
    };
    globalThis.createImageBitmap = async (source, ...args) => [source, ...args];
    const canvas = new HTMLCanvasElement();
    const offscreen = new OffscreenCanvas();
  `);
  return session;
}

test('Canvas denies direct readback and export but keeps normal drawing available', () => {
  const {run, apply} = canvasPage();
  apply('canvas');
  for (const code of [
    "canvas.getContext('2d').getImageData()", "offscreen.getContext('2d').getImageData()",
    'canvas.toDataURL()', 'canvas.toBlob(() => {})', 'canvas.captureStream()',
    'offscreen.transferToImageBitmap()',
  ]) {
    assert.throws(() => run(code), {name: 'SecurityError'}, code);
  }
  assert.equal(run("canvas.getContext('2d').fillRect()"), 'drawn');
  assert.equal(run("canvas.getContext('2d').measureText().width"), 40);
  assert.equal(run("offscreen.getContext('2d').drawImage()"), 'drawn');
  assert.equal(run("canvas.getContext('webgl').id"), 'webgl');
  assert.equal(run("'mozGetAsFile' in canvas"), false);
});

test('promise-based exports reject only blocked operations', async () => {
  const {run, apply} = canvasPage();
  apply('canvas');
  for (const code of [
    'offscreen.convertToBlob()', 'createImageBitmap(canvas)', 'createImageBitmap(offscreen)',
  ]) {
    await assert.rejects(run(code), {name: 'SecurityError'});
  }
  assert.deepEqual([...await run("createImageBitmap('image', 1, 2, 3, 4)")], ['image', 1, 2, 3, 4]);
});

test('WebGL denies creation on both canvas types and preserves other context arguments', () => {
  const {run, apply} = canvasPage();
  apply('webgl');
  for (const canvas of ['canvas', 'offscreen']) {
    for (const id of ['webgl', 'webgl2', 'experimental-webgl', 'experimental-webgl2', 'moz-webgl', 'webkit-3d']) {
      assert.equal(run(canvas + ".getContext('" + id + "')"), null);
    }
    assert.ok(run(canvas + ".getContext('2d').getImageData()"));
  }
  assert.equal(run("canvas.getContext({toString: () => 'webgl2'})"), null);
  assert.equal(run("canvas.getContext('bitmaprenderer', {alpha:false}).options.alpha"), false);
  assert.equal(run("canvas.getContext('webgpu').canvas === canvas"), true);
  assert.throws(() => run('canvas.getContext()'), {name: 'TypeError'});
});

test('Web Audio refuses realtime, offline and prefixed constructors without touching media elements', () => {
  const {run, apply} = page();
  run(`
    globalThis.AudioContext = class {};
    globalThis.OfflineAudioContext = class {};
    globalThis.webkitAudioContext = AudioContext;
    globalThis.webkitOfflineAudioContext = OfflineAudioContext;
    globalThis.Audio = class { play() { return 'playing'; } };
  `);
  apply('audio');
  for (const name of ['AudioContext', 'OfflineAudioContext', 'webkitAudioContext', 'webkitOfflineAudioContext']) {
    assert.throws(() => run('new ' + name + '()'), {name: 'NotAllowedError'});
    assert.throws(() => run('new ' + name + '.prototype.constructor()'), {name: 'NotAllowedError'});
  }
  assert.equal(run('new Audio().play()'), 'playing');
  assert.equal(run('AudioContext === webkitAudioContext'), true);
});

test('all switches compose, do nothing when inactive, and skip unavailable APIs', () => {
  const empty = page();
  const {run, apply} = canvasPage();
  for (const feature of ['canvas', 'webgl', 'audio']) {
    empty.apply(feature);
    apply(feature, '');
  }
  assert.equal(empty.run("typeof AudioContext + '/' + typeof OffscreenCanvas"), 'undefined/undefined');
  assert.equal(run('canvas.toDataURL()'), 'data:');
  assert.equal(run("canvas.getContext('webgl2').id"), 'webgl2');
  apply('webgl');
  apply('canvas');
  apply('audio');
  assert.equal(run("canvas.getContext('webgl2')"), null);
  assert.throws(() => run("canvas.getContext('2d').getImageData()"), {name: 'SecurityError'});
  assert.equal(run("canvas.getContext('2d').fillRect()"), 'drawn');
});
