'use strict';

// MMR v1: little-endian header, then suffix-sorted, front-coded ASCII hosts.
// Each record stores one shared suffix length, prefix length and scope mask.
// No permissions, source URLs, group names or executable content in a file.
globalThis.MoeCompiled = (() => {
  const tr = globalThis.MoeI18n?.t ?? (message => message);
  const header = 16, magic = 0x01524d4d;
  const maxBytes = 5 * 1024 * 1024, maxEntries = 200000;
  const fileLimit = header + maxBytes + 2 * maxEntries + 1;
  const table = Uint32Array.from({length: 256}, (_, value) => {
    for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    return value;
  });
  function checksum(data) {
    let crc = -1;
    for (let i = header; i < data.length; i++) crc = (crc >>> 8) ^ table[(crc ^ data[i]) & 255];
    return (crc ^ -1) >>> 0;
  }
  function ensure(test) {
    if (!test) throw Error(tr('编译规则集损坏、超限或版本不受支持，请重新导出 .mmr 文件。'));
  }
  function compare(a, b) {
    for (let i = 1; i <= Math.min(a.length, b.length); i++) {
      const diff = a.charCodeAt(a.length - i) - b.charCodeAt(b.length - i);
      if (diff) return diff;
    }
    return a.length - b.length;
  }

  // Input is already normalized by the text parser or the binary reader.
  function encode(text) {
    ensure(typeof text === 'string' && text.length && text.length <= maxBytes);
    const scopes = new Map();
    const lines = text.split('\n');
    ensure(lines.length <= maxEntries);
    for (const line of lines) {
      const suffix = line.startsWith('+.');
      const host = suffix ? line.slice(2) : line;
      ensure(host.length > 0 && host.length <= 253);
      scopes.set(host, (scopes.get(host) || 0) | (suffix ? 2 : 1));
    }
    const bytes = new Uint8Array(header + text.length + 2 * lines.length + 1);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, magic, true);
    view.setUint32(4, lines.length, true);
    view.setUint32(8, text.length, true);
    let previous = '', offset = header;
    for (const host of [...scopes.keys()].sort(compare)) {
      let n = 0;
      while (n < previous.length && previous[previous.length - 1 - n] === host[host.length - 1 - n]) n++;
      bytes[offset++] = n;
      bytes[offset++] = host.length - n;
      bytes[offset++] = scopes.get(host);
      for (let j = 0; j < host.length - n; j++) bytes[offset++] = host.charCodeAt(j);
      previous = host;
    }
    const result = bytes.slice(0, offset);
    new DataView(result.buffer).setUint32(12, checksum(result), true);
    return result;
  }

  // Binary input is untrusted even after a checksum succeeds. This fast path
  // accepts canonical ASCII only. Delegate IDNA and numeric endings to URL.
  const hostname = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;
  function decode(data) {
    ensure(data instanceof Uint8Array && data.length >= header && data.length <= fileLimit);
    const view = new DataView(data.buffer, data.byteOffset, data.length);
    const count = view.getUint32(4, true), size = view.getUint32(8, true);
    ensure(view.getUint32(0, true) === magic && count > 0 && count <= maxEntries && size <= maxBytes);
    ensure(view.getUint32(12, true) === checksum(data));
    let offset = header, previous = '', length = -1;
    const lines = [];
    while (offset < data.length) {
      const shared = data[offset++], prefix = data[offset++], mask = data[offset++];
      ensure(shared <= previous.length && prefix && prefix + shared <= 253 &&
        offset + prefix <= data.length && mask >= 1 && mask <= 3);
      const host = String.fromCharCode(...data.subarray(offset, offset + prefix)) +
        (shared ? previous.slice(-shared) : '');
      offset += prefix;
      ensure(compare(previous, host) < 0 && hostname.test(host));
      ensure(host.includes('.') || (mask === 2 && MoePublicSuffixes.has(host)));
      if (host.includes('xn--') || /(?:^|\.)(?:[0-9]+|0x[0-9a-f]*)$/.test(host)) {
        ensure(!/^\d+\.\d+\.\d+\.\d+$/.test(host) && MoeRules.normalizeHost(host) === host);
      }
      if (mask & 1) { lines.push(host); length += host.length + 1; }
      if (mask & 2) { lines.push('+.' + host); length += host.length + 3; }
      ensure(length <= size && lines.length <= count);
      previous = host;
    }
    ensure(lines.length === count && length === size);
    return {lines, length};
  }

  // Chrome storage.local serializes JSON, so keep the binary as base64 there.
  function store(data) {
    if (data.toBase64) return data.toBase64();
    let raw = '';
    for (let i = 0; i < data.length; i += 8192) {
      raw += String.fromCharCode(...data.subarray(i, i + 8192));
    }
    return btoa(raw);
  }
  function bytes(value) {
    ensure(typeof value === 'string' && value.length <= Math.ceil(fileLimit / 3) * 4);
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(value);
    const raw = atob(value), data = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
    return data;
  }
  return Object.freeze({encode, decode, store, bytes, fileLimit, maxBytes, maxEntries});
})();
