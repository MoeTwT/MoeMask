"""Install built packages in disposable browser profiles and exercise real APIs."""
import argparse
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from uuid import uuid4
from zipfile import ZipFile

from selenium import webdriver
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.ui import WebDriverWait


class Probe(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith('/third-'):
            self.server.observed.add(self.path)
            self.send_response(200)
            self.send_header('Content-Type', 'application/javascript' if self.path.endswith('script') else 'text/html')
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            return
        if self.path == '/asset':
            self.server.asset = self.headers.get('User-Agent'), self.headers.get('Accept-Language')
        if self.path == '/':
            self.server.language = self.headers.get('Accept-Language')
            self.server.ua = self.headers.get('User-Agent')
        if self.path == '/frame':
            self.server.frame = self.headers.get('User-Agent'), self.headers.get('Accept-Language')
        if self.path in ('/', '/frame', '/probe'):
            self.server.hints[self.path] = {k.lower(): v for k, v in self.headers.items()
                                            if k.lower().startswith('sec-ch-ua')}
        self.send_response(200)
        self.send_header('Accept-CH', 'Sec-CH-UA-Arch, Sec-CH-UA-Platform-Version')
        self.send_header('Content-Security-Policy', "object-src 'none'; img-src 'none'")
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        if self.path == '/probe':
            return
        # Capture values synchronously, before any deferred or load handlers.
        self.wfile.write(b'''<!doctype html><script>
        window.first = {
          ua: navigator.userAgent, platform: navigator.platform,
          language: navigator.language, languages: Array.from(navigator.languages),
          screen: [screen.width, screen.height, screen.availWidth, screen.availHeight],
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          offset: new Date('2026-07-01T00:00:00Z').getTimezoneOffset(),
          cpu: navigator.hardwareConcurrency, memory: navigator.deviceMemory ?? null,
          touch: navigator.maxTouchPoints
        };
        function probe(fn) {
          try { fn(); return 'ok'; } catch (e) { return e.name; }
        }
        const drawing = document.createElement('canvas');
        const ctx = drawing.getContext('2d');
        ctx.fillRect(0,0,1,1);
        window.guards = {
          uaData: typeof navigator.userAgentData,
          highEntropy: typeof window.NavigatorUAData?.prototype.getHighEntropyValues,
          pixel: probe(() => ctx.getImageData(0,0,1,1)),
          encode: probe(() => drawing.toDataURL()),
          gl: !!document.createElement('canvas').getContext('webgl'),
          offline: probe(() => new OfflineAudioContext(1, 128, 44100)),
          worker: probe(() => {
            const src = URL.createObjectURL(new Blob(['close()'], {type:'text/javascript'}));
            new Worker(src).terminate();
            URL.revokeObjectURL(src);
          }),
        };
        </script><body style="font-family: sans-serif"><p>Test page</p></body>''')

    def log_message(self, *args):
        pass


def engine_preset(driver):
    return 'Chrome/158.' if driver.name == 'chrome' else 'Firefox/161.'


def open_page(driver, address):
    driver.get(address)
    WebDriverWait(driver, 15).until(lambda d: d.execute_script(
        "return !!globalThis.MoeI18n && !document.documentElement.classList.contains('localizing')"))
    assert not driver.find_elements('css selector', 'body > [role=alert]'), address


@contextmanager
def install(browser, package, folder, *, grant_test_site=False, grant_tracking=False):
    with ZipFile(package) as zip_file:
        zip_file.extractall(folder)
    manifest = json.loads((folder / 'manifest.json').read_text())
    if browser == 'chrome':
        if grant_tracking:
            # Disposable automation profile for the explicit all-sites opt-in only.
            manifest['host_permissions'] = manifest.pop('optional_host_permissions')
            manifest['optional_permissions'].remove('webRequest')
            manifest['permissions'].append('webRequest')
            (folder / 'manifest.json').write_text(json.dumps(manifest))
        if grant_test_site:
            # Chrome cannot confirm native permission prompts headlessly. Use an
            # additional throwaway copy with only the loopback test site granted.
            manifest['permissions'].append('privacy')
            manifest.pop('optional_permissions')
            manifest['host_permissions'] = [scheme + '://' + host + '/*'
                                            for scheme in ('http', 'https')
                                            for host in ('127.0.0.1', 'localhost', '*.portal.test', '*.assets.test')]
            (folder / 'manifest.json').write_text(json.dumps(manifest))
        options = webdriver.ChromeOptions()
        options.enable_webextensions = True
        options.enable_bidi = True
        # Keep confirmation dialogs open long enough to assert their text and cancel.
        options.set_capability('unhandledPromptBehavior', 'ignore')
        options.add_argument('--headless')
        options.add_argument('--no-proxy-server')
        options.add_argument('--host-resolver-rules=MAP *.test 127.0.0.1')
        if os.getenv('CHROME_BIN'):
            options.binary_location = os.environ['CHROME_BIN']
        driver = webdriver.Chrome(options=options)
    else:
        uuid = str(uuid4())
        gecko_id = manifest['browser_specific_settings']['gecko']['id']
        options = webdriver.FirefoxOptions()
        options.add_argument('-headless')
        options.set_preference('network.dns.localDomains', 'portal.test,a.b.portal.test,s1.assets.test,fresh.test')
        options.set_preference('network.proxy.type', 0)
        options.set_preference('dom.security.https_first', False)
        if os.getenv('FIREFOX_BIN'):
            options.binary_location = os.environ['FIREFOX_BIN']
        options.set_preference('extensions.webextensions.uuids', json.dumps({gecko_id: uuid}))
        options.set_preference('extensions.webextOptionalPermissionPrompts', False)
        # Geckodriver needs this to navigate to the temporary add-on's options page.
        driver = webdriver.Firefox(service=Service(service_args=['--allow-system-access']), options=options)
    try:
        print(browser, driver.capabilities['browserVersion'], package.name, flush=True)
        if browser == 'chrome':
            key = driver.install_web_extension(str(folder)).id
            url = 'chrome-extension://' + key
        else:
            addon = driver.install_web_extension(str(package.resolve()), permanent=False)
            assert addon.id == gecko_id
            url = 'moz-extension://' + uuid
        driver.set_script_timeout(10)
        open_page(driver, url + '/options.html')
        yield driver, url
    finally:
        driver.quit()


def language(driver, code):
    driver.execute_script("""
      const select = document.getElementById('uiLanguage');
      window.confirm = () => true;
      select.value = arguments[0];
      select.dispatchEvent(new Event('change'));
    """, code)
    WebDriverWait(driver, 15).until(lambda d: d.execute_script("""
      return document.documentElement.lang === arguments[0] &&
        !document.documentElement.classList.contains('localizing') &&
        document.getElementById('uiLanguage')?.value === arguments[0] &&
        document.getElementById('personalName')?.value;
    """, code))


def check_languages(driver):
    assert driver.find_element('tag name', 'h1').text == 'Privacy settings'
    for code in ['ru', 'fa', 'zh-CN']:
        language(driver, code)
        if code != 'zh-CN':
            assert not re.search('[一-龥]', driver.find_element('tag name', 'h1').text)
        assert driver.execute_script("return document.documentElement.dir") == ('rtl' if code == 'fa' else 'ltr')
        assert driver.find_element('id', 'uiLanguageLabel').text == {
            'ru': 'Язык интерфейса', 'fa': 'زبان رابط کاربری', 'zh-CN': '界面语言'}[code]
        assert not driver.execute_script("return performance.getEntriesByType('resource').some(r => /^https?:/.test(r.name))")
        assert driver.execute_async_script("""
          MoeUI.api.storage.local.get(['uiLanguage','config']).then(
            data => arguments[0](data.uiLanguage === document.documentElement.lang && !data.config));
        """)
    print('Default English, Russian, Persian RTL and Chinese switch without site settings changes')


def check(driver, url):
    wait = WebDriverWait(driver, 10)
    wait.until(lambda d: d.execute_script("return !!globalThis.MoeRules && !!globalThis.MoeUI"))
    wait.until(lambda d: d.find_element('css selector', '[data-rtc="limit"]').is_enabled())
    state = driver.execute_async_script("MoeUI.api.runtime.sendMessage({type:'status'}).then(arguments[0])")
    assert state['rtc']['level'] == 'permission_required', state
    assert not state.get('error'), state
    grants = driver.execute_async_script('MoeUI.api.permissions.getAll().then(arguments[0])')
    assert not grants['origins'] and 'privacy' not in grants['permissions'], grants
    # A saved choice alone must not activate an all-sites profile.
    pending = driver.execute_async_script("""
      const done = arguments[0], {api} = MoeUI;
      (async () => {
        await api.storage.local.set({fallback: 'site'});
        const state = await api.runtime.sendMessage({type: 'refresh'});
        const scripts = await api.scripting.getRegisteredContentScripts();
        const rules = await api.declarativeNetRequest.getDynamicRules();
        await api.storage.local.remove('fallback');
        await api.runtime.sendMessage({type: 'refresh'});
        done([state.fallbackPending, scripts.length, rules.length]);
      })().catch(e => done({error: e.message}));
    """)
    assert pending == [True, 0, 0], pending
    version = 'v' + driver.execute_script('return MoeUI.api.runtime.getManifest().version')
    assert driver.find_element('id', 'buildVersion').text == version
    assert driver.find_element('css selector', '.aboutLink').get_attribute('href') == url + '/about.html'
    open_page(driver, url + '/popup.html')
    wait.until(lambda d: d.find_element('css selector', '[data-rtc="limit"]').is_enabled())
    assert driver.find_element('id', 'host').text == '此页面不可用'
    assert driver.find_element('id', 'buildVersion').text == version
    # ChromeDriver can hide extension targets from window_handles. Verify
    # the popup's real tab through the tabs API before inspecting its content.
    driver.find_element('id', 'aboutPage').click()
    tab = wait.until(lambda d: d.execute_async_script("""
      const api = MoeUI.api, done = arguments[0];
      api.tabs.query({}).then(tabs => done(tabs.find(t => t.url === api.runtime.getURL('about.html'))?.id));
    """))
    driver.execute_async_script("MoeUI.api.tabs.remove(arguments[0]).then(() => arguments[1](true))", tab)
    open_page(driver, url + '/about.html')
    wait.until(lambda d: d.find_element('id', 'version').text == version)
    assert driver.find_element('id', 'edition').text == driver.name.capitalize() + ' 版'
    assert not driver.execute_script("return performance.getEntriesByType('resource').some(r => /^https?:/.test(r.name))")
    # Test the manual check without external requests, including Chrome XML parsing.
    driver.execute_script("""
      const url = 'https://github.com/MoeTwT/MoeMask/releases/download/v65535.0.0/MoeMask-';
      const digest = 'a'.repeat(64);
      const firefox = Boolean((globalThis.browser ?? chrome).runtime.getManifest().browser_specific_settings?.gecko);
      const fixture = firefox
        ? JSON.stringify({addons: {'moemask@moetwt.github.io': {updates: [{version:'65535.0.0',
          update_hash:'sha256:' + digest, update_link:url + 'firefox-65535.0.0.xpi'}]}}})
        : `<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">
             <app appid="gdokcdghhdnmkeihioakokphlcplhnem"><updatecheck version="65535.0.0"
             hash_sha256="${digest}" codebase="${url}chrome-65535.0.0.crx"/></app></gupdate>`;
      window.fetch = async (endpoint, init) => {
        const expected = 'https://raw.githubusercontent.com/MoeTwT/MoeMask/updates/' +
                         (firefox ? 'firefox.json' : 'chrome.xml');
        if (endpoint !== expected || init.credentials !== 'omit' || init.redirect !== 'error') throw Error();
        return new Response(fixture);
      };
    """)
    driver.find_element('id', 'checkUpdate').click()
    wait.until(lambda d: d.find_element('id', 'checkUpdate').is_enabled())
    result = driver.find_element('id', 'updateStatus').text
    assert '65535.0.0' in result, result
    suffix = '.xpi' if driver.name == 'firefox' else '.crx'
    assert driver.find_element('id', 'signed').get_attribute('href').endswith(suffix)
    driver.execute_script("window.fetch = async () => new Response('invalid')")
    driver.find_element('id', 'checkUpdate').click()
    wait.until(lambda d: d.find_element('id', 'checkUpdate').is_enabled())
    assert not driver.find_element('id', 'downloads').is_displayed()
    assert '无法确认' in driver.find_element('id', 'updateStatus').text
    # Seed a checked version so even an opted-in popup stays offline in CI.
    alerts = driver.find_element('id', 'updateAlerts')
    assert not alerts.is_selected()
    driver.execute_async_script("""
      (globalThis.browser ?? chrome).storage.local.set({
        updateCache: {at: Date.now(), version: '65535.0.0'}
      }).then(arguments[0]);
    """)
    alerts.click()
    wait.until(lambda d: alerts.is_enabled() and alerts.is_selected())
    open_page(driver, url + '/popup.html')
    notice = wait.until(lambda d: d.find_element('id', 'newVersion') if
                        d.find_element('id', 'newVersion').is_displayed() else None)
    expected = 'firefox-65535.0.0.xpi' if driver.name == 'firefox' else 'chrome-65535.0.0.zip'
    assert notice.get_attribute('href') == (
        'https://github.com/MoeTwT/MoeMask/releases/download/v65535.0.0/MoeMask-' + expected)
    assert not driver.execute_script("return performance.getEntriesByType('resource').some(r => /^https?:/.test(r.name))")
    open_page(driver, url + '/about.html')
    wait.until(lambda d: d.find_element('id', 'updateAlerts').is_selected())
    driver.find_element('id', 'updateAlerts').click()
    wait.until(lambda d: d.find_element('id', 'updateAlerts').is_enabled())
    open_page(driver, url + '/popup.html')
    wait.until(lambda d: d.find_element('css selector', '[data-rtc="limit"]').is_enabled())
    assert not driver.find_element('id', 'newVersion').is_displayed()
    open_page(driver, url + '/about.html')
    print('About page, update alerts and installed version verified', version, flush=True)


def check_csp(driver, tag, path, directive):
    assert driver.execute_async_script("""
      const [tag, path, directive, done] = arguments;
      const element = document.createElement(tag);
      document.addEventListener('securitypolicyviolation', ev => {
        if (ev.effectiveDirective === directive) done(true);
      });
      element.src = path;
      document.body.append(element);
    """, tag, path, directive)


def media_sample(driver):
    result = driver.execute_async_script("""
      const done = arguments[0];
      (async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 48; canvas.height = 16;
        const context = canvas.getContext('2d');
        context.fillStyle = '#345678';
        context.fillRect(0,0,48,16);
        const pixels = () => context.getImageData(0,0,48,16).data.join(',');
        const first = pixels(), encoded = canvas.toDataURL();
        const gl = document.createElement('canvas').getContext('webgl');
        let gpu = null;
        if (gl) {
          const data = new Uint8Array(16 * 16 * 4);
          gl.clearColor(.3,.4,.5,1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.readPixels(0,0,16,16,gl.RGBA,gl.UNSIGNED_BYTE,data);
          gpu = data.join(',');
          gl.getExtension('WEBGL_lose_context')?.loseContext();
        }
        const audio = new OfflineAudioContext(1,512,44100);
        const wave = audio.createOscillator();
        wave.connect(audio.destination);
        wave.start();
        const buffer = await audio.startRendering();
        const sound = buffer.getChannelData(0).join(',');
        if (first !== pixels() || encoded !== canvas.toDataURL() ||
            sound !== buffer.getChannelData(0).join(',')) throw Error('Unstable read');
        if (Object.hasOwn(window, Symbol.for('MoeMask.site')) ||
            Object.hasOwn(window, Symbol.for('MoeMask.group')) ||
            Object.hasOwn(window, Symbol.for('MoeMask.phase'))) throw Error('Unfinished registration');
        done({first, encoded, sound, gpu});
      })().catch(error => done({error: String(error)}));
    """)
    assert 'error' not in result, result.get('error')
    assert result['encoded'].startswith('data:image/png')
    return result


def check_fixed(driver, url, origin, settings, site):
    wait = WebDriverWait(driver, 12)
    other = origin.replace('127.0.0.1', 'localhost')
    native = media_sample(driver)
    driver.switch_to.window(settings)
    open_page(driver, url + '/options.html')
    wait.until(lambda d: d.find_element('id', 'personalName').get_attribute('value'))
    for host in ('127.0.0.1', 'localhost'):
        driver.find_element('id', 'addRule').click()
        driver.find_element('id', 'ruleHost').send_keys(host)
        driver.find_element('id', 'saveRule').click()
        wait.until(lambda d: host in d.find_element('id', 'rules').text)
    for mode in ('site', 'group'):
        panel = driver.find_element('id', 'personalGuard')
        if not panel.get_attribute('open'):
            panel.find_element('css selector', 'summary').click()
        panel.find_element('css selector', f'[data-preset={mode}]').click()
        if mode == 'group':
            panel.find_element('css selector', '#personalLocalFonts option[value=block]').click()
        driver.execute_script("document.getElementById('saveGroups').scrollIntoView({block:'center'})")
        driver.find_element('id', 'saveGroups').click()
        wait.until(lambda d: not d.find_element('id', 'saveGroups').is_enabled())
        state = driver.execute_async_script("MoeUI.api.runtime.sendMessage({type:'refresh'}).then(arguments[0])")
        assert not state.get('error'), state
        driver.switch_to.window(site)
        driver.get(origin)
        current = media_sample(driver)
        driver.refresh()
        again = media_sample(driver)
        driver.get(other)
        second = media_sample(driver)
        if mode == 'group': read_frame(driver)
        for key in native:
            if key == 'gpu' and native[key] is None:
                continue
            assert current[key] and second[key] and current[key] != native[key], ('native', mode, key)
            assert current[key] == again[key], ('refresh', mode, key)
            # Firefox can encode the same pixels using different PNG bytes
            # across origins. Compare the raw pixels across hosts instead.
            if key != 'encoded' or mode == 'site':
                assert (current[key] == second[key]) == (mode == 'group'), ('scope', mode, key)
        print('Stable media samples', mode, 'native WebGL available:', native['gpu'] is not None, flush=True)
        driver.switch_to.window(settings)

    # The report must measure both the extension and an authorized, protected
    # top-level document. It must never run automatically when a page opens.
    tab_id = driver.execute_async_script("""
      const [origin, done] = arguments;
      MoeUI.api.tabs.query({currentWindow:true}).then(tabs => done(tabs.find(t => t.url === origin)?.id));
    """, other)
    assert isinstance(tab_id, int)
    open_page(driver, url + '/check.html?tab=' + str(tab_id))
    wait.until(lambda d: d.find_element('id', 'runCheck').is_enabled())
    assert driver.find_element('id', 'target').get_attribute('value') == str(tab_id)
    for target in (other.rstrip('/'), '扩展本地环境'):
        if target == '扩展本地环境':
            driver.find_element('css selector', '#target option[value=local]').click()
        assert not driver.find_element('id', 'report').is_displayed()
        driver.find_element('id', 'runCheck').click()
        wait.until(lambda d: d.find_element('id', 'runCheck').is_enabled())
        assert driver.find_element('id', 'report').is_displayed(), driver.find_element('id', 'status').text
        assert driver.find_element('id', 'source').text == target
        assert 'UA' in driver.find_element('id', 'consistency').text
        rows = driver.find_elements('css selector', '#fontRows tr')
        assert len(rows) == 8 and 'SimSun' in rows[0].text
        assert driver.find_element('id', 'fontSite').is_displayed() == (target != '扩展本地环境')
        if target != '扩展本地环境':
            assert '已配置字体保护' in driver.find_element('id', 'fontSummary').text
            signals = [row.find_elements('tag name', 'td')[-1].text for row in rows]
            assert set(signals) == {'访问被拒'}, signals
            assert '同源框架' in driver.find_element('id', 'values').text
        for field in ('canvas', 'audio', 'webgl'):
            value = driver.find_element('id', field + 'State').text
            assert value == '两次一致' or (field == 'webgl' and value == '不可用'), (target, field, value)
        driver.find_element('id', 'clearCheck').click()
        assert not driver.find_elements('css selector', '#fontRows tr')
        assert not driver.find_element('id', 'report').is_displayed()
    print('On-demand local and site measurements passed', flush=True)


def domain_lists(driver, url, server):
    wait = WebDriverWait(driver, 15)
    open_page(driver, url + '/options.html')
    wait.until(lambda d: d.find_element('id', 'personalName').get_attribute('value'))
    state = driver.execute_async_script("""
      const done = arguments[0], config = MoeRules.defaults();
      Object.assign(config.groups.personal, {ua:'firefox', os:'windows', language:'ja-JP', cpu:'4'});
      MoeUI.api.storage.local.set({config}).then(() =>
        MoeUI.api.runtime.sendMessage({type:'refresh'})).then(done);
    """)
    assert not state.get('error'), state
    driver.refresh()
    wait.until(lambda d: d.find_element('id', 'personalName').get_attribute('value'))
    driver.find_element('id', 'addRule').click()
    driver.find_element('id', 'ruleHost').send_keys('portal.test')
    driver.find_element('css selector', '#ruleMatch option[value=domain]').click()
    driver.find_element('id', 'saveRule').click()
    wait.until(lambda d: 'portal.test' in d.find_element('id', 'rules').text)
    driver.find_element('id', 'addList').click()
    assert driver.find_element('id', 'listSource').get_attribute('value') == 'file'
    assert not driver.find_element('id', 'sourceDetails').is_displayed()
    driver.find_element('css selector', '#listSource option[value=meta]').click()
    assert not driver.find_element('id', 'sourceUrl').is_displayed()
    driver.find_element('css selector', '#sourceDetails summary').click()
    wait.until(lambda d: '输入分类名后' in d.find_element('id', 'sourceUrl').text)
    driver.find_element('id', 'category').send_keys('apple')
    wait.until(lambda d: d.find_element('id', 'sourceUrl').text.endswith('/apple.list'))
    driver.find_element('css selector', '#listSource option[value=file]').click()
    assert not driver.find_element('id', 'sourceDetails').is_displayed()
    assert not driver.find_element('id', 'sourceUrl').get_attribute('textContent')
    with TemporaryDirectory() as tmp:
        data = Path(tmp) / 'example.list'
        data.write_text('+.portal.test\n+.assets.test\n')
        driver.find_element('id', 'listFile').send_keys(str(data))
        driver.find_element('id', 'previewList').click()
        wait.until(lambda d: d.find_element('id', 'listPreview').is_displayed())
    driver.find_element('id', 'applyList').click()
    wait.until(lambda d: d.find_element('id', 'listCount').text == '1')
    wait.until(lambda d: not d.find_element('id', 'listPanel').is_displayed())
    # Round-trip the UI export through the browser's actual binary file input.
    assert '已编译' in driver.find_element('id', 'listRows').text
    driver.execute_script('''
      const original = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        HTMLAnchorElement.prototype.click = original;
        fetch(this.href).then(r => r.arrayBuffer()).then(buf => { window.exported = [...new Uint8Array(buf)]; });
      };
    ''')
    driver.find_element('css selector', '#listRows button:nth-child(2)').click()
    packed = bytes(wait.until(lambda d: d.execute_script('return window.exported')))
    assert packed[:4] == b'MMR\x01'
    assert driver.execute_async_script('''
      MoeUI.api.storage.local.get('domainLists').then(({domainLists: [row]}) =>
        arguments[0](!!row.compiled && !row.text && !row.lines));
    ''')
    driver.find_element('id', 'addList').click()
    with TemporaryDirectory() as tmp:
        data = Path(tmp) / 'roundtrip.mmr'
        data.write_bytes(packed)
        driver.find_element('id', 'listFile').send_keys(str(data))
        driver.find_element('id', 'previewList').click()
        wait.until(lambda d: d.find_element('id', 'listPreview').is_displayed())
        assert set(driver.find_element('id', 'listSample').text.splitlines()) == {'+.portal.test', '+.assets.test'}
    driver.find_element('id', 'cancelList').click()
    assert driver.execute_script('''
      const row = document.querySelector('#listRows .entry');
      return row.firstElementChild.getBoundingClientRect().left - row.getBoundingClientRect().left >= 15;
    ''')
    print('Compiled rule storage, binary export, re-import and layout verified', flush=True)
    for host in ['portal.test', 'a.b.portal.test', 's1.assets.test']:
        driver.get('http://%s:%d/' % (host, server.server_port))
        first = driver.execute_script('return window.first')
        assert first and first['cpu'] == 4 and engine_preset(driver) in first['ua'], (host, first)
        assert server.ua == first['ua'] and server.language == 'ja-JP', (host, server.ua, server.language)
        assert first['language'] == server.language and first['languages'] == [server.language], first
        if host == 'a.b.portal.test':
            result = driver.execute_async_script("""
              const done = arguments[0];
              fetch('http://s1.assets.test:' + location.port + '/asset', {mode:'no-cors'})
                .then(() => done(true)).catch(() => done(false));
            """)
            assert result and server.asset == (first['ua'], 'ja-JP'), getattr(server, 'asset', None)
    print('Apex, nested subdomain and independent asset headers passed', flush=True)


def check_tracking(driver, url, server):
    wait = WebDriverWait(driver, 10)
    open_page(driver, url + '/options.html')
    element = lambda key: driver.find_element('id', key)
    wait.until(lambda d: element('toggleTracking').is_enabled())
    assert element('trackingState').text == '已关闭'
    driver.find_element('css selector', '#trackingEdit summary').click()
    element('trackingTargets').send_keys('assets.test')

    def change(button, expected):
        element(button).click()
        wait.until(lambda d: element(button).is_enabled())
        assert element('trackingState').text == expected, element('trackingMessage').text
        assert 'error' not in element('trackingMessage').get_attribute('class'), element('trackingMessage').text

    def request(host, allowed):
        driver.get('http://%s:%d/' % (host, server.server_port))
        assert driver.execute_script('return !!window.first'), 'direct navigation blocked'
        server.asset = None
        result = driver.execute_async_script("""
          const done = arguments[0];
          fetch('http://s1.assets.test:' + location.port + '/asset', {mode:'no-cors'})
            .then(() => done(true)).catch(() => done(false));
        """)
        assert result == allowed and bool(server.asset) == allowed, (host, result, server.asset)

    change('saveTracking', '已关闭')
    change('toggleTracking', '已开启')
    request('a.b.portal.test', False)
    request('s1.assets.test', True)
    open_page(driver, url + '/options.html')
    wait.until(lambda d: element('toggleTracking').is_enabled())
    driver.find_element('css selector', '#trackingEdit summary').click()
    element('trackingExceptions').send_keys('portal.test')
    change('saveTracking', '已开启')
    request('a.b.portal.test', True)
    open_page(driver, url + '/options.html')
    wait.until(lambda d: element('toggleTracking').is_enabled())
    driver.find_element('css selector', '#trackingEdit summary').click()
    element('trackingExceptions').clear()
    change('saveTracking', '已开启')
    change('toggleTracking', '已关闭')
    request('a.b.portal.test', True)
    print('Third-party blocking, direct access, first-party fetch, exception and disable passed', flush=True)

    open_page(driver, url + '/options.html')
    wait.until(lambda d: element('toggleTracking').is_enabled())
    change('toggleTracking', '已开启')

    def resources(allowed):
        driver.get('http://a.b.portal.test:%d/' % server.server_port)
        server.observed = set()
        driver.execute_async_script("""
          const done = arguments[0];
          Promise.all(['script','iframe'].map(tag => new Promise(resolve => {
            const el = document.createElement(tag);
            el.src = 'http://s1.assets.test:' + location.port + '/third-' + tag;
            el.onload = el.onerror = () => resolve(true);
            setTimeout(() => resolve(false), 1500);
            document.body.append(el);
          }))).then(done);
        """)
        expected = {'/third-script', '/third-iframe'} if allowed else set()
        assert server.observed == expected, (allowed, server.observed)

    def edit():
        open_page(driver, url + '/options.html')
        wait.until(lambda d: element('toggleTracking').is_enabled())
        driver.find_element('css selector', '#trackingEdit summary').click()

    edit()
    element('trackingTargets').clear()
    element('trackingFrames').click()
    element('trackingScripts').click()
    change('saveTracking', '已开启')
    resources(False)
    request('a.b.portal.test', True)
    edit()
    element('trackingPairs').send_keys('portal.test s1.assets.test')
    change('saveTracking', '已开启')
    resources(True)
    edit()
    change('toggleTracking', '已关闭')
    print('Third-party script and frame restrictions with paired exception passed', flush=True)


    settings = driver.current_window_handle
    driver.switch_to.new_window('tab')
    site = driver.current_window_handle
    driver.get('http://portal.test:%d/' % server.server_port)
    driver.switch_to.window(settings)
    tab_id = driver.execute_async_script("""
      MoeUI.api.tabs.query({currentWindow:true}).then(tabs =>
        arguments[0](tabs.find(t => t.url?.startsWith('http://portal.test:'))?.id));
    """)
    assert isinstance(tab_id, int)
    open_page(driver, url + '/requests.html?tab=' + str(tab_id))
    wait.until(lambda d: element('start').is_enabled())
    element('start').click()
    wait.until(lambda d: element('stop').is_displayed())
    driver.switch_to.window(site)
    driver.execute_async_script("""
      fetch('http://s1.assets.test:' + location.port + '/asset?private-value', {mode:'no-cors'})
        .then(() => arguments[0](true)).catch(() => arguments[0](false));
    """)
    driver.switch_to.window(settings)
    wait.until(lambda d: 's1.assets.test' in element('rows').text)
    assert 'private-value' not in element('rows').text
    driver.switch_to.window(site)
    driver.get('http://s1.assets.test:%d/' % server.server_port)
    driver.switch_to.window(settings)
    wait.until(lambda d: element('start').is_displayed())
    element('clear').click()
    assert not element('rows').text
    print('Local tab analysis, navigation stop and clearing passed', flush=True)


def check_login(driver, url, server, site):
    # Use a disposable popup page. Re-run its module with the website
    # focused to reproduce the toolbar's current-tab query and button click.
    wait = WebDriverWait(driver, 12)
    target = driver.current_url

    def toggle(enable):
        old = driver.find_element('tag name', 'body')
        driver.switch_to.new_window('tab')
        popup = driver.current_window_handle
        open_page(driver, url + '/popup.html')
        status = driver.execute_async_script("""
          const [target, enable, done] = arguments, {api} = MoeUI;
          (async () => {
            const {id} = (await api.tabs.query({currentWindow:true})).find(t => t.url === target);
            await api.tabs.update(id, {active:true});
            await import(api.runtime.getURL('popup.js') + '?toolbar');
            const box = document.getElementById('login');
            const check = () => {
              if (box.hidden) return setTimeout(check, 50);
              if (box.open === enable) return done('incorrect sign-in state');
              if (!enable && !document.getElementById('loginTime').textContent.includes(':')) return done('missing timer');
              box.open = true;
              document.getElementById('toggleLogin').click();
              done('clicked');
            };
            check();
          })().catch(e => done(e.message));
        """, target, enable)
        assert status == 'clicked', status
        driver.switch_to.window(site)
        wait.until(lambda d: d.execute_script('return document.readyState') == 'complete'
                   and d.find_element('tag name', 'body') != old)
        if popup in driver.window_handles:
            driver.switch_to.window(popup)
            driver.close()
            driver.switch_to.window(site)

    def probe(allowed):
        server.observed = set()
        ok = driver.execute_async_script("""
          const done = arguments[0], origin = 'http://s1.assets.test:' + location.port;
          Promise.all([fetch(origin + '/third-fetch', {mode:'no-cors'}).then(() => true, () => false),
            new Promise(resolve => {
              const frame = document.createElement('iframe');
              frame.onload = frame.onerror = () => resolve();
              frame.src = origin + '/third-login';
              document.body.append(frame);
              setTimeout(resolve, 1200);
            })]).then(([ok]) => done(ok));
        """)
        assert ok == allowed and server.observed == ({'/third-fetch','/third-login'} if allowed else set()), (
            allowed, ok, server.observed)
        assert driver.execute_script('return guards.worker') == 'SecurityError'
        check_csp(driver, 'img', '/blocked-image', 'img-src')

    probe(False)
    toggle(True)
    probe(True)
    driver.switch_to.new_window('tab')
    driver.get(target)
    probe(False)
    driver.close()
    driver.switch_to.window(site)
    toggle(False)
    probe(False)
    print('Temporary login, same-site tab isolation, worker and site CSP, restore passed', flush=True)


def check_fallback(driver, url, server):
    # Reuse the all-sites permission granted during the tracking test. The
    # first visit to fresh.test must already have both halves of its profile.
    open_page(driver, url + '/options.html')
    state = driver.execute_async_script("""
      const done = arguments[0], config = MoeRules.defaults();
      Object.assign(config.groups.personal, {language:'ja-JP', cpu:'4', ua:'firefox', os:'windows'});
      Object.assign(config.groups.reading, {language:'ko-KR', cpu:'8', ua:'chrome', os:'macos'});
      config.rules.push({host:'portal.test', match:'exact', group:'native'});
      const domainLists = MoeLists.serialize([{name:'test.list', group:'reading', text:'+.portal.test'}]);
      MoeUI.api.storage.local.set({config, domainLists})
        .then(() => MoeUI.api.runtime.sendMessage({type:'refresh'}))
        .then(done, e => done({error:e.message}));
    """)
    assert not state.get('error'), state
    driver.refresh()
    wait = WebDriverWait(driver, 10)
    element = lambda key: driver.find_element('id', key)
    wait.until(lambda d: element('fallbackMode').is_enabled())
    assert element('fallbackMode').get_attribute('value') == 'native'
    settings = driver.current_window_handle
    driver.switch_to.new_window('tab')
    site = driver.current_window_handle

    def configure(mode, days=0):
        driver.switch_to.window(settings)
        driver.find_element('css selector', f'#fallbackMode option[value="{mode}"]').click()
        if mode in ('site', 'strict'):
            assert element('fallbackRotation').is_enabled()
            driver.find_element('css selector', f'#fallbackRotation option[value="{days}"]').click()
        else:
            assert not element('fallbackRotation').is_enabled()
        wait.until(lambda d: element('saveFallback').is_enabled())
        element('saveFallback').click()
        wait.until(lambda d: element('fallbackMode').is_enabled() and element('fallbackMessage').text)
        expected = '已关闭默认保护' if mode == 'native' else '默认保护已保存'
        assert expected in element('fallbackMessage').text, (mode, element('fallbackMessage').text)
        assert element('fallbackMode').get_attribute('value') == mode
        assert element('fallbackRotation').get_attribute('value') == str(days)
        assert element('rotationNext').is_displayed() == bool(days)
        driver.switch_to.window(site)

    def visit(host):
        server.ua = server.language = None
        driver.get('http://%s:%d/' % (host, server.server_port))
        first = driver.execute_script('return window.first')
        assert first and server.ua and server.language, (host, first, server.ua, server.language)
        return first, server.ua, server.language

    def profile(host, language, cpu, platform):
        first, ua, header = visit(host)
        assert ua == first['ua'] and engine_preset(driver) in ua, (host, first, ua)
        assert header == first['language'] == language, (host, first, header)
        assert first['cpu'] == cpu and first['platform'] == platform, (host, first)

    native = visit('portal.test')
    configure('personal')
    profile('fresh.test', 'ja-JP', 4, 'Win32')
    driver.switch_to.window(settings)
    state = driver.execute_async_script("""
      const done = arguments[0], {api} = MoeUI;
      api.tabs.query({currentWindow:true}).then(tabs => {
        const tabId = tabs.find(t => t.url?.startsWith('http://fresh.test:')).id;
        return api.runtime.sendMessage({type:'status', tabId, inspectOnly:true});
      }).then(done, e => done({error:e.message}));
    """)
    assert state.get('fallback') == 'personal' and not state.get('error'), state
    driver.switch_to.window(site)
    # The exact native rule wins even inside the list's suffix. Children
    # follow the list instead of the global default.
    assert visit('portal.test') == native
    profile('a.b.portal.test', 'ko-KR', 8, 'MacIntel')
    configure('reading')
    profile('fresh.test', 'ko-KR', 8, 'MacIntel')
    configure('site')
    assert visit('fresh.test') == native
    protected = media_sample(driver)
    driver.refresh()
    assert media_sample(driver)['first'] == protected['first']
    configure('site', 1)
    assert visit('fresh.test') == native
    rotating = media_sample(driver)
    for key in ('first', 'sound'):
        assert rotating[key] != protected[key], ('rotation not applied', key)
    configure('site', 1)
    driver.refresh()
    assert media_sample(driver) == rotating
    assert visit('portal.test') == native
    profile('a.b.portal.test', 'ko-KR', 8, 'MacIntel')
    configure('site', 0)
    assert visit('fresh.test') == native
    assert media_sample(driver) == protected
    configure('strict', 7)
    assert visit('fresh.test') == native
    assert driver.execute_script('return window.guards.worker') == 'SecurityError'
    check_login(driver, url, server, site)
    configure('native')
    assert visit('fresh.test') == native
    assert driver.execute_script('return window.guards.worker') == 'ok'
    restored = media_sample(driver)
    for key in ('first', 'sound'):
        assert restored[key] != protected[key], ('fallback unchanged', key)
    profile('a.b.portal.test', 'ko-KR', 8, 'MacIntel')
    print('Default protection, first request and script, overrides and disable passed', flush=True)

    # Simulate the local lookup cache without contacting a geolocation service.
    # Reuse the same browser registrations across changes, including a zone
    # outside the short manual menu. Read window.first, not the settings UI.
    for zone, expected in [('Pacific/Auckland', 'Pacific/Auckland'),
                           ('America/Los_Angeles', 'America/Los_Angeles'), (None, 'Asia/Tokyo')]:
        driver.switch_to.window(settings)
        result = driver.execute_async_script("""
          const [zone, done] = arguments, {api} = MoeUI;
          (async () => {
            const config = MoeRules.defaults();
            config.groups.personal.timezone = 'Asia/Shanghai';
            config.groups.reading.timezone = 'Asia/Tokyo';
            config.rules = [{host:'portal.test',match:'domain',group:'reading'},
              {host:'a.b.portal.test', match:'exact',group:'reading',timezone:'Europe/London'}];
            const exitZone = zone && {group:'reading', url:'https://portal.test/zone', zone};
            await api.storage.local.set({exitZone, config, fallback:'personal', domainLists:[]});
            const state = await api.runtime.sendMessage({type:'refresh'});
            done(state.error || state.protection);
          })().catch(e => done(e.message));
        """, zone)
        assert result == 'normal', result
        driver.switch_to.window(site)
        for host, value in [('portal.test', expected), ('a.b.portal.test', 'Europe/London'),
                            ('fresh.test', 'Asia/Shanghai')]:
            first, _, _ = visit(host)
            assert first['timezone'] == value, (host, first, value)
    for mode, independent, expected in [('personal', False, 'Asia/Shanghai'),
                                        ('custom', False, 'America/Los_Angeles'),
                                        ('strict', True, 'America/Los_Angeles'),
                                        ('site', True, 'America/Los_Angeles')]:
        driver.switch_to.window(settings)
        status = driver.execute_async_script("""
          const [mode, independent, done] = arguments, {api} = MoeUI;
          (async () => {
            const config = MoeRules.defaults(), custom = 'g_' + 'a'.repeat(32);
            config.groups.personal.timezone = 'Asia/Shanghai';
            config.groups[custom] = {...config.groups.reading, name:'Custom'};
            config.rules = [{host:'portal.test',match:'domain',group:'reading'},
              {host:'a.b.portal.test', match:'exact',group:custom, timezone:'Europe/London'},
              {host:'assets.test', match:'domain',group:custom}];
            const exitZone = {groups:['reading', custom], fallback:independent,
              url:'https://portal.test/zone', zone:'America/Los_Angeles'};
            await api.storage.local.set({exitZone, config, fallback:mode === 'custom' ? custom : mode});
            const state = await api.runtime.sendMessage({type:'refresh'});
            done(state.error || state.protection);
          })().catch(e => done(e.message));
        """, mode, independent)
        assert status == 'normal', status
        wait.until(lambda d: len(d.find_elements('css selector', '#zoneGroups input:checked')) == 2
                   and element('zoneFallback').is_selected() == independent)
        driver.switch_to.window(site)
        for host, value in [('portal.test', 'America/Los_Angeles'), ('a.b.portal.test', 'Europe/London'),
                            ('s1.assets.test', 'America/Los_Angeles'), ('fresh.test', expected)]:
            first, _, _ = visit(host)
            assert first['timezone'] == value, (host, mode, first, value)
    print('Multi-group exit zone, custom and independent fallback, fixed override passed', flush=True)


def check_group_isolation(driver, url, server):
    open_page(driver, url + '/options.html')
    wait = WebDriverWait(driver, 15)
    settings = driver.current_window_handle
    driver.switch_to.new_window('tab')
    site = driver.current_window_handle

    def configure(group):
        driver.switch_to.window(settings)
        status = driver.execute_async_script("""
          const [group, done] = arguments, {api} = MoeUI;
          (async () => {
            const config = MoeRules.defaults();
            config.rules = [{host:'portal.test',match:'domain',group:'reading'}];
            const domainLists = MoeLists.serialize([{name:'cdn.list', group, text:'+.assets.test'}]);
            await api.storage.local.set({config,domainLists,exitZone:null,fallback:'native'});
            const state = await api.runtime.sendMessage({type:'refresh'});
            done(state.error || state.protection);
          })().catch(e => done(e.message));
        """, group)
        assert status == 'normal', status

    def toggle(enabled):
        driver.switch_to.window(settings)
        button = wait.until(lambda d: d.find_element('id', 'toggleIsolation')
                            if d.find_element('id', 'toggleIsolation').is_enabled() else None)
        button.click()
        wait.until(lambda d: button.is_enabled() and
                   ('关闭隔离' if enabled else '开启隔离') in button.text)
        badge = driver.find_element('id', 'isolationState').text
        assert badge == ('已开启' if enabled else '已关闭'), badge

    def visit(allowed):
        driver.switch_to.window(site)
        driver.get('http://a.b.portal.test:%d/' % server.server_port)
        server.asset = None
        success = driver.execute_async_script("""
          const done = arguments[0];
          fetch('http://s1.assets.test:' + location.port + '/asset', {mode:'no-cors'})
            .then(() => done(true), () => done(false));
        """)
        assert success == allowed and bool(server.asset) == allowed, (allowed, success, server.asset)
        driver.get('http://s1.assets.test:%d/' % server.server_port)
        assert driver.execute_script('return !!window.first')

    configure('personal')
    visit(True)
    toggle(True)
    visit(False)
    configure('reading')
    visit(True)
    configure('personal')
    visit(False)
    toggle(False)
    visit(True)
    print('Cross-group requests, list regrouping, direct navigation and disable passed', flush=True)


def check_navigation(driver, url, server):
    from selenium.webdriver.common.action_chains import ActionChains
    from selenium.webdriver.support import expected_conditions as EC
    wait = WebDriverWait(driver, 10)
    open_page(driver, url + '/options.html')
    wait.until(lambda d: d.find_element('id', 'personalName').get_attribute('value'))
    driver.find_element('css selector', '#personalTemplates summary').click()
    driver.find_element('css selector', '#personalTemplates [data-template=strict]').click()
    assert not driver.find_element('id', 'saveGroups').is_enabled()
    driver.find_element('css selector', '#personalTemplates button.link').click()
    assert driver.find_element('id', 'personalFrames').get_attribute('value') == 'block'
    # A native extension-page prompt may be suppressed by Chrome headless.
    driver.execute_script("window.confirm = msg => { window.confirmed = msg; return false; };")
    driver.find_element('id', 'saveGroups').click()
    assert '确认保存分组' in driver.execute_script('return window.confirmed || ""')
    assert driver.execute_async_script('MoeUI.read().then(c => arguments[0](c.groups.personal.frames || ""))') != 'block'
    wait.until(EC.element_to_be_clickable(('id', 'linkWarnings'))).click()
    wait.until(lambda d: d.find_element('id', 'warnUnknown').is_enabled())
    settings = driver.current_window_handle
    driver.switch_to.new_window('tab')
    site = driver.current_window_handle
    driver.get('http://portal.test:%d/' % server.server_port)
    driver.switch_to.window(settings)
    state = driver.execute_async_script("""
      const done = arguments[0], config = MoeRules.defaults();
      config.rules = [{host:'portal.test', match:'domain', group:'personal'},
                      {host:'assets.test', match:'domain', group:'reading'}];
      (async () => {
        await MoeUI.api.storage.local.set({config});
        const tabs = await MoeUI.api.tabs.query({currentWindow:true});
        const tabId = tabs.find(t => t.url?.startsWith('http://portal.test:')).id;
        done(await MoeUI.api.runtime.sendMessage({type:'refresh',tabId}));
      })().catch(e => done({error:e.message}));
    """)
    assert '已启用' in state.get('navigation', ''), state
    driver.switch_to.window(site)
    driver.execute_script("""
      const link = document.createElement('a');
      link.id='outside'; link.textContent='cross group';
      link.href='http://s1.assets.test:' + location.port + '/private?value=123';
      document.body.append(link);
    """)
    link = driver.find_element('id', 'outside')
    ActionChains(driver).move_to_element(link).pause(0.8).click().perform()
    alert = wait.until(EC.alert_is_present())
    message = alert.text
    alert.dismiss()
    assert '另一个分组' in message and 'private' not in message, message
    assert driver.current_url.startswith('http://portal.test:')
    driver.switch_to.window(settings)
    driver.find_element('id', 'linkWarnings').click()
    wait.until(lambda d: d.find_element('id', 'navigationStatus').text == '已关闭')
    driver.execute_async_script("MoeUI.api.runtime.sendMessage({type:'refresh'}).then(arguments[0])")
    driver.switch_to.window(site)
    link.click()
    wait.until(lambda d: d.current_url.startswith('http://s1.assets.test:'))
    print('Template preview, cancel, cross-group click and disable passed', flush=True)


def read_frame(driver):
    return driver.execute_async_script("""
      const done = arguments[0], child = document.createElement('iframe');
      child.src = '/frame';
      child.onload = () => done([child.contentWindow.first, child.contentWindow.guards]);
      document.body.append(child);
    """)


def check_linked_hints(driver, server, settings, site):
    # The group changes only the OS. No explicit UA or Client Hints setting.
    driver.switch_to.window(settings)
    state = driver.execute_async_script("""
      const done = arguments[0], config = MoeRules.defaults();
      config.groups.personal.os = 'macos';
      config.rules.push({host:'127.0.0.1', match:'exact', group:'personal'});
      MoeUI.api.storage.local.set({config})
        .then(() => MoeUI.api.runtime.sendMessage({type:'refresh'})).then(done);
    """)
    assert not state.get('error'), state
    driver.switch_to.window(site)
    server.hints.clear()
    driver.refresh()
    first, guards = driver.execute_script('return [window.first, window.guards]')
    browser = engine_preset(driver)
    assert first['platform'] == 'MacIntel' and first['ua'] == server.ua, (first, server.ua)
    assert browser in server.ua and 'Macintosh' in server.ua, server.ua
    assert guards['uaData'] == guards['highEntropy'] == 'undefined', guards
    assert not server.hints['/'], server.hints
    assert driver.execute_async_script("""
      const done = arguments[0];
      fetch('/probe').then(response => done(response.ok)).catch(() => done(false));
    """)
    assert not server.hints['/probe'], server.hints
    child, child_guards = read_frame(driver)
    assert child['ua'] == first['ua'] == server.frame[0], (child, server.frame)
    assert child['platform'] == first['platform'], child
    assert child_guards['uaData'] == child_guards['highEntropy'] == 'undefined', child_guards
    assert not server.hints['/frame'], server.hints
    print('OS-only profile suppressed UA hints in navigation, fetch and matched iframe', flush=True)


def check_resource_policy(driver, server, settings, site):
    for mode in ('same', 'static'):
        driver.switch_to.window(settings)
        state = driver.execute_async_script("""
          const [resources, done] = arguments, config = MoeRules.defaults();
          config.rules.push({host:'127.0.0.1', match:'exact', group:'personal', resources});
          MoeUI.api.storage.local.set({config})
            .then(() => MoeUI.api.runtime.sendMessage({type:'refresh'})).then(done);
        """, mode)
        assert not state.get('error'), state
        driver.switch_to.window(site)
        driver.refresh()
        assert driver.find_element('css selector', 'p').text == 'Test page'
        # The page script must be prevented from starting in static mode.
        assert driver.execute_script('return !!window.first') == (mode == 'same')
        server.asset = None
        allowed = driver.execute_async_script("""
          const done = arguments[0];
          const load = path => fetch(path, {mode:'no-cors'}).then(() => true, () => false);
          Promise.all([load('/probe'), load('http://localhost:' + location.port + '/asset')]).then(done);
        """)
        assert allowed == [mode == 'same', False] and server.asset is None, (mode, allowed, server.asset)
        check_csp(driver, 'img', '/blocked-image', 'img-src')
    print('Connection and static reading restrictions preserved the site policy', flush=True)


def functional(driver, url, server):
    wait = WebDriverWait(driver, 10)
    open_page(driver, url + '/options.html')
    for mode in ['limit', 'off', 'native']:
        selector = f'[data-rtc="{mode}"]'
        button = wait.until(lambda d: d.find_element('css selector', selector))
        if mode == 'off' and not button.is_displayed():
            continue
        wait.until(lambda _: button.is_enabled())
        button.click()
        wait.until(lambda _: button.get_attribute('aria-pressed') == 'true')
    print('RTC controls restored', flush=True)
    origin = 'http://127.0.0.1:%d/' % server.server_port
    driver.get(origin)
    native = driver.execute_script('return window.first')
    original_ua, original_language = server.ua, server.language
    original_guards = driver.execute_script('return window.guards')
    # Check low-entropy hints only. The test server opts into extra ones on later requests.
    original_platform = server.hints['/'].get('sec-ch-ua-platform')
    if driver.name == 'chrome':
        assert original_platform and 'sec-ch-ua' in server.hints['/'], server.hints
        assert original_guards['uaData'] == 'object', original_guards
    open_page(driver, url + '/options.html')
    wait.until(lambda d: d.find_element('id', 'readingName').get_attribute('value'))
    driver.find_element('css selector', '#readingFingerprint summary').click()
    other_engine = 'firefox' if driver.name == 'chrome' else 'chrome'
    assert not driver.find_element('css selector', f'#readingUa option[value={other_engine}]').is_enabled()
    for field, value in [('Ua', driver.name), ('Os', 'windows'), ('Screen', '1920x1080'),
                         ('Timezone', 'America/New_York'), ('Cpu', '8'), ('Memory', '4'), ('Touch', '5')]:
        driver.find_element('css selector', f'#reading{field} option[value="{value}"]').click()
    driver.find_element('css selector', '#readingGuard summary').click()
    driver.find_element('css selector', '#readingGuard [data-preset=block]').click()
    wait.until(lambda d: d.find_element('id', 'saveGroups').is_enabled())
    driver.find_element('id', 'saveGroups').click()
    wait.until(lambda d: not d.find_element('id', 'saveGroups').is_enabled())
    driver.find_element('id', 'addRule').click()
    driver.find_element('id', 'ruleHost').send_keys('127.0.0.1')
    for field, value in [('ruleGroup', 'reading'), ('ruleFont', 'monospace'), ('ruleLanguage', 'ja-JP')]:
        driver.find_element('css selector', f'#{field} option[value="{value}"]').click()
    driver.find_element('css selector', '#ruleFingerprint summary').click()
    driver.find_element('css selector', '#ruleCpu option[value="4"]').click()
    driver.find_element('css selector', '#ruleGuard summary').click()
    driver.find_element('css selector', '#ruleFrames option[value="same"]').click()
    driver.find_element('id', 'saveRule').click()
    wait.until(lambda d: '127.0.0.1' in d.find_element('id', 'rules').text)
    state = driver.execute_async_script("MoeUI.api.runtime.sendMessage({type:'refresh'}).then(arguments[0])")
    assert not state.get('error'), state
    settings = driver.current_window_handle
    driver.switch_to.new_window('tab')
    site = driver.current_window_handle
    driver.get(origin)
    first = driver.execute_script('return window.first')
    print('First script', first, 'request UA', server.ua, flush=True)
    assert first['ua'] == server.ua and engine_preset(driver) in server.ua and 'Windows NT' in server.ua
    assert first['platform'] == 'Win32' and first['screen'] == [1920, 1080, 1920, 1080]
    assert first['timezone'] == 'America/New_York' and first['offset'] == 240
    assert first['cpu'] == 4 and first['touch'] == 5
    assert first['memory'] == (None if native['memory'] is None else 4)
    assert first['language'] == server.language == 'ja-JP' and first['languages'] == ['ja-JP'], first
    expected = dict(uaData='undefined', highEntropy='undefined', pixel='SecurityError',
                    encode='SecurityError', gl=False, offline='NotAllowedError', worker='SecurityError')
    guards = driver.execute_script('return window.guards')
    print('Protected page', guards, flush=True)
    assert guards == expected and not server.hints['/'], (guards, server.hints)
    info = driver.execute_async_script('''
      const done = arguments[0];
      fetch('/probe').then(r => done([r.headers.get('Accept-CH'), r.headers.get('Content-Security-Policy')]));
    ''')
    assert not server.hints['/probe'] and info == [None, "object-src 'none'; img-src 'none'"], (server.hints, info)
    frame = read_frame(driver)
    assert server.frame == (server.ua, 'ja-JP'), server.frame
    assert frame == [first, expected] and not server.hints['/frame'], (frame, server.hints)
    # Both the site's image policy and the extension's frame policy must apply.
    check_csp(driver, 'img', '/blocked-image', 'img-src')
    check_csp(driver, 'iframe', origin.replace('127.0.0.1', 'localhost') + 'other', 'frame-src')
    driver.refresh()
    assert driver.execute_script('return window.first') == first
    font = "return getComputedStyle(document.querySelector('p')).fontFamily"
    wait.until(lambda d: d.execute_script(font) == 'monospace')
    # Removing the site override restores the group's strict frame policy.
    driver.switch_to.window(settings)
    state = driver.execute_async_script("""
      const done = arguments[0];
      (async () => {
        const config = await MoeUI.read();
        delete config.rules[0].frames;
        await MoeUI.api.storage.local.set({config});
        done(await MoeUI.api.runtime.sendMessage({type:'refresh'}));
      })().catch(e => done({error:e.message}));
    """)
    assert not state.get('error'), state
    driver.switch_to.window(site)
    driver.refresh()
    check_csp(driver, 'iframe', '/frame', 'frame-src')
    check_linked_hints(driver, server, settings, site)
    check_resource_policy(driver, server, settings, site)
    driver.switch_to.window(settings)
    driver.execute_async_script("""
      const done = arguments[0];
      MoeUI.api.storage.local.set({config: MoeRules.defaults()})
        .then(() => MoeUI.api.runtime.sendMessage({type:'refresh'})).then(done);
    """)
    driver.switch_to.window(site)
    wait.until(lambda d: d.execute_script(font) == 'sans-serif')
    driver.refresh()
    assert server.language == original_language and server.ua == original_ua
    assert server.hints['/'].get('sec-ch-ua-platform') == original_platform, server.hints
    # The first script should see the full original language list again.
    assert driver.execute_script('return window.first') == native
    restored = driver.execute_script('return window.guards')
    for field in ('uaData', 'highEntropy', 'pixel', 'encode', 'worker', 'offline'):
        assert restored[field] == original_guards[field], (restored, original_guards)
    print('Site preferences and API protections applied and restored', flush=True)
    check_fixed(driver, url, origin, settings, site)
    domain_lists(driver, url, server)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=('chrome', 'firefox'))
    args = parser.parse_args()
    targets = (args.browser,) if args.browser else ('firefox', 'chrome')
    with ThreadingHTTPServer(('127.0.0.1', 0), Probe) as probe:
        probe.hints = {}
        Thread(target=probe.serve_forever, daemon=True).start()
        for name in targets:
            package, = Path('dist').glob(f'MoeMask-{name}-*.zip')
            with TemporaryDirectory() as tmp, install(name, package, Path(tmp)) as (driver, url):
                check_languages(driver)
                check(driver, url)
                if name == 'firefox':
                    functional(driver, url, probe)
            if name == 'chrome':
                with TemporaryDirectory() as tmp:
                    with install(name, package, Path(tmp), grant_test_site=True) as (driver, url):
                        language(driver, 'zh-CN')
                        functional(driver, url, probe)
            with TemporaryDirectory() as tmp:
                with install(name, package, Path(tmp), grant_tracking=True) as (driver, url):
                    language(driver, 'zh-CN')
                    check_tracking(driver, url, probe)
                    check_navigation(driver, url, probe)
                    check_fallback(driver, url, probe)
                    check_group_isolation(driver, url, probe)
        probe.shutdown()
