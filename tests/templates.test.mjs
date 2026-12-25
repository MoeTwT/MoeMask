import assert from 'node:assert/strict';
import {test} from 'node:test';
import '../extension/common/rules.js';
import '../extension/common/templates.js';

test('presets fill only group protection fields and preserve custom identifiers and per-site overrides', () => {
  const {presets} = MoeTemplates;
  assert.deepEqual(Object.keys(presets), ['standard', 'enhanced', 'strict']);
  for (const values of Object.values(presets)) {
    assert.deepEqual(Object.keys(values).sort(), Object.keys(MoeRules.protections).sort());
    const config = MoeRules.defaults();
    config.rules.push({host: 'example.com', match: 'exact', group: 'personal', canvas: 'block'});
    Object.assign(config.groups.personal, {ua: 'firefox', language: 'ja-JP'}, values);
    const saved = MoeRules.validate(config);
    assert.equal(saved.groups.personal.ua, 'firefox');
    assert.equal(saved.groups.personal.language, 'ja-JP');
    assert.equal(saved.groups.personal.canvas, 'site');
    assert.equal(MoeRules.resolve(saved, 'example.com').canvas, 'block');
    assert.deepEqual(saved.groups.reading, MoeRules.defaults().groups.reading);
  }
  assert.equal(presets.standard.localFonts, '');
  assert.equal(presets.strict.localFonts, 'block');
  assert.equal(presets.standard.frames, '');
  assert.equal(presets.enhanced.frames, 'same');
  assert.equal(presets.strict.resources, 'same');
  assert.equal(presets.strict.workers, 'block');
});

test('preview is inert, apply fills only the selected form, and saving requires confirmation until reset', t => {
  function node(tag, text) {
    return {
      tag, textContent: text, dataset: {}, children: [],
      append(...items) { this.children.push(...items); },
      before(item) { this.panel = item; },
      setAttribute(key, value) { this[key] = value; },
    };
  }
  const fields = {saveGroups: {disabled: true}, personalName: {value: '工作'}, personalFingerprint: node('details')};
  const writes = [], prompts = [];
  globalThis.MoeUI = {node, $: id => fields[id]};
  globalThis.confirm = message => { prompts.push(message); return false; };
  t.after(() => { delete globalThis.MoeUI; delete globalThis.confirm; });
  MoeTemplates.install('personal', (id, values) => writes.push([id, values]));
  const controls = fields.personalFingerprint.panel.children;
  const choices = controls.find(item => item.role === 'group');
  choices.children[2].onclick();
  assert.equal(writes.length, 0);
  assert.equal(fields.saveGroups.disabled, true);
  assert.equal(MoeTemplates.confirmSave(), true);
  controls.find(item => item.tag === 'button').onclick();
  assert.deepEqual(writes, [['personal', MoeTemplates.presets.strict]]);
  assert.equal(fields.saveGroups.disabled, false);
  assert.equal(MoeTemplates.confirmSave(), false);
  assert.equal(MoeTemplates.confirmSave(), false);
  assert.match(prompts[0], /工作 · 严格/);
  MoeTemplates.reset('personal');
  assert.equal(MoeTemplates.confirmSave(), true);
  assert.equal(prompts.length, 2);
});
