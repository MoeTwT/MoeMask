import assert from 'node:assert/strict';
import {test} from 'node:test';
import {zstdCompressSync} from 'node:zlib';
import {compile, readMrs} from '../scripts/compile-list.mjs';

const {encode, decode, bytes, store} = MoeCompiled;
const {parse, binaryPreview, validate, serialize, permissions, index} = MoeLists;
const item = (text, name = 'a') => ({name, group: 'personal', text: parse(text).text});

test('MMR is deterministic, preserves boundaries, IDNA and warnings without a profile', () => {
  const input = item('+.github.io\n+.例子.org\n+.example.org\nexample.org\ns.cdn.test\n+.cn');
  const file = encode(input.text);
  assert.deepEqual(file, encode(input.text.split('\n').reverse().join('\n')));
  assert.deepEqual(bytes(store(file)), file);
  assert.deepEqual(new Set(decode(file).lines), new Set(input.text.split('\n')));
  assert.deepEqual(new Set(binaryPreview(file).broad), new Set(['github.io','cn']));
  const data = serialize(validate([input]));
  assert.deepEqual(Object.keys(data[0]).sort(), ['compiled','group','name']);
  const restored = validate(JSON.parse(JSON.stringify(data)));
  assert.deepEqual(new Set(permissions(restored[0])), new Set(permissions(input)));
  const a = index([], restored);
  assert.equal(a.lookup('a.example.org'), 0);
  assert.equal(a.lookup('s.cdn.test'), 0);
  assert.equal(a.lookup('a.s.cdn.test'), undefined);
  assert.equal(a.lookup('notexample.org'), undefined);
  assert.equal(a.lookup('www.cn'), 0);
  assert.equal(validate(data, restored)[0].lines, restored[0].lines);
  assert.equal(validate([{...data[0], lines:['bad.test']}])[0].lines.includes('bad.test'), false);
});

test('reject damaged bytes, illegal labels, scope widening and quota overflow', () => {
  const file = encode('example.org\n+.example.org');
  for (const i of [0,3,4,8,12,16,17,18,file.length-1]) {
    const bad = file.slice();
    bad[i] ^= 1;
    assert.throws(() => decode(bad));
  }
  for (const bad of ['*.example.org','cn','+.localhost','a..org','127.0.0.1','1.2','xn--.org','bad-.org']) {
    assert.throws(() => decode(encode(bad)), bad);
  }
  assert.throws(() => decode(file.slice(0,-1)));
  assert.throws(() => validate([{...item('foo.org'), compiled: store(file)}]));
  const data = serialize([item(Array.from({length: 9000}, (_, i) => '+.a'+i+'.test').join('\n'))])[0];
  assert.throws(() => validate(Array.from({length: 23}, (_, i) => ({...data, name: String(i)}))), /20 万/);
});

test('compiled and legacy lists share priority with manual and nested overrides', () => {
  const rules = [{host:'abc.test', match:'subdomains'}, {host:'login.test', match:'exact'}];
  const raw = [item('+.abc.test\n+.test.example\nlogin.test\n+.cdn.org'),
    item('+.cdn.org\n+.img.cdn.org\nx.cdn.org','b')];
  const a = index(rules,raw);
  for (const lists of [serialize(raw), [raw[0],serialize(raw)[1]]]) {
    const b = index(rules, validate(lists));
    for (const h of ['x.abc.test','abc.test','login.test','s.cdn.org','cdn.org','x.cdn.org','z.img.cdn.org']) {
      assert.equal(b.lookup(h), a.lookup(h), h);
    }
  }
});

// Minimal MRS domain trie with one reversed path, terminal at the host
// (exact), at the trailing ".+" (children) or at both nodes (suffix).
function fixture(host, mask, behavior = 0) {
  const word = n => {
    const data = Buffer.alloc(8);
    data.writeBigUInt64BE(BigInt(n));
    return data;
  };
  const labels = Buffer.from([...host].reverse().join('') + (mask & 2 ? '.+' : ''));
  let topology = 1n << BigInt(labels.length * 2);
  for (let i = 0; i < labels.length; i++) topology |= 1n << BigInt(i * 2 + 1);
  const leaves = ((mask & 1 ? 1n : 0n) << BigInt(host.length)) |
    ((mask & 2 ? 1n : 0n) << BigInt(labels.length));
  return zstdCompressSync(Buffer.concat([Buffer.from([77,82,83,1,behavior]), word(1), word(0),
    Buffer.from([1]), word(1), word(leaves), word(1), word(topology), word(labels.length), labels]));
}

test('offline MRS conversion preserves exact vs suffix and refuses unsupported semantics', () => {
  assert.equal(readMrs(fixture('cdn.test',1)), 'cdn.test');
  assert.deepEqual(compile(fixture('cdn.test',3), true).bytes, compile(Buffer.from('+.cdn.test'), false).bytes);
  assert.throws(() => readMrs(fixture('cdn.test',2)));
  assert.throws(() => readMrs(fixture('*.cdn.test',1)));
  assert.throws(() => readMrs(fixture('cdn.test',1,1)));
  assert.throws(() => readMrs(zstdCompressSync(Buffer.from('invalid'))));
});
