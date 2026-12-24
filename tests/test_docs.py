from pathlib import Path
import re
import unittest


class DocumentationTests(unittest.TestCase):
    def test_local_links(self):
        root = Path(__file__).resolve().parents[1]
        for page in [*root.glob('README*.md'), root / 'worker/README.md', *root.glob('docs/*.md')]:
            for target in re.findall(r'\]\(([^)]+)\)', page.read_text(encoding='utf-8')):
                if target.startswith(('https://', '#')):
                    continue
                path = (page.parent / target.split('#')[0]).resolve()
                with self.subTest(page=page.name, target=target):
                    self.assertTrue(path.is_relative_to(root) and path.is_file())

    def test_language_switcher_and_worker_link(self):
        root = Path(__file__).resolve().parents[1]
        languages = {'README.md', 'README.zh-CN.md', 'README.ru.md', 'README.fa.md'}
        for filename in languages:
            text = (root / filename).read_text(encoding='utf-8')
            for other in languages - {filename}:
                self.assertIn('](' + other + ')', text[:500])
            self.assertIn('https://deploy.workers.cloudflare.com/?url=https://github.com/MoeTwT/MoeMask/tree/main/worker', text)
