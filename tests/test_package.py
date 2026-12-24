import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

from scripts.package import BROWSERS, build


class PackagingTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.source = self.root / 'extension'
        self.out = self.root / 'dist'
        common = self.source / 'common'
        common.mkdir(parents=True)
        (common / 'background.js').write_text('console.log("test");')
        for browser in BROWSERS:
            (self.source / browser).mkdir()
            self.manifest(browser, '1.2.3')

    def manifest(self, browser, version):
        bg = {'service_worker': 'background.js'} if browser == 'chrome' else {'scripts': ['background.js']}
        data = {'manifest_version': 3, 'version': version, 'name': 'Fixture', 'background': bg}
        (self.source / browser / 'manifest.json').write_text(json.dumps(data))

    def test_release_is_reproducible(self):
        other = self.root / 'other'
        build(self.source, self.out, 'v1.2.3')
        build(self.source, other, 'v1.2.3')
        self.assertEqual((self.out / 'SHA256SUMS').read_bytes(), (other / 'SHA256SUMS').read_bytes())
        for browser in BROWSERS:
            with ZipFile(self.out / f'MoeMask-{browser}-1.2.3.zip') as z:
                self.assertEqual(z.namelist(), ['background.js', 'manifest.json'])
                self.assertIsNone(z.testzip())

    def test_targeted_builds_match_combined(self):
        build(self.source, self.out, 'v1.2.3')
        sums = []
        for browser in BROWSERS:
            target = self.root / browser
            build(self.source, target, 'v1.2.3', browser=browser)
            name = f'MoeMask-{browser}-1.2.3.zip'
            self.assertEqual({f.name for f in target.iterdir()}, {name, 'SHA256SUMS'})
            self.assertEqual((target / name).read_bytes(), (self.out / name).read_bytes())
            sums.append((target / 'SHA256SUMS').read_bytes())
        self.assertEqual(b''.join(sums), (self.out / 'SHA256SUMS').read_bytes())
        with self.assertRaisesRegex(ValueError, 'Unsupported browser'):
            build(self.source, self.root / 'invalid', browser='unknown')

    def test_missing_browser(self):
        (self.source / 'firefox' / 'manifest.json').unlink()
        with self.assertRaisesRegex(ValueError, 'missing manifest'):
            build(self.source, self.out, 'v1.2.3')

    def test_versions_must_agree(self):
        self.manifest('firefox', '1.2.4')
        with self.assertRaisesRegex(ValueError, 'versions differ'):
            build(self.source, self.out)

    def test_tag_must_match(self):
        with self.assertRaisesRegex(ValueError, 'Tag'):
            build(self.source, self.out, 'v1.2.4')

    def test_no_hidden_files(self):
        (self.source / 'common' / '.env').touch()
        with self.assertRaisesRegex(ValueError, 'hidden'):
            build(self.source, self.out)

    def test_no_symlinks(self):
        (self.source / 'common' / 'link.txt').symlink_to(self.root)
        with self.assertRaisesRegex(ValueError, 'link'):
            build(self.source, self.out)

    def test_about_page_includes_project_license(self):
        (self.source / 'common' / 'about.html').write_text('<a href="LICENSE.txt">MIT</a>')
        (self.root / 'LICENSE').write_text('MIT fixture')
        build(self.source, self.out)
        for browser in BROWSERS:
            with ZipFile(self.out / f'MoeMask-{browser}-1.2.3.zip') as z:
                self.assertEqual(z.read('LICENSE.txt'), b'MIT fixture')

    def test_worker_template_is_a_local_text_copy_in_both_browsers(self):
        (self.source / 'common' / 'exit-zone-ui.js').write_text('void 0;')
        worker = self.root / 'worker'
        worker.mkdir()
        source = (Path(__file__).resolve().parents[1] / 'worker/index.mjs').read_bytes()
        (worker / 'index.mjs').write_bytes(source)
        build(self.source, self.out)
        for browser in BROWSERS:
            with ZipFile(self.out / f'MoeMask-{browser}-1.2.3.zip') as bundle:
                self.assertEqual(bundle.read('worker-source.txt'), source)
