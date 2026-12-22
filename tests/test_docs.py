from pathlib import Path
import re
import unittest


class DocumentationTests(unittest.TestCase):
    def test_local_links(self):
        root = Path(__file__).resolve().parents[1]
        for page in [root / 'README.md', *root.glob('docs/*.md')]:
            for target in re.findall(r'\]\(([^)]+)\)', page.read_text(encoding='utf-8')):
                if target.startswith(('https://', '#')):
                    continue
                path = (page.parent / target.split('#')[0]).resolve()
                with self.subTest(page=page.name, target=target):
                    self.assertTrue(path.is_relative_to(root) and path.is_file())
