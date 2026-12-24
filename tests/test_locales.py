from html.parser import HTMLParser
import json
from pathlib import Path
import re
import unittest

EXT = Path(__file__).resolve().parents[1] / 'extension'
COMMON = EXT / 'common'


class Template(HTMLParser):
    def __init__(self):
        super().__init__()
        self.keys = set()
        self.modules = []

    def handle_data(self, data):
        if data.strip() != '简体中文' and re.search('[一-龥]', data):
            self.keys.add(data.strip())

    def handle_starttag(self, tag, attrs):
        for name, value in attrs:
            if name in ('title', 'aria-label', 'placeholder', 'alt'):
                self.handle_data(value)
            if name == 'data-modules':
                self.modules.extend(value.split())


class TranslationTests(unittest.TestCase):
    def test_complete_local_catalogs(self):
        keys = set()
        loader = (COMMON / "page.js").read_text()
        for page in EXT.glob('*/*.html'):
            ui = Template()
            ui.feed(page.read_text())
            self.assertTrue(ui.modules, page)
            for module in ui.modules:
                self.assertRegex(module, r'^[a-z-]+\.js$')
                self.assertIn(f"'{module}': () => import('./{module}')", loader)
                self.assertTrue((page.parent / module).is_file() or (COMMON / module).is_file())
            keys.update(ui.keys)
        for script in EXT.glob('*/*.js'):
            if script.name == 'psl.js':
                continue
            for literal in re.findall(r"'((?:\\.|[^'\\\n])*)'", script.read_text()):
                if re.search('[一-龥]', literal) and literal != 'Aa 0123 你好':
                    keys.add(literal.replace(r'\n', '\n'))
        previous = None
        for code in ['en', 'ru', 'fa']:
            catalog = json.loads((COMMON / 'locales' / (code + '.json')).read_text())
            self.assertFalse(keys - catalog.keys(), (code, keys - catalog.keys()))
            if previous:
                self.assertEqual(set(previous), set(catalog))
            previous = catalog
            for key, message in catalog.items():
                self.assertTrue(message.strip(), (code, key))
                self.assertNotRegex(message, '[一-龥]')
                self.assertEqual(message.count('\n'), key.count('\n'), (code, key))
        self.assertRegex(json.loads((COMMON / 'locales/ru.json').read_text())['隐私设置'], '[а-яА-Я]')
        self.assertRegex(json.loads((COMMON / 'locales/fa.json').read_text())['隐私设置'], '[آ-ی]')

    def test_manifest_descriptions(self):
        for browser in ('chrome', 'firefox'):
            manifest = json.loads((EXT / browser / 'manifest.json').read_text())
            self.assertEqual(manifest['default_locale'], 'en')
            self.assertEqual(manifest['action']['default_title'], '__MSG_actionTitle__')
            self.assertEqual(manifest['description'], '__MSG_description__')
        for locale in ('en', 'zh_CN', 'ru', 'fa'):
            messages = json.loads((COMMON / '_locales' / locale / 'messages.json').read_text())
            self.assertTrue(messages['actionTitle']['message'].startswith('MoeMask · '))
            self.assertTrue(0 < len(messages['description']['message']) <= 132)
