'use strict';

// Bundle fixed entry points ahead of time. Neither eval nor inline scripts are
// needed at runtime, and the main world receives only the chosen values.
const {readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const {Script} = require('node:vm');
const root = resolve(process.argv[2], 'common');
require(join(root, 'rules.js'));
require(join(root, 'profiles.js'));
const files = Object.create(null);
const inject = field => readFileSync(join(__dirname, 'inject', field + '.js'), 'utf8').trim();
for (const {field, path, value, handlers} of MoeProfiles.presets()) {
  if (!/^profiles\/[A-Za-z0-9_+-]+\.js$/.test(path) || path in files) throw Error(path);
  const fn = inject(field);
  const args = [JSON.stringify(value)];
  if (handlers) args.push('{' + handlers.map(name => name + ':' + inject(name)).join(',') + '}');
  const source = "'use strict';\n" + fn + '(' + args.join(',') + ');\n';
  new Script(source, {filename: path});
  files[path] = source;
}
// Reuse one clock implementation for all additional IANA names.
require(join(root, 'exit-zone.js'));
const marker = "Symbol.for('MoeMask.exitZone')";
for (const zone of MoeExitZone.zones) {
  if (Object.hasOwn(MoeRules.fingerprints.timezone, zone)) continue;
  const path = 'profiles/zone-' + zone.replaceAll('/', '_') + '.js';
  if (!/^profiles\/[A-Za-z0-9_-]+\.js$/.test(path) || path in files) throw Error(zone);
  files[path] = "'use strict';\nObject.defineProperty(globalThis, " + marker +
    ", {configurable:true, value:" + JSON.stringify(zone) + "});\n";
}
files['profiles/zone-apply.js'] = `'use strict';
(() => {
  const key = ${marker};
  const zone = globalThis[key];
  Reflect.deleteProperty(globalThis, key);
  if (typeof zone === 'string') ${inject('timezone')}(zone);
})();
`;
new Script(files['profiles/zone-apply.js']);
process.stdout.write(JSON.stringify(files));
