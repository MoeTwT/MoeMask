// Offline maintenance only. The release build never fetches remote code or data.
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/compiled.js';
import '../extension/common/lists.js';

if (!process.argv[2]) throw Error('Expected the extracted domain pack directory');
for (const [id, file, hash] of [
  ['a', 'cn-domain', '379aaff74250462482143d09e3c8aeade2aeb6f4052b7b3bd9d1caca9d9acb96'],
  ['b', 'geolocation-no-cn', '61e52e82e97252f93cf08099c65b1e1e5064f929b71a39172345e41df9c00136'],
]) {
  const data = readFileSync(join(process.argv[2], file + '.mmr'));
  if (createHash('sha256').update(data).digest('hex') !== hash) throw Error('Unexpected snapshot ' + file);
  const entries = MoeLists.selectBroad(MoeLists.binaryPreview(data), new Set()).text.split('\n');
  // Keep only disjoint trees. Nested members still take the standard path
  // so that no exclusion for a missing ancestor can suppress a known child.
  const domains = new Set(entries.filter(line => line.startsWith('+.')).map(line => line.slice(2)));
  const hosts = [...domains].filter(host => {
    if (!host.includes('.')) return false;
    for (let i = host.indexOf('.'); i !== -1; i = host.indexOf('.', i + 1)) {
      if (domains.has(host.slice(i + 1))) return false;
    }
    return true;
  });
  for (const part of ['com', 'other']) {
    const names = hosts.filter(host => host.endsWith('.com') === (part === 'com'));
    writeFileSync(new URL('../extension/chrome/fast/' + id + '-' + part + '.txt', import.meta.url),
      names.sort().join(' ') + '\n');
    console.log(id, part, names.length);
  }
}
