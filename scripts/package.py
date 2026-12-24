"""Validate a plain MV3 source tree and create reproducible release ZIPs."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

BROWSERS = ('chrome', 'firefox')
ASSETS = {'.js', '.mjs', '.css', '.html', '.json', '.png', '.svg', '.jpg', '.webp',
          '.woff', '.woff2', '.txt'}


def validate(files, browser):
    manifest = json.loads(files['manifest.json'])
    if manifest.get('manifest_version') != 3 or not manifest.get('name', '').strip():
        raise ValueError(f'{browser}: expected a named Manifest V3 extension')
    version = manifest['version']
    if not re.fullmatch(r'(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}', version):
        raise ValueError(f'{browser}: use a three-part numeric version')
    if version == '0.0.0' or max(map(int, version.split('.'))) > 65535:
        raise ValueError(f'{browser}: version outside supported range')

    bg = manifest['background']
    if browser == 'chrome':
        entries = [bg['service_worker']]
    else:
        entries = bg['scripts']
    if not isinstance(entries, list) or not entries:
        raise ValueError(f'{browser}: missing background entry point')
    for path in entries:
        if PurePosixPath(path).suffix not in ('.js', '.mjs') or not files[path].strip():
            raise ValueError(f'{browser}: invalid background script {path}')
    assets = list(manifest.get('icons', {}).values())
    for section, key in [('action', 'default_popup'), ('options_ui', 'page')]:
        if key in manifest.get(section, {}):
            assets.append(manifest[section][key])
    for script in manifest.get('content_scripts', []):
        assets.extend(script.get('js', []))
        assets.extend(script.get('css', []))
    for resource in manifest.get('declarative_net_request', {}).get('rule_resources', []):
        assets.append(resource['path'])
    for path in assets:
        if path not in files:
            raise ValueError(f'{browser}: missing resource {path}')
    return version


def collect(root, browser):
    if not (root / browser / 'manifest.json').is_file():
        raise ValueError(f'{browser}: missing manifest')
    files = {}
    for folder in (root / 'common', root / browser):
        if folder.is_symlink():
            raise ValueError(f'Unexpected link: {folder}')
        for path in sorted(folder.rglob('*')):
            rel = path.relative_to(folder)
            if path.is_symlink() or any(p.startswith('.') for p in rel.parts):
                raise ValueError(f'Unexpected hidden file or link: {path}')
            if path.is_dir():
                continue
            name = rel.as_posix()
            if name in files or path.suffix not in ASSETS:
                raise ValueError(f'Duplicate or unsupported file: {path}')
            if path.suffix == '.json':
                json.loads(path.read_bytes())
            if path.suffix in ('.js', '.mjs'):
                subprocess.run(['node', '--check', str(path)], check=True)
            files[name] = path.read_bytes()
    if 'about.html' in files:
        license_path = root.parent / 'LICENSE'
        if license_path.is_symlink() or 'LICENSE.txt' in files:
            raise ValueError('Invalid or duplicate project license')
        files['LICENSE.txt'] = license_path.read_bytes()
    if 'exit-zone-ui.js' in files:
        source = root.parent / 'worker' / 'index.mjs'
        if source.parent.is_symlink() or source.is_symlink() or 'worker-source.txt' in files:
            raise ValueError('Invalid or duplicate Worker template')
        files['worker-source.txt'] = source.read_bytes()
    return files


def build(root, out, tag=None, *, browser=None):
    if root.is_symlink():
        raise ValueError('Source must not be a symlink')
    if browser is not None and browser not in BROWSERS:
        raise ValueError('Unsupported browser')
    targets = BROWSERS if browser is None else (browser,)
    bundles = {target: collect(root, target) for target in targets}
    if (root / 'common' / 'profiles.js').is_file():
        compiler = Path(__file__).with_name('compile-presets.cjs')
        entries = json.loads(subprocess.check_output(['node', str(compiler), str(root)]))
        for files in bundles.values():
            for name, source in entries.items():
                if name in files:
                    raise ValueError(f'Duplicate preset: {name}')
                files[name] = source.encode('utf-8')
        if 'chrome' in bundles and (root / 'chrome' / 'fast').is_dir():
            fast = Path(__file__).with_name('compile-fast.cjs')
            generated = json.loads(subprocess.check_output(
                ['node', str(fast), str(root)], input=json.dumps(entries).encode()))
            for name, source in generated.items():
                if name in bundles['chrome']:
                    raise ValueError(f'Duplicate accelerator: {name}')
                bundles['chrome'][name] = source.encode('utf-8')
    versions = {validate(files, browser) for browser, files in bundles.items()}
    if len(versions) != 1:
        raise ValueError('Manifest versions differ')
    version = versions.pop()
    if tag is not None and tag != 'v' + version:
        raise ValueError('Tag must match the manifest version')
    out.mkdir(parents=True, exist_ok=False)
    sums = []
    for browser, files in bundles.items():
        archive = out / f'MoeMask-{browser}-{version}.zip'
        with ZipFile(archive, 'w') as z:
            for name in sorted(files):
                z.writestr(ZipInfo(name), files[name], compress_type=ZIP_DEFLATED)
        digest = hashlib.sha256(archive.read_bytes()).hexdigest()
        sums.append(f'{digest}  {archive.name}\n')
    (out / 'SHA256SUMS').write_text(''.join(sums), encoding='ascii')


if __name__ == '__main__':
    root = Path('extension')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tag', nargs='?')
    parser.add_argument('--browser', choices=BROWSERS)
    args = parser.parse_args()
    tag = args.tag
    if not root.exists() and tag is None:
        print('Design stage: no extension source. Skipping packaging for non-release checks.')
    elif not root.is_dir():
        sys.exit('No extension source. Cannot build a release.')
    else:
        build(root, Path('dist'), tag, browser=args.browser)
