import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from scripts.version import choose, prepare


class VersionTests(unittest.TestCase):
    def test_numeric_order_and_manual_bumps(self):
        tags = ['v0.9.9', 'v0.10.2', 'v1.0.0-beta.1', 'build-7', 'v0.10.12']
        self.assertEqual(choose('0.2.0', [], []), '0.2.0')
        self.assertEqual(choose('0.10.12', tags, []), '0.10.13')
        self.assertEqual(choose('0.9.9', tags, []), '0.10.13')
        self.assertEqual(choose('1.0.0', tags, []), '1.0.0')
        self.assertEqual(choose('0.10.12', tags, ['v0.10.12']), '0.10.12')
        with self.assertRaisesRegex(ValueError, 'older tag'):
            choose('0.9.9', tags, ['v0.9.9'])

    def test_invalid_versions_and_patch_exhaustion(self):
        for invalid in ['0.0.0', '0.1', 'v0.2.0', '1.02.3', '65536.1.0', '1.2.3-beta', None]:
            with self.subTest(version=invalid), self.assertRaises(ValueError):
                choose(invalid, [], [])
        with self.assertRaisesRegex(ValueError, 'Patch exhausted'):
            choose('1.0.0', ['v1.1.65535'], [])


class ReleaseRetryTests(unittest.TestCase):
    # An isolated fixture with a local tracking ref; no remote or network access.
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.git('init', '-q', '-b', 'main')
        self.git('config', 'user.name', 'Test')
        self.git('config', 'user.email', 'test@example.org')
        self.paths = []
        for browser in ('chrome', 'firefox'):
            path = self.root / 'extension' / browser / 'manifest.json'
            path.parent.mkdir(parents=True)
            path.write_text('{"version":"0.2.0","name":"偏好"}\n', encoding='utf-8')
            self.paths.append(path)
        self.snapshot('First release')

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.root, text=True).strip()

    def snapshot(self, message):
        self.git('add', 'extension')
        self.git('commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', message)
        self.git('update-ref', 'refs/remotes/origin/main', 'HEAD')

    def test_mismatch_aborts_before_edit(self):
        self.paths[1].write_text('{"version":"0.2.1"}')
        with self.assertRaisesRegex(ValueError, 'versions differ'):
            prepare(self.root)
        self.assertEqual(json.loads(self.paths[0].read_bytes())['version'], '0.2.0')

    def test_first_release_patch_and_retries(self):
        self.assertEqual(prepare(self.root), '0.2.0')
        self.assertEqual(self.git('status', '--porcelain'), '')
        self.git('tag', 'v0.2.0')
        self.assertEqual(prepare(self.root), '0.2.0')
        self.snapshot('New work')
        source = self.git('rev-parse', 'HEAD')
        self.assertEqual(prepare(self.root), '0.2.1')
        for path in self.paths:
            self.assertEqual(json.loads(path.read_bytes()), {'version': '0.2.1', 'name': '偏好'})
        self.snapshot('chore: release v0.2.1 [skip ci]')
        self.git('tag', 'v0.2.1')
        self.assertEqual(prepare(self.root), '0.2.1')
        self.git('checkout', '-q', '--detach', source)
        self.assertEqual(prepare(self.root), '0.2.1')
        self.assertEqual(self.git('diff', 'origin/main'), '')

    def test_stale_job_skips_release(self):
        self.snapshot('Newer unrelated work')
        self.git('checkout', '-q', '--detach', 'HEAD^')
        self.assertIsNone(prepare(self.root))
        self.assertEqual(self.git('status', '--porcelain'), '')
