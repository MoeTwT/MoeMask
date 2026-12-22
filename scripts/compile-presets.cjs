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
process.stdout.write(JSON.stringify(files));
