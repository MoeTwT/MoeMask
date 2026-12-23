import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/navigation.js';

const {settings, decision, install} = MoeNavigation;

test('warnings use the current authorized grouping with manual exceptions ahead of lists', () => {
  const config = MoeRules.defaults();
  config.rules = [
    {host:'first.test', match:'domain', group:'personal'},
    {host:'login.first.test', match:'exact', group:'native'},
    {host:'second.test', match:'domain', group:'reading'},
    {host:'offline.test', match:'domain', group:'reading'},
  ];
  const context = {config, granted:[true,false,true,false],
    lists: {items:[{group:'reading'}], lookup: host => ['cdn.test','first.test'].includes(host) ? 0 : undefined}};
  const check = (host, options = {enabled:true}) => decision(context, settings(options), 'first.test', host);
  assert.equal(check('cdn.test'), 'cross');
  assert.equal(check('cdn.test', {enabled:'true'}), 'off');
  assert.equal(check('sub.first.test'), 'pass');
  assert.equal(check('login.first.test'), 'pass');
  assert.equal(check('login.first.test', {enabled:true, unknown:true}), 'unknown');
  assert.equal(check('second.test'), 'cross');
  assert.equal(check('offline.test', {enabled:true, unknown:true}), 'unknown');
  assert.equal(check('second.test.evil.test'), 'pass');
  context.error = 'failed';
  assert.equal(check('second.test'), 'off');
});

test('a declined cross-group click stops navigation without sending path, query or fragment', async () => {
  const listeners = {}, messages = [], prompts = [];
  class Anchor {
    constructor() { this.href = 'https://b.test/secret?value=1#hash'; }
    hasAttribute(key) { return key === 'href'; }
  }
  const runtime = {onMessage:{addListener() {},removeListener() {}}, async sendMessage(data) {
    messages.push(data);
    return 'cross';
  }};
  const script = vm.runInNewContext('(' + install.toString() + ')', {
    location:{hostname:'a.test'}, chrome:{runtime}, URL, AbortController,
    HTMLAnchorElement:Anchor, HTMLAreaElement:class {}, addEventListener:(name, fn) => {listeners[name] = fn;},
    confirm:text => {prompts.push(text); return false;},
  });
  assert.equal(script('wrong.test'), false);
  assert.equal(script('a.test'), true);
  const event = {isTrusted:true, composedPath:() => [new Anchor()],
    preventDefault() {this.blocked = true;}, stopImmediatePropagation() {this.stopped = true;}};
  listeners.pointerover({...event,isTrusted:false});
  assert.equal(messages.length, 0);
  listeners.pointerover(event);
  await new Promise(resolve => setImmediate(resolve));
  listeners.click(event);
  assert.ok(event.stopped && event.blocked);
  assert.match(prompts[0], /另一个分组/);
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [{type:'linkCheck', host:'b.test'}]);
  assert.doesNotMatch(prompts[0], /secret|value|hash/);
});

test('only a grouped default counts as a shared identity, below manual and list overrides', () => {
  const config = MoeRules.defaults();
  config.rules.push({host:'native.test', match:'exact', group:'native'});
  const context = {config, granted:[true], resolve:MoeRules.resolver(config),
    lists:{lookup: host => host === 'listed.test' ? 0 : undefined, items:[{group:'reading'}]}};
  const check = (source, target) => decision(context, {enabled:true, unknown:true}, source, target);
  for (const mode of ['site', 'strict', 'personal']) {
    context.fallbackMode = mode;
    context.fallback = MoeRules.fallback(mode);
    assert.equal(check('listed.test', 'other.test'), mode === 'personal' ? 'cross' : 'unknown');
    assert.equal(check('other.test', 'listed.test'), mode === 'personal' ? 'cross' : 'off');
    assert.equal(check('listed.test', 'native.test'), 'unknown');
  }
});
