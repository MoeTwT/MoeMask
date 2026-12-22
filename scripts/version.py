"""Prepare both manifests for a main release in the read-only verification job."""

import json
from pathlib import Path
import re
import subprocess


def number(text):
    if not isinstance(text, str) or not re.fullmatch(r'(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}', text):
        raise ValueError('Expected a canonical three-part version')
    parts = tuple(map(int, text.split('.')))
    if not 0 < max(parts) <= 65535:
        raise ValueError('Version outside supported range')
    return parts


def choose(current, tags, at_head):
    declared = number(current)
    versions = [number(tag[1:]) for tag in tags if re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+', tag)]
    latest = max(versions, default=(0, 0, 0))
    # An existing tag is a retry, including recovery of a missing/draft release.
    if 'v' + current in at_head:
        if declared < latest:
            raise ValueError('Refusing to publish an older tag as the latest release')
        return current
    if declared > latest:
        return current
    major, minor, patch = latest
    if patch == 65535:
        raise ValueError('Patch exhausted; raise the minor or major version in both manifests')
    return f'{major}.{minor}.{patch + 1}'


def prepare(root):
    def git(*args):
        return subprocess.check_output(['git', *args], cwd=root, text=True).strip()

    head = git('rev-parse', 'HEAD')
    tip = git('rev-parse', 'origin/main')
    tags = git('tag', '--list', 'v*').splitlines()
    at_tip = git('tag', '--points-at', tip).splitlines()
    paths = [root / 'extension' / browser / 'manifest.json' for browser in ('chrome', 'firefox')]
    manifests = [json.loads(path.read_bytes()) for path in paths]
    current = manifests[0]['version']
    if current != manifests[1]['version']:
        raise ValueError('Manifest versions differ')
    if tip != head:
        # A full rerun after the atomic push still checks out the original SHA.
        # Only resume our own direct, tagged version commit. Publish verifies its tree.
        parent, subject = git('show', '-s', '--format=%P%n%s', tip).split('\n', 1)
        if parent != head or not any(subject == f'chore: release {tag} [skip ci]' for tag in at_tip):
            return None
        current = json.loads(git('show', f'{tip}:extension/chrome/manifest.json'))['version']
        if 'v' + current not in at_tip:
            raise ValueError('Version commit and tag disagree')
    version = choose(current, tags, at_tip)
    for path, manifest in zip(paths, manifests):
        if manifest['version'] != version:
            manifest['version'] = version
            path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
    return version


if __name__ == '__main__':
    print(prepare(Path.cwd()) or '')
