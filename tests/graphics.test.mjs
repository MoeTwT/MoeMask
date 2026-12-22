import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function apply(feature, seed, globals) {
  const source = readFileSync(new URL('../scripts/inject/' + feature + '.js', import.meta.url), 'utf8');
  vm.runInNewContext("'use strict';\n" + source + "('fixed', seed);", {seed, Uint8Array, ...globals});
}

function pixels(width, height) {
  return Uint8ClampedArray.from({length: width * height * 4}, (_, i) =>
    [45, 128, 254, i < 4 ? 0 : 255][i % 4]);
}

function verifyChange(original, modified) {
  assert.equal(original.length, modified.length);
  assert.notDeepEqual([...original], [...modified]);
  for (let i = 0; i < original.length; i += 4) {
    assert.equal(original[i + 3], modified[i + 3]);
    let delta = 0;
    for (let c = 0; c < 3; c++) delta += Math.abs(original[i + c] - modified[i + c]);
    assert.ok(delta <= (original[i + 3] ? 1 : 0));
  }
}

function canvasPage(seed) {
  class Context {
    constructor(canvas) { this.canvas = canvas; }
    getImageData(x, y, width, height) {
      if (this.canvas.tainted) throw new DOMException('tainted', 'SecurityError');
      if (width < 0) { x += width; width = -width; }
      if (height < 0) { y += height; height = -height; }
      const data = new Uint8ClampedArray(width * height * 4);
      for (let row = 0; row < height; row++) {
        const start = ((y + row) * this.canvas.width + x) * 4;
        data.set(this.canvas.data.subarray(start, start + width * 4), row * width * 4);
      }
      return {data, width, height};
    }
    putImageData(image, x, y) { this.canvas.data.set(image.data, (y * this.canvas.width + x) * 4); }
    drawImage(source) {
      this.canvas.data = source.data.slice();
      this.canvas.tainted = source.tainted;
    }
  }
  class Surface {
    constructor(width = 9, height = 5) {
      this.width = width;
      this.height = height;
      this.data = pixels(width, height);
    }
    getContext() { return new Context(this); }
  }
  class HTML extends Surface {
    toDataURL() {
      if (this.tainted) throw new DOMException('tainted', 'SecurityError');
      return String(this.data);
    }
    toBlob(callback, type, quality) { callback({data: this.data.slice(), type, quality}); }
  }
  class Offscreen extends Surface {
    async convertToBlob({type}) {
      if (this.tainted) throw new DOMException('tainted', 'SecurityError');
      return {data: this.data.slice(), type};
    }
  }
  apply('canvas', seed, {
    HTMLCanvasElement: HTML, OffscreenCanvas: Offscreen,
    CanvasRenderingContext2D: Context, OffscreenCanvasRenderingContext2D: Context,
    document: {createElement: () => new HTML()},
  });
  return {html: new HTML(), offscreen: new Offscreen()};
}

test('fixed Canvas returns repeatable, bounded pixels with stable subrectangles', () => {
  const {html} = canvasPage(0xffffffff);
  const before = html.data.slice();
  const ctx = html.getContext('2d');
  const full = ctx.getImageData(0, 0, 9, 5);
  verifyChange(before, full.data);
  assert.deepEqual(full, ctx.getImageData(0, 0, 9, 5));
  const crop = ctx.getImageData(2, 1, 3, 1);
  assert.deepEqual(crop.data, full.data.slice(44, 56));
  assert.deepEqual(ctx.getImageData(5, 2, -3, -1), crop);
  assert.deepEqual(html.data, before);
  ctx.putImageData(full, 0, 0);
  assert.deepEqual(ctx.getImageData(0, 0, 9, 5), full);
});

test('fixed HTML and offscreen exports preserve input, formats, and the selected seed', async () => {
  const {html, offscreen} = canvasPage(0);
  const before = html.data.slice();
  const {data} = html.getContext('2d').getImageData(0, 0, 9, 5);
  assert.equal(html.toDataURL(), String(data));
  assert.equal(html.toDataURL(), canvasPage(0).html.toDataURL());
  assert.notEqual(html.toDataURL(), canvasPage(1).html.toDataURL());
  const blob = await new Promise(resolve => html.toBlob(resolve, 'image/jpeg', 0.8));
  assert.deepEqual(blob, {data, type: 'image/jpeg', quality: 0.8});
  assert.deepEqual(await offscreen.convertToBlob({type: 'image/png'}), {data, type: 'image/png'});
  assert.deepEqual(html.data, before);
  assert.deepEqual(offscreen.data, before);
});

test('Canvas keeps native taint errors and ignores invalid seeds', async () => {
  const {html, offscreen} = canvasPage(123);
  html.tainted = true;
  offscreen.tainted = true;
  assert.throws(() => html.toDataURL(), {name: 'SecurityError'});
  await assert.rejects(offscreen.convertToBlob({}), {name: 'SecurityError'});
  const native = canvasPage(undefined).html;
  assert.equal(native.toDataURL(), String(native.data));
});

function webglPage(seed) {
  class GL {
    PACK_ALIGNMENT = 0x0d05;
    packing = {[this.PACK_ALIGNMENT]: 4};
    getParameter(key) {
      return this.packing[key] ?? ({
        0x9245: 'Detailed vendor', 0x9246: 'Detailed GPU',
        0x1f00: 'Browser vendor', 0x1f01: 'Browser renderer', 0x0d33: 4096,
      })[key] ?? null;
    }
    readPixels(x, y, width, height, format, type, data, offset = 0) {
      if (typeof data === 'number' || this.isContextLost()) return;
      const stride = Math.ceil((this.packing[this.PACK_ROW_LENGTH] || width) * 4 /
        this.packing[this.PACK_ALIGNMENT]) * this.packing[this.PACK_ALIGNMENT];
      const base = offset + (this.packing[this.PACK_SKIP_ROWS] || 0) * stride +
        (this.packing[this.PACK_SKIP_PIXELS] || 0) * 4;
      const source = pixels(width, height);
      for (let row = 0; row < height; row++) {
        data.set(source.subarray(row * width * 4, (row + 1) * width * 4), base + row * stride);
      }
    }
    isContextLost() { return false; }
  }
  class GL2 extends GL {
    PACK_ROW_LENGTH = 0x0d02;
    PACK_SKIP_ROWS = 0x0d03;
    PACK_SKIP_PIXELS = 0x0d04;
  }
  apply('webgl', seed, {WebGLRenderingContext: GL, WebGL2RenderingContext: GL2});
  return {gl: new GL(), gl2: new GL2()};
}

test('fixed WebGL minimizes unmasked strings and preserves unrelated parameters', () => {
  for (const gl of Object.values(webglPage(123))) {
    assert.equal(gl.getParameter(0x9245), 'Browser vendor');
    assert.equal(gl.getParameter(0x9246), 'Browser renderer');
    assert.equal(gl.getParameter(0x0d33), 4096);
    let conversions = 0;
    assert.equal(gl.getParameter({valueOf() { conversions++; return 0x9246; }}), 'Browser renderer');
    assert.equal(conversions, 1);
  }
});

test('WebGL RGBA bytes are repeatable, seed-dependent, and match the same Canvas coordinates', () => {
  const {gl} = webglPage(123);
  function read(ctx) {
    const data = new Uint8Array(9 * 5 * 4);
    ctx.readPixels(0, 0, 9, 5, 0x1908, 0x1401, data);
    return data;
  }
  const data = read(gl);
  verifyChange(pixels(9, 5), data);
  assert.deepEqual(read(gl), data);
  const foreign = vm.runInNewContext('new Uint8Array(9 * 5 * 4)');
  gl.readPixels(0, 0, 9, 5, 0x1908, 0x1401, foreign);
  assert.deepEqual([...foreign], [...data]);
  assert.notDeepEqual(read(webglPage(6789).gl), data);
  const canvas = canvasPage(123).html;
  assert.deepEqual([...data], [...canvas.getContext('2d').getImageData(0, 0, 9, 5).data]);
});

test('WebGL2 respects target offsets, row alignment, skipped rows and padding', () => {
  const {gl2} = webglPage(123);
  const output = new Uint8Array(100).fill(77);
  gl2.packing = {
    [gl2.PACK_ALIGNMENT]: 8, [gl2.PACK_ROW_LENGTH]: 7,
    [gl2.PACK_SKIP_ROWS]: 1, [gl2.PACK_SKIP_PIXELS]: 1,
  };
  gl2.readPixels(2, 3, 5, 2, 0x1908, 0x1401, output, 2);
  const data = new Uint8Array(40);
  webglPage(123).gl.readPixels(2, 3, 5, 2, 0x1908, 0x1401, data);
  const expected = new Uint8Array(100).fill(77);
  expected.set(data.subarray(0, 20), 38);
  expected.set(data.subarray(20), 70);
  assert.deepEqual(output, expected);
});

test('float, buffer-offset and lost-context reads are not modified', () => {
  const {gl2} = webglPage(123);
  const floating = new Float32Array(40);
  gl2.readPixels(0, 0, 5, 2, 0x1908, 0x1406, floating);
  assert.deepEqual([...floating], [...pixels(5, 2)]);
  gl2.readPixels(0, 0, 5, 2, 0x1908, 0x1401, 32);
  const bytes = new Uint8Array(40).fill(77);
  gl2.isContextLost = () => true;
  gl2.readPixels(0, 0, 5, 2, 0x1908, 0x1401, bytes);
  assert.deepEqual(bytes, new Uint8Array(40).fill(77));
});
