import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../scripts/inject/audio.js', import.meta.url), 'utf8');
function apply(page, mode, seed) {
  vm.runInNewContext("'use strict';\n" + source + '(' +
    JSON.stringify(mode) + ', ' + JSON.stringify(seed) + ');', page);
}

class Buffer {
  constructor(channels) {
    this.data = channels.map(channel => new Float32Array(channel));
    this.numberOfChannels = channels.length;
  }
  getChannelData(id) { return this.data[id]; }
  copyFromChannel(out, id, start = 0) { out.set(this.data[id].subarray(start, start + out.length)); }
  copyToChannel(input, id, start = 0) { this.data[id].set(input, start); }
}

function createPage(seed, mode = 'fixed') {
  class OfflineAudioContext {
    constructor(buffer) { this.buffer = buffer; }
    startRendering() {
      if (this.started) return Promise.reject(new DOMException('busy', 'InvalidStateError'));
      this.started = true;
      return Promise.resolve(this.buffer);
    }
    addEventListener(name, listener) {
      if (name === 'complete') this.complete = listener;
    }
  }
  class AnalyserNode {
    fftSize = 4;
    frequencyBinCount = 2;
    getFloatTimeDomainData(out) {
      if (!(out instanceof Float32Array)) throw new TypeError('invalid buffer');
      out.fill(0.25, 0, this.fftSize);
    }
    getFloatFrequencyData(out) {
      out.fill(-82, 0, this.frequencyBinCount);
      out[0] = -Infinity;
    }
    getByteTimeDomainData(out) { out.fill(129, 0, this.fftSize); }
  }
  class AudioContext {
    createBuffer() { return new Buffer([[0.25, 0.5]]); }
  }
  const page = {DOMException, AudioContext, AudioBuffer: Buffer, AnalyserNode,
    OfflineAudioContext, webkitOfflineAudioContext: OfflineAudioContext};
  apply(page, mode, seed);
  assert.equal(page.AudioContext, AudioContext);
  return page;
}

test('fixed offline output is deterministic, very close to the signal, and seed dependent', async () => {
  const signal = Float32Array.from({length: 5000}, (_, i) => Math.sin(i / 6));
  async function render(seed) {
    const page = createPage(seed);
    const result = await new page.OfflineAudioContext(new Buffer([signal])).startRendering();
    return result.getChannelData(0);
  }
  const samples = await render(0);
  assert.deepEqual(samples, await render(0));
  assert.notDeepEqual(samples, await render(0xffffffff));
  assert.notDeepEqual(samples.subarray(4500), signal.subarray(4500));
  for (const [i, value] of samples.entries()) {
    assert.ok(Math.abs(value - signal[i]) <= 0.0000042);
    assert.ok(Math.abs(value) <= Math.abs(signal[i]));
  }
});

test('event and promise share one adjustment and keep mutable channel and copy semantics', async () => {
  const page = createPage(123);
  const render = () => new page.OfflineAudioContext(new Buffer([[0.5, 0, -0], [-1, 0.5, 1]]));
  const expected = await render().startRendering();
  for (const eventFirst of [true, false]) {
    const context = render();
    const pending = context.startRendering();
    const complete = () => context.complete({isTrusted: true, renderedBuffer: context.buffer});
    if (eventFirst) complete();
    const buffer = await pending;
    if (!eventFirst) complete();
    assert.equal(buffer, context.buffer);
    assert.deepEqual(buffer.data, expected.data);
    const view = buffer.getChannelData(0);
    assert.equal(view, buffer.getChannelData(0));
    assert.equal(view[1], 0);
    assert.equal(view[2], -0);
    view[0] = 0.75;
    buffer.copyToChannel(new Float32Array([-0.5]), 0, 1);
    const copy = new Float32Array(2);
    buffer.copyFromChannel(copy, 0);
    assert.deepEqual([...copy], [0.75, -0.5]);
    assert.deepEqual(view, buffer.getChannelData(0));
    await assert.rejects(context.startRendering(), {name: 'InvalidStateError'});
  }
});

test('an early completion callback sees the same adjusted samples as the render promise', async () => {
  class OfflineAudioCompletionEvent {
    constructor(buffer, trusted) {
      this.buffer = buffer;
      this.isTrusted = trusted;
    }
    get renderedBuffer() { return this.buffer; }
  }
  const original = new Buffer([[1, 0.25]]);
  const page = {
    OfflineAudioCompletionEvent,
    OfflineAudioContext: class {
      startRendering() {
        const event = new OfflineAudioCompletionEvent(original, true);
        this.oncomplete(event);
        return Promise.resolve(original);
      }
    },
  };
  apply(page, 'fixed', 1);
  const context = new page.OfflineAudioContext();
  let read;
  context.oncomplete = event => { read = event.renderedBuffer.getChannelData(0).slice(); };
  const result = await context.startRendering();
  assert.notEqual(read[0], 1);
  assert.deepEqual(read, result.getChannelData(0));
  const synthetic = new OfflineAudioCompletionEvent(new Buffer([[1]]), false);
  assert.equal(synthetic.renderedBuffer.getChannelData(0)[0], 1);
});

test('analysers preserve native exceptions, silent bins, unused tail and repeated readings', () => {
  const page = createPage(42);
  const node = new page.AnalyserNode();
  const output = new Float32Array(6).fill(123);
  assert.equal(node.getFloatFrequencyData(output), undefined);
  assert.equal(output[0], -Infinity);
  assert.notEqual(output[1], -82);
  assert.deepEqual([...output.slice(2)], [123, 123, 123, 123]);
  node.getFloatTimeDomainData(output);
  const first = output.slice();
  assert.notEqual(first[0], 0.25);
  assert.deepEqual([...first.slice(4)], [123, 123]);
  node.getFloatTimeDomainData(output);
  assert.deepEqual(output, first);
  const short = new Float32Array(2);
  node.getFloatTimeDomainData(short);
  assert.deepEqual(short, first.slice(0, 2));
  assert.throws(() => node.getFloatTimeDomainData(null), TypeError);
  const bytes = new Uint8Array(5);
  node.getByteTimeDomainData(bytes);
  assert.deepEqual([...bytes], [129, 129, 129, 129, 0]);
});

test('realtime buffers and synthetic completion events remain untouched', async () => {
  const page = createPage(88);
  const live = new page.AudioContext().createBuffer();
  const offline = new page.webkitOfflineAudioContext(new Buffer([[1]]));
  const pending = offline.startRendering();
  offline.complete({isTrusted: false, renderedBuffer: live});
  assert.deepEqual([...live.getChannelData(0)], [0.25, 0.5]);
  assert.notEqual((await pending).getChannelData(0)[0], 1);
});

test('unknown modes and invalid seeds are inert, missing APIs are not invented', async () => {
  for (const [mode, seed] of [['', 1], ['unknown', 2], ['fixed', -1], ['fixed', 0x100000000]]) {
    const page = createPage(seed, mode);
    const result = await new page.OfflineAudioContext(new Buffer([[1]])).startRendering();
    assert.equal(result.getChannelData(0)[0], 1);
  }
  const empty = {};
  apply(empty, 'fixed', 0);
  assert.deepEqual(Object.keys(empty), []);
});
