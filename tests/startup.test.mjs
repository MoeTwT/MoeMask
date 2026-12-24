import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';
import '../extension/chrome/accelerate.js';
import '../extension/common/psl.js';
import '../extension/common/rules.js';
import '../extension/common/compiled.js';
import '../extension/common/lists.js';
import '../extension/common/hints.js';
import '../extension/common/isolation.js';
import '../extension/common/profiles.js';

const startup = 'chrome-extension://test/startup.html';

test('packaged dictionaries select only whole suffixes and clean up after both profile paths', () => {
  const files = JSON.parse(execFileSync(process.execPath, ['scripts/compile-fast.cjs', 'extension'], {
    cwd: new URL('..', import.meta.url), maxBuffer: 12 * 1024 * 1024,
    input: JSON.stringify({'profiles/cpu-4.js':'globalThis.hit = true;'}),
  }));
  const ids = JSON.parse(files['fast/ids.json']);
  assert.deepEqual(ids, ['a-com', 'a-other', 'b-com', 'b-other']);
  for (const id of ids) {
    const words = readFileSync(new URL('../extension/chrome/fast/' + id + '.txt', import.meta.url), 'utf8').trim().split(' ');
    const run = path => new vm.Script(files['fast/' + path]);
    const positive = run(id + '.js'), inverse = run('not-' + id + '.js');
    for (const [hostname, expected] of [[words[0], true], [words.at(-1), true],
      ['www.' + words[words.length >> 1] + '.', true], [words[0] + '.invalid', false], ['unlisted.invalid', false]]) {
      for (const scope of [id[0], 'default']) {
        const ctx = vm.createContext({location: {hostname}});
        if (scope === 'default') run('start.js').runInContext(ctx);
        (scope === 'default' ? inverse : positive).runInContext(ctx);
        run(scope + '/profiles/cpu-4.js').runInContext(ctx);
        assert.equal(Boolean(ctx.hit), scope === 'default' ? !expected : expected, hostname);
        run(scope + '/end.js').runInContext(ctx);
        assert.equal(vm.runInContext('Object.getOwnPropertySymbols(globalThis).length', ctx), 0);
      }
    }
  }
});

function plan(fallback, url = startup) {
  const config = MoeRules.defaults();
  config.groups.personal.cpu = '4';
  config.groups.personal.language = '';
  config.groups.reading.language = 'en-US';
  config.rules.push({match:'exact', host:'native.example.org', group:'native'});
  const items = [{group:'personal', text:'+.example.org\nsingle.test'}];
  const lists = {items, ...MoeLists.index(config.rules, items)};
  return MoeProfiles.plan(config, [true, true], 'Chrome/159', new Map(), lists,
    fallback && MoeRules.fallback('reading'), url).headers;
}

function actions(rules, host, method = 'get', type = 'main_frame') {
  return rules.filter(({condition: c}) =>
    (!c.resourceTypes || c.resourceTypes.includes(type)) && !c.excludedResourceTypes?.includes(type) &&
    (!c.requestMethods || c.requestMethods.includes(method)) &&
    (!c.regexFilter || new RegExp(c.regexFilter).test('https://' + host + '/')) &&
    (!c.requestDomains || c.requestDomains.some(d => host === d || host.endsWith('.' + d)))
  ).sort((a, b) => b.priority - a.priority);
}

test('hold only top-level GET with a script, preserving nested exceptions and current profile headers', () => {
  for (const fallback of [true, false]) {
    const cold = plan(fallback);
    const warm = cold.concat(MoeReadyRules(cold));
    for (const host of ['example.org', 'cold.example.org', 'single.test']) {
      const redirect = actions(cold, host)[0];
      assert.equal(redirect.action.type, 'redirect');
      assert.equal(redirect.action.redirect.regexSubstitution, startup + '#\\0');
      assert.equal(actions(warm, host)[0].action.type, 'allow');
      assert.ok(!actions(cold, host, 'post').some(r => r.action.type === 'redirect'));
      assert.ok(!actions(cold, host, 'get', 'sub_frame').some(r => r.action.type === 'redirect'));
    }
    for (const rules of [cold, warm]) {
      assert.equal(actions(rules, 'native.example.org')[0].action.type, 'allow');
    }
    for (const other of ['other.test', 'notexample.org', 'child.single.test']) {
      const ready = actions(warm, other);
      if (fallback) {
        assert.equal(ready[0].action.type, 'modifyHeaders');
        assert.equal(ready[1].action.type, 'allow');
        assert.equal(ready[2].action.type, 'redirect');
      } else assert.equal(actions(cold, other).length, 0);
    }
    assert.equal(MoeReadyRules(plan(fallback, null)).length, 0);
  }
});

test('private startup page never reopens non-web URLs, framed URLs or failed protection', async () => {
  const source = readFileSync(new URL('../extension/chrome/startup.js', import.meta.url), 'utf8');
  const target = 'https://example.org/a?q=1%20x#anchor';
  for (const [url, state, frame, allowed] of [[target, {protection:'normal'}, false, true],
    [target, {protection:'partial', fallbackPending:true}, false, true],
    [target, {protection:'partial', recovered:true}, false],
    [target, {protection:'partial', error:'failed'}, false],
    [target, {protection:'failed'}, false], [target, {}, false], [target, {recovered:true}, false],
    ['javascript:void(0)', {}, false], ['https://user:pass@example.org/', {}, false], [target, {}, true]]) {
    const window = {}, visited = [];
    vm.runInNewContext(source, {window, top:frame ? {} : window, URL,
      document:{getElementById:() => ({})},
      location:{hash:'#' + url, replace:href => visited.push(href)},
      chrome:{runtime:{sendMessage:async () => state}}});
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(visited, allowed ? [target] : []);
  }
});

test('manual startup waits for a normal state and rechecks without sending the destination', async () => {
  const source = readFileSync(new URL('../extension/chrome/startup.js', import.meta.url), 'utf8');
  const window = {}, messages = [], visited = [];
  const elements = Object.fromEntries(
    ['status','address','launch','error','retry','settings','hint'].map(id => [id, {hidden:true, focus() {}}]));
  const normal = {protection:'normal'};
  let state = normal;
  vm.runInNewContext(source, {window, top:window, URL,
    document:{getElementById:id => elements[id]},
    location:{hash:'', replace:href => visited.push(href)},
    chrome:{runtime:{sendMessage:async message => {
      messages.push(JSON.parse(JSON.stringify(message)));
      return state;
    }}}});
  const submit = value => {
    elements.address.value = value;
    return elements.launch.onsubmit({preventDefault() {}});
  };
  assert.ok(elements.launch.hidden);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(elements.launch.hidden, false);
  assert.equal(visited.length, 0);
  for (const input of ['example.org', 'javascript:alert(0)', 'file:///tmp/x', 'https://x@y/', 'http://:p@x/']) {
    await submit(input);
    assert.equal(elements.error.hidden, false);
  }
  assert.deepEqual(messages, [{type:'status'}]);
  const target = 'https://example.org/a?key=abc#section';
  for (state of [null, {}, {protection:'idle'}, {protection:'partial'}, {...normal, fallbackPending:true},
    {...normal, error:'error'}, {...normal, recovered:true}]) {
    await submit(target);
    assert.ok(elements.launch.hidden);
    assert.equal(elements.retry.hidden, false);
    assert.equal(visited.length, 0);
    state = normal;
    await elements.retry.onclick();
    assert.equal(elements.launch.hidden, false);
  }
  await submit(target);
  assert.deepEqual(visited, [target]);
  assert.deepEqual(messages.slice(1), Array(messages.length - 1).fill({type:'refresh'}));
});
