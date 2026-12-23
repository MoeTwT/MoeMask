'use strict';

// Only public, validated domains become lookup data. User lists and preferences
// cannot supply executable source. Use separate gated copies because Chromium
// deduplicates identical JS file paths across registrations in one frame.
const {readFileSync, readdirSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {Script} = require('node:vm');
const root = resolve(process.argv[2], 'chrome', 'fast');
const guard = readFileSync(join(__dirname, 'inject', 'dictionary.js'), 'utf8').trim();
const files = Object.create(null);
const ids = [];
const valid = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
for (const file of readdirSync(root).sort()) {
  if (file === 'LICENSE.txt' || file === 'NOTICE.txt') continue;
  const match = /^([ab]-(com|other))\.txt$/.exec(file);
  if (!match) throw Error(file);
  const [, id, part] = match;
  const data = readFileSync(join(root, file), 'utf8').trim();
  let last = '';
  const seen = new Set(data.split(' '));
  for (const host of data.split(' ')) {
    if (host <= last || host.length > 253 || !host.includes('.') || !host.split('.').every(s => valid.test(s)) ||
        host.endsWith('.com') !== (part === 'com')) throw Error('Invalid dictionary ' + file);
    for (let i = host.indexOf('.'); i !== -1; i = host.indexOf('.', i + 1)) {
      if (seen.has(host.slice(i + 1))) throw Error('Overlapping entries in ' + file);
    }
    last = host;
  }
  ids.push(id);
  for (const inverse of [false, true]) {
    const scope = inverse ? 'default' : id[0];
    const source = "'use strict';\n" + guard + '(' + JSON.stringify(scope) + ',' + JSON.stringify(data + ' ') + ');\n';
    new Script(source, {filename:file});
    files['fast/' + (inverse ? 'not-' : '') + id + '.js'] = source;
  }
}
files['fast/ids.json'] = JSON.stringify(ids);
files['fast/start.js'] = "Object.defineProperty(globalThis, Symbol.for('MoeMask.default'), {value:true, configurable:true});\n";
const presets = JSON.parse(readFileSync(0, 'utf8'));
for (const scope of ['a','b','default']) {
  const key = "Symbol.for('MoeMask." + scope + "')";
  files['fast/' + scope + '/end.js'] = 'Reflect.deleteProperty(globalThis, ' + key + ');\n';
  for (const [name, source] of Object.entries(presets)) {
    const test = 'Object.getOwnPropertyDescriptor(globalThis, ' + key + ')?.configurable === true && globalThis[' + key + '] === true';
    files['fast/' + scope + '/' + name] = "'use strict';\nif (" + test + ") {\n" + source + '}\n';
  }
}
process.stdout.write(JSON.stringify(files));
