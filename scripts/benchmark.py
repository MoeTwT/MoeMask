"""Time a local compiled list in a disposable profile. No test sites are opened."""
import argparse
import base64
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from selenium.webdriver.support.ui import WebDriverWait

from smoke import install


def measure(browser, package, path, fallback):
    payload = base64.b64encode(path.read_bytes()).decode('ascii')
    with TemporaryDirectory() as tmp, install(browser, package, Path(tmp), grant_tracking=True) as (driver, _):
        driver.set_script_timeout(240)
        wait = WebDriverWait(driver, 15)
        wait.until(lambda d: d.find_element('id', 'toggleTracking').is_enabled())
        if browser == 'firefox':
            # Use a user gesture for the optional HTTP(S) grant, then restore tracking.
            for status in ['已开启', '已关闭']:
                driver.find_element('id', 'toggleTracking').click()
                wait.until(lambda d: d.find_element('id', 'trackingState').text == status)
        result = driver.execute_async_script("""
          const [raw, fallback, done] = arguments, {api} = MoeUI;
          (async () => {
            if (!await api.permissions.contains({origins:MoeLists.all})) throw Error('No broad grant');
            const config = MoeRules.defaults();
            Object.assign(config.groups.personal, {language:'zh-CN', cpu:'4'});
            const clean = MoeLists.selectBroad(MoeLists.binaryPreview(MoeCompiled.bytes(raw)), new Set());
            const compiled = clean.compiled ?? MoeCompiled.store(MoeCompiled.encode(clean.text));
            const domainLists = [{name:'sample', group:'personal', compiled}];
            const stats = {domains:clean.count, fallback};
            async function time(type, count, edit) {
              const samples = [];
              for (let i = 0; i < count; i++) {
                const start = performance.now();
                if (edit) await api.storage.local.set(edit(i));
                const state = await api.runtime.sendMessage({type});
                if (state.error || state.protection !== 'normal') throw Error(state.error || state.protection);
                samples.push(performance.now() - start);
              }
              return +samples.sort((a,b) => a-b)[Math.floor(count/2)].toFixed(2);
            }
            stats.applyMs = await time('refresh', 1, () => ({config, domainLists, fallback}));
            stats.scripts = (await api.scripting.getRegisteredContentScripts()).length;
            stats.networkRules = (await api.declarativeNetRequest.getDynamicRules()).length;
            stats.statusMs = await time('status', 11);
            stats.refreshMs = await time('refresh', 5);
            stats.renameMs = await time('refresh', 5, i => {
              config.groups.personal.name = 'group' + i;
              return {config};
            });
            return stats;
          })().then(done, e => done({error:e.message}));
        """, payload, fallback)
        if 'error' in result:
            raise RuntimeError(result['error'])
        print(json.dumps(result), flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('list', type=Path, help='local .mmr file')
    parser.add_argument('--browser', required=True, choices=('chrome', 'firefox'))
    parser.add_argument('--fallback', default='native', choices=('native', 'personal', 'site', 'strict'))
    args = parser.parse_args()
    bundle, = Path('dist').glob(f'MoeMask-{args.browser}-*.zip')
    measure(args.browser, bundle, args.list, args.fallback)
