"""Build the optional domain data archive from a reviewed, pinned snapshot."""
from datetime import date
from hashlib import sha256
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
SOURCE = 'MetaCubeX/meta-rules-dat'
REVISION = '661ebff55677c4bb771bd7fa71ebd225c1e7e711'
LICENSE_REV = 'd5c07fe6e90ce163e73b52e74e03965cf03b9f3a'
SNAPSHOT = date(2026, 12, 23)
# Expected MMR digests pin both the accepted records and their matching scopes.
PACKS = {
    'twitter': ('twitter', '8e28043346b0573d83e76f3d08c8a4ba332a8ea1c67a8735094034a16ba703e2'),
    'bilibili': ('bilibili', '7f3b4278d08e6c8e646c9dd483e920666bb5e5000338134d8895d36b6a437d92'),
    'apple': ('apple', '839ec8a73e32d59e5fffea0725672541c0ab181b9e64247ae5d09c21d2a93099'),
    'google': ('google', '27e8fd811720d00d58fa951cf2c8febf740f706d14fb8d7174dc0be6e4ba2f3e'),
    'category-ads-all': ('category-ads-all', '49a2a6d4826020a9eba9234b2838abb46de6a1328229bd8730f7b577d338a038'),
    'cn': ('cn-domain', '379aaff74250462482143d09e3c8aeade2aeb6f4052b7b3bd9d1caca9d9acb96'),
    'geolocation-!cn': ('geolocation-no-cn', '61e52e82e97252f93cf08099c65b1e1e5064f929b71a39172345e41df9c00136'),
    'gfw': ('supplemental', '86f38cc3a43293f63147853cf3972582ab521d4983a5626b735a2dacd99d5011'),
}


def fetch(revision, path):
    return subprocess.check_output([
        'curl', '--fail', '--silent', '--show-error', '--max-time', '40',
        '--max-filesize', '5242880', '--retry', '2',
        f'https://raw.githubusercontent.com/{SOURCE}/{revision}/{path}',
    ])


def build(folder):
    license_data = fetch(LICENSE_REV, 'LICENSE')
    if b'GNU GENERAL PUBLIC LICENSE' not in license_data:
        raise ValueError('Missing upstream license')
    assets = {'source/LICENSE.txt': license_data}
    instructions = [f"""MoeMask 域名规则包    {SNAPSHOT}

解压后到「设置 → 域名规则集 → 添加规则集 → 本地文件」，选择需要的 .mmr 文件。
核对匹配范围和分组后再授权。建议先试用 twitter.mmr 或 bilibili.mmr。
超过 80 条的列表需要授权所有 HTTP 和 HTTPS 网站。大型列表注册可能需要较长时间。
多份列表可能重叠。建议先添加大类，再添加具体服务。同一范围最后应用的规则集优先。
域名分类只选择隐私偏好，不会切换网络线路或拦截广告。规则包不会自动更新。
编译时会跳过不符合扩展域名要求的记录。各包条数见下表，来源和许可见 source 目录。
"""]
    notice = [f"""Domain snapshot converted to MoeMask MMR v1 on {SNAPSHOT}.
Source: https://github.com/{SOURCE}/tree/{REVISION}/geo/geosite
Original .mrs and .list files are included under the upstream GPL v3 license.
The .mmr files are distributed under the same license. The browser extension
is separate. Conversion normalizes and deduplicates hostnames, skips unsupported
hosts and stores suffix-compressed records. The text lists may contain duplicates.
To rebuild with Node.js 24, copy the source directory to the root of
https://github.com/MoeTwT/MoeMask/tree/v0.2.10 and run the commands below.
"""]
    for key, (name, expected) in PACKS.items():
        for ext in ['mrs', 'list']:
            data = fetch(REVISION, f'geo/geosite/{key}.{ext}')
            assets[f'source/{key}.{ext}'] = data
        source = folder / f'{key}.mrs'
        source.write_bytes(assets[f'source/{key}.mrs'])
        target = folder / f'{name}.mmr'
        result = subprocess.check_output(['node', ROOT / 'scripts/compile-list.mjs', source, target], text=True)
        compiled = target.read_bytes()
        if sha256(compiled).hexdigest() != expected:
            raise ValueError(f'Unexpected compiled data for {name}')
        assets[target.name] = compiled
        instructions.append(f'{target.name}  {result.strip()}')
        notice.append(f"node scripts/compile-list.mjs 'source/{source.name}' '{target.name}'")
    assets['README.txt'] = ('\n'.join(instructions) + '\n').encode()
    assets['source/NOTICE.txt'] = ('\n'.join(notice) + '\n').encode()
    assets['SHA256SUMS'] = ''.join(f'{sha256(data).hexdigest()}  {name}\n'
                                   for name, data in sorted(assets.items())).encode()
    out = Path(f'MoeMask-domains-{SNAPSHOT}.zip')
    with ZipFile(out, 'x') as archive:
        for name, data in assets.items():
            info = ZipInfo(name, (SNAPSHOT.year, SNAPSHOT.month, SNAPSHOT.day, 0, 0, 0))
            archive.writestr(info, data, compress_type=ZIP_DEFLATED)
    print(out)


if __name__ == '__main__':
    with TemporaryDirectory() as folder:
        build(Path(folder))
