import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source = name => readFileSync(new URL('../extension/common/' + name, import.meta.url), 'utf8');
async function page(uiLanguage) {
  const requests = [];
  const ctx = vm.createContext({
    chrome: {storage:{local:{get:async () => ({uiLanguage})}}, runtime:{getURL:path=>'chrome-extension://test/' + path}},
    fetch:async url => {
      requests.push(url);
      const path = new URL(url).pathname;
      assert.match(path, /^\/locales\/(en|ru|fa)\.json$/);
      return {ok:true,json:async () => JSON.parse(source(path.slice(1)))};
    }, URL,
  });
  vm.runInContext(source('i18n.js'),ctx);
  await ctx.MoeI18n.ready;
  for (const name of ['rules.js','navigation.js','check.js']) vm.runInContext(source(name), ctx);
  return {ctx, requests};
}

test('default UI only opens packaged English and invalid settings cannot select an arbitrary resource', async () => {
  for (const value of [undefined, '__proto__', '../a', 'https://example.org/messages']) {
    const {ctx, requests} = await page(value);
    assert.equal(ctx.MoeI18n.t('隐私设置'),'Privacy settings');
    assert.equal(ctx.MoeI18n.t('constructor'),'constructor');
    assert.deepEqual(requests,['chrome-extension://test/locales/en.json']);
  }
});

test('UI translations leave saved names, site language and probe comparisons intact', async () => {
  for (const language of ['en','ru','fa','zh-CN']) {
    const {ctx:{MoeI18n:i18n,MoeRules:rules,MoeCheck:check,MoeNavigation:nav}} = await page(language);
    const config = rules.defaults();
    config.groups.personal.name = '隐私设置';
    config.groups.personal.language = 'ja-JP';
    config.rules.push({match:'exact',host:'example.org',group:'personal'});
    const saved = rules.validate(config);
    assert.equal(saved.groups.personal.name,'隐私设置');
    assert.equal(rules.resolve(saved,'example.org').language,'ja-JP');
    assert.equal(check.compare('读取失败','de-DE'), i18n.t('未验证'));
    assert.equal(check.reading('cpu','访问被拒'),i18n.t('访问被拒'));
    assert.equal(check.reading('ua','隐私设置'),'隐私设置');
    assert.equal(nav.prompts()['目标属于另一个分组。'],i18n.t('目标属于另一个分组。'));
    if (language !== 'zh-CN') {
      assert.doesNotMatch(check.reading('frameCheck','2 个同源框架 · 差异项 平台、语言'),/[一-龥]/);
    }
  }
});
