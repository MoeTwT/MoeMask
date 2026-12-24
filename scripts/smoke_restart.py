"""Test a Chrome process restart with a persistent unpacked extension (Linux).

Requires Selenium, chromedriver and CHROME_BIN or google-chrome. Uses a
disposable profile with HTTP(S) host access, never the user's installation.
Run from the repository root after packaging. Examples:

    python3 scripts/smoke_restart.py --size 53 --runs 3
    python3 scripts/smoke_restart.py --suffix zzrestart.test --fallback reading
    python3 scripts/smoke_restart.py --mmr domains.mmr --suffix example.org
    python3 scripts/smoke_restart.py --launch page --fallback reading --unlisted unlisted.test --https

Compare --launch direct (which may expose native values) with page or fragment.
For HTTPS tests OpenSSL generates a temporary certificate trusted only by the
test profile via its public-key hash.

The selected suffix must be a domain tree in the MMR file. Browser DNS rules
map test hosts to the loopback server and deny all other domain lookups.
"""
import argparse
import base64
from contextlib import contextmanager
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import select
import shutil
import ssl
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
import time
from zipfile import ZipFile

from selenium import webdriver
from selenium.common.exceptions import WebDriverException
from selenium.webdriver.support.ui import WebDriverWait


def log(**event):
    print(json.dumps(event, ensure_ascii=False), flush=True)


def elapsed(start):
    return round((time.monotonic() - start) * 1000)


class Probe(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path.split('?')[0] != '/':
            self.send_response(204)
            self.end_headers()
            return
        self.server.requests.append(dict(host=self.headers['Host'].split(':')[0],
                                         ua=self.headers.get('User-Agent'), lang=self.headers.get('Accept-Language'),
                                         ms=elapsed(self.server.start)))
        self.send_response(200)
        self.send_header('Content-Type', 'text/html')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(b'''<!doctype html><script>
          const ctx = document.createElement('canvas').getContext('2d');
          ctx.fillStyle = '#345678';
          ctx.fillRect(0, 0, 24, 12);
          const media = ctx.getImageData(0, 0, 24, 12).data.join(',');
          window.first = {media, host:location.hostname, ua:navigator.userAgent, lang:navigator.language,
            cpu:navigator.hardwareConcurrency, platform:navigator.platform};
          navigator.sendBeacon('/sample', JSON.stringify(first));
        </script>''')

    def do_POST(self):
        if self.path == '/sample':
            data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            self.server.samples.append(dict(**data, ms=elapsed(self.server.start)))
        self.send_response(204)
        self.end_headers()


@contextmanager
def seed_browser(binary, flags, extension):
    options = webdriver.ChromeOptions()
    options.binary_location = binary
    options.enable_webextensions = True
    options.enable_bidi = True
    options.add_experimental_option('prefs', {'extensions.ui.developer_mode': True})
    for flag in flags:
        options.add_argument(flag)
    driver = webdriver.Chrome(options=options)
    pid = driver.capabilities['goog:processID']
    fd = os.pidfd_open(pid)
    try:
        driver.set_script_timeout(240)
        key = driver.install_web_extension(str(extension)).id
        # A plain BiDi installation expires at session end. Reload it through
        # the developer-mode UI so the next process has a normal unpacked install.
        driver.get('chrome://extensions')
        WebDriverWait(driver, 10).until(lambda d: d.execute_script("""
          const card = document.querySelector('extensions-manager')?.shadowRoot
            .querySelector('extensions-item-list')?.shadowRoot.getElementById(arguments[0]);
          const button = card?.shadowRoot.querySelector('#dev-reload-button');
          if (!button?.getBoundingClientRect().width) return false;
          button.click();
          return true;
        """, key))
        base = 'chrome-extension://' + key
        time.sleep(.5)  # The management page reloads this temporary installation asynchronously.
        driver.get(base + '/options.html')
        WebDriverWait(driver, 10).until(lambda d: d.execute_script('return !!globalThis.MoeUI'))
        yield driver, key, base
    finally:
        driver.quit()
        poll = select.poll()
        poll.register(fd, select.POLLIN)
        exited = poll.poll(15000)
        os.close(fd)
        assert exited, 'Chrome did not exit'


def registration(profile, key):
    settings = json.loads((profile / 'Default' / 'Preferences').read_text())['extensions']['settings'][key]
    assert settings['location'] == 4 and not settings.get('disable_reasons'), 'Expected active unpacked extension'
    return settings['first_install_time'], settings['last_update_time']


@contextmanager
def restart(binary, flags, profile, url, server):
    endpoint = profile / 'DevToolsActivePort'
    previous = endpoint.read_text() if endpoint.exists() else ''
    server.requests.clear()
    server.samples.clear()
    # Start a new process with no extension install flags, refresh or worker delay.
    server.start = time.monotonic()
    process = subprocess.Popen([binary, *flags, '--remote-debugging-port=0', url], stderr=subprocess.DEVNULL)
    driver = None
    try:
        while True:
            current = endpoint.read_text() if endpoint.exists() else ''
            if current != previous and len(current.splitlines()) == 2:
                break
            if process.poll() is not None or elapsed(server.start) > 60000:
                raise RuntimeError('Chrome startup failed')
            time.sleep(.05)
        options = webdriver.ChromeOptions()
        options.binary_location = binary
        options.debugger_address = '127.0.0.1:' + current.splitlines()[0]
        options.add_experimental_option('enableExtensionTargets', True)
        driver = webdriver.Chrome(options=options)
        driver.set_script_timeout(240)
        yield driver
    finally:
        try:
            if driver is not None:
                try:
                    driver.execute_cdp_cmd('Browser.close', {})
                except WebDriverException:
                    # Chrome may close the debugging target before sending
                    # the reply. Confirm process exit and its status below.
                    pass
            else:
                process.terminate()
        finally:
            if driver is not None:
                driver.quit()
            process.wait(timeout=30)
        assert process.returncode == 0, process.returncode


def save(driver, args):
    source = base64.b64encode(args.mmr.read_bytes()).decode() if args.mmr else ''
    result = driver.execute_async_script(r"""
      const [size, source, suffix, fallback, name, done] = arguments;
      (async () => {
        const {api} = MoeUI, config = MoeRules.defaults();
        Object.assign(config.groups.personal, {ua:'firefox', os:'windows', language:'ja-JP', cpu:'4'});
        Object.assign(config.groups.reading, {ua:'chrome', os:'macos', language:'ko-KR', cpu:'8', canvas:'site'});
        config.rules.push({host:'native.' + suffix, match:'exact', group:'native'});
        let pack;
        if (source) {
          pack = MoeLists.selectBroad(MoeLists.binaryPreview(MoeCompiled.bytes(source)), new Set());
          if (!pack.text.split('\n').includes('+.' + suffix)) throw Error('Missing test suffix ' + suffix);
        } else {
          const lines = Array.from({length:size}, (_, i) => '+.host-' + i + '.test');
          lines[size - 1] = '+.' + suffix;
          pack = {text:lines.join('\n'), count:size};
        }
        const item = {name, group:'personal', ...(pack.compiled ? {compiled:pack.compiled} : {text:pack.text})};
        const domainLists = MoeLists.serialize(MoeLists.validate([item]));
        const start = performance.now();
        await api.storage.local.set({config, domainLists, fallback,
          fallbackRotation: fallback === 'reading' ? {days:7, start:Date.now()} : null});
        const state = await api.runtime.sendMessage({type:'refresh'});
        if (state.error || state.fallbackPending || state.protection !== 'normal') throw Error(JSON.stringify(state));
        return {domains:pack.count, apply_ms:Math.round(performance.now() - start)};
      })().then(done, e => done({error:String(e)}));
    """, args.size, source, args.suffix, args.fallback, args.mmr.name if args.mmr else 'cold.mmr')
    assert 'error' not in result, result
    return result


def enable_https(work, server):
    cert, key = work / 'cert.pem', work / 'key.pem'
    subprocess.run(['openssl', 'req', '-newkey', 'rsa:2048', '-nodes', '-x509', '-days', '1',
                    '-subj', '/CN=localhost', '-keyout', key, '-out', cert], check=True, stderr=subprocess.DEVNULL)
    public = subprocess.check_output(['openssl', 'pkey', '-in', key, '-pubout', '-outform', 'DER'])
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(cert, key)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    return '--ignore-certificate-errors-spki-list=' + base64.b64encode(hashlib.sha256(public).digest()).decode()


def test(work, server, args):
    extension, profile = work / 'extension', work / 'profile'
    with ZipFile(args.zip) as bundle:
        bundle.extractall(extension)
    manifest = extension / 'manifest.json'
    data = json.loads(manifest.read_text())
    data['host_permissions'] = data.pop('optional_host_permissions')
    manifest.write_text(json.dumps(data))
    protected = args.unlisted or 'cold.' + args.suffix
    exception = 'native.' + args.suffix
    flags = ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
             '--disable-sync', '--disable-component-update', '--no-proxy-server',
             f'--host-resolver-rules=MAP {protected} 127.0.0.1, MAP *.{args.suffix} 127.0.0.1, MAP *.test 127.0.0.1, MAP * ~NOTFOUND',
             '--user-data-dir=' + str(profile)]

    if args.https:
        flags.append(args.certificate_flag)
    scheme = 'https' if args.https else 'http'

    def address(host):
        return f'{scheme}://{host}:{server.server_port}/'

    def visit(driver, host):
        driver.get(address(host))
        request = server.requests[-1]
        assert request['host'] == host, request
        return request['ua'], request['lang'], driver.execute_script('return window.first')

    server.requests, server.samples, server.start = [], [], time.monotonic()
    with seed_browser(args.binary, flags, extension) as (driver, key, base):
        original = visit(driver, exception)
        driver.get(base + '/options.html')
        WebDriverWait(driver, 10).until(lambda d: d.execute_script(
            "return !!globalThis.MoeUI && !document.documentElement.classList.contains('localizing')"))
        log(stage='save', browser=driver.capabilities['browserVersion'], version=data['version'],
            fallback=args.fallback, launch=args.launch, scheme=scheme, host=protected, **save(driver, args))
        ua, language, sample = visit(driver, 'warm.' + args.suffix)
        assert ua == sample['ua'] and 'Firefox/161.' in ua and sample['platform'] == 'Win32'
        assert language == sample['lang'] == 'ja-JP' and sample['cpu'] == 4
        assert visit(driver, exception) == original
        expected = dict(sample, host=protected)
        if args.unlisted:
            ua, language, expected = visit(driver, protected)
            assert language == expected['lang'] == 'ko-KR' and expected['cpu'] == 8
            assert 'Macintosh' in ua and expected['platform'] == 'MacIntel'
            assert expected['media'] != original[2]['media']
            assert expected['ua'] == ua
    installed = registration(profile, key)
    failed = []
    for i in range(1, args.runs + 1):
        target = address(protected) + '?sample=1%20x&page=2#section'
        page = base + '/startup.html'
        launch = {'direct': target, 'page': page, 'fragment': page + '#' + target}[args.launch]
        with restart(args.binary, flags, profile, launch, server) as driver:
            ready = WebDriverWait(driver, 120)
            if args.launch == 'page':
                ready.until(lambda d: d.execute_script("return document.querySelector('#launch')?.hidden === false"))
                assert not server.requests and not server.samples
                driver.find_element('id', 'address').send_keys(target)
                driver.find_element('css selector', '#launch button').click()
            ready.until(lambda _: server.samples)
            assert driver.current_url == target, driver.current_url
            first, script = server.requests[0], server.samples[0]
            assert first['host'] == script['host'] == protected
            wire = (first['ua'], first['lang']) == (ua, language)
            js = all(script[key] == value for key, value in expected.items())
            native = visit(driver, exception) == original
            driver.get(base + '/about.html')
            before = time.monotonic()
            healthy = driver.execute_async_script("""
              chrome.runtime.sendMessage({type:'status'}).then(s => arguments[0](
                s.protection === 'normal' && !s.error && !s.recovered));
            """)
            wait = elapsed(before)
            later_ua, later_language, later = visit(driver, protected)
            after = later_ua == later['ua'] == ua and later_language == later['lang'] == language
            if args.fallback == 'reading':
                fallback_ua, lang, reading = visit(driver, 'unlisted.test')
                assert lang == reading['lang'] == 'ko-KR' and fallback_ua == reading['ua'] and reading['cpu'] == 8
            log(stage='restart', iteration=i, request_ms=first['ms'], sample_ms=script['ms'],
                status_wait_ms=wait, wire=wire, js=js, native=native, healthy=healthy, after=after)
            if not (wire and js and native and healthy and after):
                failed.append(i)
        assert registration(profile, key) == installed, 'Unexpected reinstall'
    assert not failed, f'Failed restart runs: {failed}'


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--zip', type=Path)
    cli.add_argument('--mmr', type=Path, help='Use a local domain pack instead of generated entries')
    cli.add_argument('--suffix', default='example.com', help='Suffix covered by the list')
    cli.add_argument('--size', type=int, default=53)
    cli.add_argument('--runs', type=int, default=1)
    cli.add_argument('--fallback', choices=['native', 'reading'], default='native')
    cli.add_argument('--launch', choices=['direct', 'page', 'fragment'], default='direct')
    cli.add_argument('--unlisted', metavar='HOST', help='Start on this unlisted host with --fallback reading')
    cli.add_argument('--https', action='store_true', help='Serve the probe over local HTTPS (needs openssl)')
    args = cli.parse_args()
    args.binary = os.getenv('CHROME_BIN') or shutil.which('google-chrome') or shutil.which('chromium')
    if not args.binary:
        cli.error('Set CHROME_BIN to the Chrome executable')
    if args.zip is None:
        args.zip, = Path('dist').glob('MoeMask-chrome-*.zip')
    if args.unlisted is not None and args.fallback != 'reading':
        cli.error('--unlisted requires --fallback reading')
    for host in (args.suffix, args.unlisted):
        if host is not None and (not re.fullmatch(r'[a-z0-9-]+(?:\.[a-z0-9-]+)+', host) or len(host) > 240):
            cli.error('Expected an ASCII domain name')
    if not 1 <= args.size <= 200000 or args.runs < 1:
        cli.error('Invalid list size or run count')
    with TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1', 0), Probe) as server:
        work = Path(tmp).resolve()
        if args.https:
            args.certificate_flag = enable_https(work, server)
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            test(work, server, args)
        finally:
            server.shutdown()
