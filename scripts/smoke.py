"""Install both built packages in disposable browser profiles and exercise real APIs."""
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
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
        if self.path == '/':
            self.server.language = self.headers.get('Accept-Language')
            self.server.ua = self.headers.get('User-Agent')
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        # Capture values synchronously, before any deferred or load handlers.
        self.wfile.write(b'''<!doctype html><script>
        window.first = {
          ua: navigator.userAgent, platform: navigator.platform,
          screen: [screen.width, screen.height, screen.availWidth, screen.availHeight],
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          offset: new Date('2026-07-01T00:00:00Z').getTimezoneOffset(),
          cpu: navigator.hardwareConcurrency, memory: navigator.deviceMemory ?? null,
          touch: navigator.maxTouchPoints
        };
        </script><body style="font-family: sans-serif"><p>Test page</p></body>''')

    def log_message(self, *args):
        pass


@contextmanager
def install(browser, package, folder, *, grant_test_site=False):
    with ZipFile(package) as zip_file:
        zip_file.extractall(folder)
    manifest = json.loads((folder / 'manifest.json').read_text())
    if browser == 'chrome':
        if grant_test_site:
            # Chrome cannot confirm native permission prompts headlessly. Use an
            # additional throwaway copy with only the loopback test site granted.
            manifest['permissions'].append('privacy')
            manifest.pop('optional_permissions')
            manifest['host_permissions'] = ['http://127.0.0.1/*', 'https://127.0.0.1/*']
            (folder / 'manifest.json').write_text(json.dumps(manifest))
        options = webdriver.ChromeOptions()
        options.enable_webextensions = True
        options.enable_bidi = True
        options.add_argument('--headless')
        if os.getenv('CHROME_BIN'):
            options.binary_location = os.environ['CHROME_BIN']
        driver = webdriver.Chrome(options=options)
    else:
        uuid = str(uuid4())
        gecko_id = manifest['browser_specific_settings']['gecko']['id']
        options = webdriver.FirefoxOptions()
        options.add_argument('-headless')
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
        driver.get(url + '/options.html')
        yield driver, url
    finally:
        driver.quit()


def check(driver, url):
    wait = WebDriverWait(driver, 10)
    wait.until(lambda d: d.execute_script("return !!globalThis.MoeRules && !!globalThis.MoeUI"))
    wait.until(lambda d: d.find_element('css selector', '[data-rtc="limit"]').is_enabled())
    state = driver.execute_async_script("MoeUI.api.runtime.sendMessage({type:'status'}).then(arguments[0])")
    assert state['rtc']['level'] == 'permission_required', state
    assert not state.get('error'), state
    grants = driver.execute_async_script('MoeUI.api.permissions.getAll().then(arguments[0])')
    assert not grants['origins'] and 'privacy' not in grants['permissions'], grants
    driver.get(url + '/popup.html')
    wait.until(lambda d: d.find_element('css selector', '[data-rtc="limit"]').is_enabled())
    assert driver.find_element('id', 'host').text == '此页面不可用'


def functional(driver, url, server):
    wait = WebDriverWait(driver, 10)
    driver.get(url + '/options.html')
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
    driver.get(url + '/options.html')
    wait.until(lambda d: d.find_element('id', 'readingName').get_attribute('value'))
    driver.find_element('css selector', '#readingFingerprint summary').click()
    for field, value in [('Ua', 'firefox'), ('Os', 'windows'), ('Screen', '1920x1080'),
                         ('Timezone', 'America/New_York'), ('Cpu', '8'), ('Memory', '4'), ('Touch', '5')]:
        driver.find_element('css selector', f'#reading{field} option[value="{value}"]').click()
    wait.until(lambda d: d.find_element('id', 'saveGroups').is_enabled())
    driver.find_element('id', 'saveGroups').click()
    wait.until(lambda d: not d.find_element('id', 'saveGroups').is_enabled())
    driver.find_element('id', 'addRule').click()
    driver.find_element('id', 'ruleHost').send_keys('127.0.0.1')
    for field, value in [('ruleGroup', 'reading'), ('ruleFont', 'monospace'), ('ruleLanguage', 'ja-JP')]:
        driver.find_element('css selector', f'#{field} option[value="{value}"]').click()
    driver.find_element('css selector', '#ruleFingerprint summary').click()
    driver.find_element('css selector', '#ruleCpu option[value="4"]').click()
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
    assert first['ua'] == server.ua and 'Firefox/161.' in server.ua and 'Windows NT' in server.ua
    assert first['platform'] == 'Win32' and first['screen'] == [1920, 1080, 1920, 1080]
    assert first['timezone'] == 'America/New_York' and first['offset'] == 240
    assert first['cpu'] == 4 and first['touch'] == 5
    assert first['memory'] == (None if native['memory'] is None else 4)
    assert server.language == 'ja-JP', server.language
    driver.refresh()
    assert driver.execute_script('return window.first') == first
    font = "return getComputedStyle(document.querySelector('p')).fontFamily"
    wait.until(lambda d: d.execute_script(font) == 'monospace')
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
    assert driver.execute_script('return window.first') == native
    print('Site font, language and fingerprints applied and restored', flush=True)


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), Probe) as probe:
        Thread(target=probe.serve_forever, daemon=True).start()
        for name in ('firefox', 'chrome'):
            package, = Path('dist').glob(f'MoeMask-{name}-*.zip')
            with TemporaryDirectory() as tmp, install(name, package, Path(tmp)) as (driver, url):
                check(driver, url)
                if name == 'firefox':
                    functional(driver, url, probe)
            if name == 'chrome':
                with TemporaryDirectory() as tmp:
                    with install(name, package, Path(tmp), grant_test_site=True) as (driver, url):
                        functional(driver, url, probe)
        probe.shutdown()
