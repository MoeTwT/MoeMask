// Node 24+, no downloads. Read MRS v1 domain sets or ordinary domain lists.
import {readFileSync, statSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {zstdDecompressSync} from 'node:zlib';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/compiled.js';
import '../extension/common/lists.js';

function check(ok) {
  if (!ok) throw Error('MRS 文件无效、超限或版本不受支持。');
}

// DomainSet v1 stores a breadth-first trie of reversed keys. Its two
// bitmaps use little-endian bit positions inside big-endian 64-bit words.
export function readMrs(input) {
  const limit = MoeCompiled.maxBytes;
  check(input.length <= limit);
  const data = zstdDecompressSync(input, {maxOutputLength: 3 * limit});
  check(data.length >= 22 && data.readUInt32BE(0) === 0x4d525301);
  if (data[4] !== 0) throw Error('只支持 MRS 域名规则集。');
  let pos = 5;
  function integer() {
    check(pos + 8 <= data.length);
    const n = Number(data.readBigUInt64BE(pos));
    pos += 8;
    check(n <= data.length * 64);
    return n;
  }
  function block(width) {
    const size = integer() * width;
    check(pos + size <= data.length);
    const slice = data.subarray(pos, pos + size);
    pos += size;
    return slice;
  }
  const count = integer();
  check(count > 0 && count <= MoeCompiled.maxEntries);
  block(1); // reserved
  check(data[pos++] === 1);
  const leaves = block(8), topology = block(8), labels = block(1);
  const nodes = labels.length + 1;
  check(pos === data.length && nodes > 1 && nodes <= limit * 2);
  check(leaves.length === Math.ceil(nodes / 64) * 8);
  check(topology.length === Math.ceil((2 * nodes - 1) / 64) * 8);
  const bit = (array, n) => array[(n >>> 3) ^ 7] & (1 << (n & 7));
  const parents = new Uint32Array(nodes);
  const exact = new Set(), suffix = new Set();
  let next = 1, cursor = 0, total = 0;
  for (let id = 0; id < nodes; id++) {
    check(id < next);
    if (bit(leaves, id)) {
      let key = '';
      for (let at = id; at; at = parents[at]) {
        check(key.length < 255);
        key += String.fromCharCode(labels[at - 1]);
      }
      total += key.length;
      check(total <= 2 * limit && key && !/[\s,#/]/.test(key));
      if (key.includes('*')) throw Error('包含无法等价转换的单级通配符。');
      const domain = key.startsWith('+.');
      const host = domain ? key.slice(2) : key;
      check(/^[a-z0-9_-][a-z0-9._-]*$/i.test(host));
      (domain ? suffix : exact).add(host);
      check(exact.size <= count && suffix.size <= count);
    }
    let last = -1;
    while (!bit(topology, cursor++)) {
      check(next < nodes && labels[next - 1] > last);
      last = labels[next - 1];
      parents[next++] = id;
    }
  }
  check(next === nodes && exact.size);
  for (const host of suffix) {
    if (!exact.has(host)) throw Error('包含仅限子域的规则，无法等价转换。');
  }
  return Array.from(exact, host => (suffix.has(host) ? '+.' : '') + host).join('\n');
}

export function compile(data, mrs) {
  if (data.length > MoeCompiled.maxBytes) throw Error('输入文件超过 5 MB。');
  const text = mrs ? readMrs(data) : new TextDecoder('utf-8', {fatal: true}).decode(data);
  const parsed = MoeLists.parse(text);
  const bytes = MoeCompiled.encode(parsed.text);
  MoeCompiled.decode(bytes);
  return {bytes, parsed};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [from, to] = process.argv.slice(2);
    if (!from || !to?.endsWith('.mmr')) throw Error('node scripts/compile-list.mjs input.list output.mmr');
    const stat = statSync(from);
    if (!stat.isFile() || stat.size > MoeCompiled.maxBytes) throw Error('请选择 5 MB 以内的文件。');
    const {bytes, parsed} = compile(readFileSync(from), /\.mrs$/i.test(from));
    writeFileSync(to, bytes, {flag: 'wx'});
    console.log(`已编译 ${parsed.count} 条，跳过 ${parsed.skipped} 条，重复 ${parsed.duplicates} 条，${bytes.length} 字节。`);
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
