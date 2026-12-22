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
for (const {field, path, value} of MoeProfiles.presets()) {
  if (!/^profiles\/[A-Za-z0-9_+-]+\.js$/.test(path) || path in files) throw Error(path);
  const fn = readFileSync(join(__dirname, 'inject', field + '.js'), 'utf8').trim();
  const source = "'use strict';\n" + fn + '(' + JSON.stringify(value) + ');\n';
  new Script(source, {filename: path});
  files[path] = source;
}
process.stdout.write(JSON.stringify(files));
