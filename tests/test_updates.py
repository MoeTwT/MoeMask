"""Run the real feed publisher against a local bare repository and mock Release."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile
import textwrap
import unittest
from xml.etree import ElementTree as ET
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]
URL = 'https://github.com/MoeTwT/MoeMask/releases/download/'
CHROME = 'gdokcdghhdnmkeihioakokphlcplhnem'
FIREFOX = 'moemask@moetwt.github.io'


class UpdateTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.remote = self.work / 'origin.git'
        subprocess.run(['git', 'init', '-q', '--bare', str(self.remote)], check=True)
        workflow = (ROOT / '.github/workflows/update-feed.yml').read_text()
        publisher = textwrap.dedent(workflow.split('run: |\n', 1)[1])
        self.script = """
            gh() {
              case "$1" in
                api) cat "$FIXTURE/release.json" ;;
                release) cp "$FIXTURE/$package" "$FIXTURE/SHA256SUMS" . ;;
                *) return 1 ;;
              esac
            }
        """ + publisher.replace('https://github.com/$GH_REPO.git', self.remote.as_uri())

    def publish(self, name, version, *, corrupt=False, draft=False, prerelease=False, fail=False):
        ext = 'crx' if name == 'chrome' else 'xpi'
        package = f'MoeMask-{name}-{version}.{ext}'
        manifest = json.loads((ROOT / 'extension' / name / 'manifest.json').read_bytes())
        manifest['version'] = version
        with ZipFile(self.work / package, 'w') as archive:
            archive.writestr('manifest.json', json.dumps(manifest))
        digest = hashlib.sha256((self.work / package).read_bytes()).hexdigest()
        (self.work / 'SHA256SUMS').write_text(f'{digest}  {package}\n')
        asset = dict(name=package, state='uploaded', digest='sha256:' + ('0' * 64 if corrupt else digest),
                     browser_download_url=f'{URL}v{version}/{package}')
        release = dict(tag_name='v' + version, draft=draft, prerelease=prerelease, assets=[asset])
        (self.work / 'release.json').write_text(json.dumps(release))
        env = dict(HOME=str(self.work), TMPDIR=str(self.work), PATH=os.environ['PATH'],
                   GIT_ALLOW_PROTOCOL='file', FIXTURE=str(self.work), GH_REPO='MoeTwT/MoeMask',
                   VERSION=version, BROWSER=name)
        result = subprocess.run(['bash', '-c', self.script], cwd=self.work, env=env,
                                capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, not fail, result.stderr)
        return asset

    def read(self, name):
        return subprocess.check_output(['git', 'show', 'updates:' + name], cwd=self.remote)

    def test_separate_publication_and_retry(self):
        chrome = self.publish('chrome', '0.2.9')
        xml = ET.fromstring(self.read('chrome.xml'))
        self.assertEqual(xml.tag, '{http://www.google.com/update2/response}gupdate')
        self.assertEqual(xml[0].get('appid'), CHROME)
        self.assertEqual(xml[0][0].get('codebase'), chrome['browser_download_url'])
        self.assertEqual('sha256:' + xml[0][0].get('hash_sha256'), chrome['digest'])
        self.assertEqual(xml[0][0].get('version'), '0.2.9')
        ff = self.publish('firefox', '0.2.9')
        previous = self.read('firefox.json')
        item, = json.loads(previous)['addons'][FIREFOX]['updates']
        self.assertEqual(item['update_link'], ff['browser_download_url'])
        self.assertEqual(item['update_hash'], ff['digest'])
        self.assertEqual(item['version'], '0.2.9')
        self.publish('chrome', '0.2.10')
        self.publish('chrome', '0.2.10')
        self.publish('chrome', '0.2.9', fail=True)
        self.assertEqual(self.read('firefox.json'), previous)
        self.assertEqual(ET.fromstring(self.read('chrome.xml'))[0][0].get('version'), '0.2.10')

    def test_reject_unpublished_and_corrupt(self):
        self.publish('firefox', '1.0.0')
        previous = self.read('firefox.json')
        for reason in ('corrupt', 'draft', 'prerelease'):
            self.publish('firefox', '1.0.1', fail=True, **{reason: True})
            self.assertEqual(self.read('firefox.json'), previous)
