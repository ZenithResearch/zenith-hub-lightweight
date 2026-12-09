#!/usr/bin/env python3
"""Offline per-user Mac installation and bounded owner-selected pilot lifecycle."""
from __future__ import annotations

import argparse
import fcntl
import hashlib
import importlib.metadata as metadata
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import shutil
import signal
import socket
import stat
import subprocess
import sys
import time
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import venv
import zipfile
import uuid

PROFILE_ROOT = Path(__file__).resolve().parent
DEFAULT = Path.home()/'Library/Application Support/Zenith/Process'
COMPONENTS = {'runtime': 'process_runtime', 'service': 'service_management'}
PROVIDER_PROJECTION = 'provider-projection'
MANAGED_COMPONENTS = {*COMPONENTS, PROVIDER_PROJECTION}
PROVIDER_PROJECTION_PORT = 8293
# Packaging is not authority activation. These are fixed opt-in payload roles.
NATIVE_ROLES = {
    'wallet-command': 'castalia-wallet-service',
    'owner-setup': 'castalia-wallet-local-review-setup',
    'result-attester': 'secs-frank-result',
    'context-verifier': 'process-runtime-secs-check',
}
WORKSPACE_ROLES = {'wallet-command': 'castalia-wallet-service',
                   'owner-setup': 'castalia-wallet-workspace-setup',
                   'context-verifier': 'process-runtime-secs-check'}
WORKSPACE_LIVE_ROLES = {**WORKSPACE_ROLES,
                        'result-attester': 'secs-frank-connector-result',
                        'result-owner-setup': 'secs-frank-connector-result-setup'}
WORKSPACE_PROVIDER_ROLES = {**WORKSPACE_LIVE_ROLES,
                            'provider-intake-opener': 'secs-provider-intake-v1'}
PROVIDER_QUEUE_PACKAGES = {'h2', 'hpack', 'httpcore2', 'httpx2', 'hyperframe',
                           'python-multipart', 'truststore', 'vercel-headers',
                           'vercel-internal-core', 'vercel-oidc', 'vercel-queue'}
PROVIDER_CRYPTO_PACKAGES = {'cffi', 'cryptography', 'pycparser'}
PROVIDER_RUNTIME_PACKAGES = PROVIDER_QUEUE_PACKAGES | PROVIDER_CRYPTO_PACKAGES
BASE_WHEEL_COUNT = 15
PROVIDER_WHEEL_COUNT = BASE_WHEEL_COUNT + len(PROVIDER_RUNTIME_PACKAGES)
MAX_NATIVE_BYTES = 64 * 1024 * 1024


def native_rows(profile):
    if profile.get('schema') == 'hub.process-macos-release.v1':
        require('native' not in profile and 'native_profile' not in profile,
                'Native payloads require an explicit local-review release')
        return []
    require(set(profile) == {'schema', 'platform', 'machine', 'python', 'components',
                            'wheels', 'native_profile', 'native'}
            and profile['schema'] == 'hub.process-macos-release.v2'
            and profile['native_profile'] in {'local-review-v1', 'workspace-v1',
                                              'workspace-live-provider-v1',
                                              'workspace-provider-v1'},
            'Unsupported Mac release profile')
    required = ({'workspace-v1': WORKSPACE_ROLES,
                 'workspace-live-provider-v1': WORKSPACE_LIVE_ROLES,
                 'workspace-provider-v1': WORKSPACE_PROVIDER_ROLES}
                .get(profile['native_profile'], NATIVE_ROLES))
    rows = profile['native']
    require(type(rows) is list and len(rows) == len(required),
            'Incomplete native payload closure')
    seen = set()
    for row in rows:
        require(type(row) is dict and set(row) == {'role', 'filename', 'bytes', 'sha256',
                                                  'source_commit', 'mode'},
                'Invalid native payload record')
        role = row['role']
        require(type(role) is str and role in required and role not in seen
                and row['filename'] == required[role]
                and type(row['bytes']) is int and 0 < row['bytes'] <= MAX_NATIVE_BYTES
                and type(row['mode']) is int and row['mode'] == 0o500
                and type(row['sha256']) is str and re.fullmatch('[a-f0-9]{64}', row['sha256'])
                and type(row['source_commit']) is str and re.fullmatch('[a-f0-9]{40}', row['source_commit']),
                'Invalid native payload pin')
        seen.add(role)
    require(seen == set(required), 'Incomplete native payload closure')
    return rows


def check_native_payload(path, row):
    require(not path.is_symlink() and path.is_file()
            and path.stat().st_size == row['bytes']
            and stat.S_IMODE(path.stat().st_mode) == row['mode']
            and sha(path) == row['sha256'], 'Native executable differs from release profile')


class InstallError(ValueError):
    pass


def require(test, message):
    if not test:
        raise InstallError(message)


def sha(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def save(path, value):
    with Path(path).open('x', encoding='utf-8') as f:
        os.fchmod(f.fileno(), 0o600)
        json.dump(value, f, sort_keys=True, indent=2)
        f.write('\n')


def load(path):
    return json.loads(Path(path).read_bytes())


def private(path, *, exists=True):
    require('..' not in Path(path).parts, 'Unsafe installation path')
    path = Path(os.path.abspath(path))
    require('..' not in Path(path).parts, 'Unsafe installation path')
    for p in (path, *path.parents):
        require(not p.is_symlink(), 'Installation paths cannot traverse symlinks')
        if p.exists():
            info = p.stat()
            require(info.st_uid in (0, os.getuid()), 'Installation ancestor has another owner')
            require(not info.st_mode & 0o022 or info.st_uid == 0 and info.st_mode & stat.S_ISVTX,
                    'Installation ancestor is writable by other users')
    if exists:
        info = path.stat()
        require(info.st_uid == os.getuid() and not info.st_mode & 0o077,
                'Installation requires a private owner-controlled directory/file')
    return path


def host(profile):
    require(sys.platform == profile['platform'] and platform.machine() == profile['machine'],
            'This bundle requires an Apple silicon Mac')
    require(list(sys.version_info[:2]) == profile['python'], 'Install Python 3.12 before continuing')
    require(os.getuid() != 0, 'Run as your normal Mac account, without sudo')


def environment(root, *, transport_oidc=False):
    value = {'PATH': os.defpath, 'HOME': str(root/'home'), 'LANG': 'C.UTF-8',
             'PYTHONNOUSERSITE': '1', 'PYTHONDONTWRITEBYTECODE': '1',
             'PIP_CONFIG_FILE': os.devnull, 'PIP_DISABLE_PIP_VERSION_CHECK': '1'}
    if transport_oidc:
        token = os.environ.get('VERCEL_OIDC_TOKEN')
        require(type(token) is str and 0 < len(token) <= 16384
                and '\x00' not in token and token.count('.') == 2,
                'A bounded Vercel Queue transport credential is required')
        value['VERCEL_OIDC_TOKEN'] = token
    return value


def run(argv, root, timeout=30, *, check=True):
    # Spool bounded output; do not accumulate a runaway child in memory.
    with tempfile.TemporaryFile(dir=root/'logs') as out, tempfile.TemporaryFile(dir=root/'logs') as err:
        child = subprocess.Popen([str(x) for x in argv], cwd=root, env=environment(root),
                                 stdin=subprocess.DEVNULL, stdout=out, stderr=err)
        deadline = time.monotonic()+timeout
        reason = None
        while child.poll() is None:
            if time.monotonic() >= deadline:
                reason = 'Local command timed out'
            if os.fstat(out.fileno()).st_size+os.fstat(err.fileno()).st_size > 2*1024*1024:
                reason = 'Local command output exceeded its bound'
            if reason:
                child.kill();child.wait(timeout=5);break
            time.sleep(.02)
        if os.fstat(out.fileno()).st_size+os.fstat(err.fileno()).st_size>2*1024*1024:reason='Local command output exceeded its bound'
        out.seek(0);err.seek(0)
        stdout,stderr=out.read(2*1024*1024),err.read(2*1024*1024)
        if reason or check and child.returncode:
            name='command-'+uuid.uuid4().hex
            (root/'logs'/(name+'.stdout.log')).write_bytes(stdout)
            (root/'logs'/(name+'.stderr.log')).write_bytes(stderr)
            raise InstallError((reason or 'Local command failed')+'; private command logs retained')
        return subprocess.CompletedProcess(argv,child.returncode,stdout,stderr)


def valid_wheel_closure(profile, wheel_names, *, allow_previous_provider=False):
    if profile.get('installation_profile') == 'normalized-zenith-v1':
        base = {'anyio', 'attrs', 'certifi', 'frank-executor', 'h11', 'httpcore', 'httpx',
                'idna', 'jsonschema', 'jsonschema-specifications', 'process-runtime',
                'referencing', 'rpds-py', 'service-management', 'typing_extensions'}
        expected = base | PROVIDER_RUNTIME_PACKAGES
        return (profile.get('schema') == 'hub.process-macos-release.v1'
                and len(profile['wheels']) == len(expected) and wheel_names == expected)
    if profile.get('native_profile') != 'workspace-provider-v1':
        return (len(profile['wheels']) == BASE_WHEEL_COUNT
                and len(wheel_names) == BASE_WHEEL_COUNT)
    current = (len(profile['wheels']) == PROVIDER_WHEEL_COUNT
               and len(wheel_names) == PROVIDER_WHEEL_COUNT
               and PROVIDER_RUNTIME_PACKAGES <= wheel_names)
    previous = (allow_previous_provider
                and len(profile['wheels']) == BASE_WHEEL_COUNT + len(PROVIDER_QUEUE_PACKAGES)
                and len(wheel_names) == BASE_WHEEL_COUNT + len(PROVIDER_QUEUE_PACKAGES)
                and PROVIDER_QUEUE_PACKAGES <= wheel_names
                and not PROVIDER_CRYPTO_PACKAGES & wheel_names)
    return current or previous


def check_bundle(bundle, expected, *, allow_previous_provider=False):
    bundle = Path(bundle).resolve()
    require(re.fullmatch('[a-f0-9]{64}', expected or '') and sha(bundle/'bundle.json') == expected,
            'Bundle manifest digest differs from the supplied release pin')
    manifest = load(bundle/'bundle.json')
    require(set(manifest) == {'schema', 'files'} and manifest['schema'] == 'hub.process-macos-bundle.v1',
            'Unsupported Mac bundle')
    for name, digest in manifest['files'].items():
        require(not Path(name).is_absolute() and '..' not in Path(name).parts and '\\' not in name,
                'Unsafe bundle member')
        p = bundle/name
        require(not any(q.is_symlink() for q in (p, *(bundle/q for q in p.relative_to(bundle).parents))
                        if q != Path('.')) and p.is_file() and sha(p) == digest,
                'Bundle content differs from release manifest')
    profile = load(bundle/'profile.json')
    native = native_rows(profile)
    wheel_names = {r['name'] for r in profile['wheels']}
    require(valid_wheel_closure(profile, wheel_names,
                                allow_previous_provider=allow_previous_provider),
            'Incomplete Mac dependency closure')
    expected_files = {'profile.json', 'process_mac.py'} | {'wheels/'+r['filename'] for r in profile['wheels']}
    expected_files |= {'native/'+r['filename'] for r in native}
    require(set(manifest['files']) == expected_files, 'Bundle has missing or unexpected payloads')
    for row in profile['wheels']:
        p = bundle/'wheels'/row['filename']
        require(p.name == row['filename'] and p.suffix == '.whl' and sha(p) == row['sha256']
                and p.stat().st_size == row['bytes'], 'Wheel differs from release profile')
    for row in native:
        check_native_payload(bundle/'native'/row['filename'], row)
    return profile


def bundle(wheelhouse, destination, *, profile_name='installation', nativehouse=None):
    wheelhouse, destination = Path(wheelhouse).resolve(), Path(destination).absolute()
    require(profile_name in {'installation', 'local-review', 'workspace'}, 'Unsupported bundle profile')
    profile = load(PROFILE_ROOT/('release.v1.json' if profile_name == 'installation'
                                else 'release.workspace.v1.json' if profile_name == 'workspace'
                                else 'release.local-review.v1.json'))
    require((profile_name == 'installation') == (profile.get('schema') == 'hub.process-macos-release.v1'),
            'Bundle profile selection differs from release')
    native = native_rows(profile)
    require(not native or nativehouse is not None, 'Supply the pinned native payload directory')
    require(nativehouse is None or native, 'Native payloads are not part of the installation-only release')
    if native:
        nativehouse = Path(nativehouse)
        require(nativehouse.is_dir() and not nativehouse.is_symlink(), 'Unsafe native payload directory')
        for row in native:
            check_native_payload(nativehouse/row['filename'], row)
    require(not destination.exists(), 'Bundle destination already exists')
    for row in profile['wheels']:
        p = wheelhouse/row['filename']
        require(p.is_file() and not p.is_symlink() and sha(p) == row['sha256'], 'Mac wheel pin mismatch')
    destination.mkdir(mode=0o700, parents=True)
    (destination/'wheels').mkdir(mode=0o700)
    for row in profile['wheels']:
        shutil.copyfile(wheelhouse/row['filename'], destination/'wheels'/row['filename'])
    if native:
        (destination/'native').mkdir(mode=0o700)
        for row in native:
            p = destination/'native'/row['filename']
            shutil.copyfile(nativehouse/row['filename'], p)
            p.chmod(row['mode'])
    shutil.copyfile(__file__, destination/'process_mac.py')
    save(destination/'profile.json', profile)
    files = {str(p.relative_to(destination)): sha(p) for p in destination.rglob('*') if p.is_file()}
    save(destination/'bundle.json', {'schema': 'hub.process-macos-bundle.v1', 'files': files})
    digest = sha(destination/'bundle.json')
    launcher = '''#!/bin/bash
set -euo pipefail
bundle_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"
for python in /opt/homebrew/bin/python3.12 /usr/local/bin/python3.12; do
  if [[ -x "$python" ]]; then
    exec "$python" -I -S -B "$bundle_dir/process_mac.py" install --bundle "$bundle_dir" --bundle-sha256 REPLACE_DIGEST "$@"
  fi
done
echo 'Python 3.12 is required. Install it, then open Install.command again.' >&2
exit 2
'''.replace('REPLACE_DIGEST', digest)
    if profile_name == 'workspace':
        launcher = launcher.replace('install --bundle', 'install --root "$HOME/Library/Application Support/Zenith/Process-Workspace" --runtime-port 8292 --service-port 8291 --bundle')
    elif native:
        launcher = launcher.replace('install --bundle', 'install --root "$HOME/Library/Application Support/Zenith/Process-Pilot" --runtime-port 8192 --service-port 8191 --bundle')
    (destination/'Install.command').write_text(launcher)
    (destination/'Install.command').chmod(0o700)
    result = {'bundle': str(destination), 'bundle_sha256': digest, 'wheel_count': len(profile['wheels'])}
    if native:
        result['native_count'] = len(native)
    return result


def inventory(root, *, seal=False):
    require(Path(sys.executable).absolute() == root/'venv/bin/python', 'Inventory requires the installed interpreter')
    site=root/'venv/lib/python3.12/site-packages'
    distributions={d.metadata['Name'].lower().replace('_','-'):d for d in metadata.distributions(path=[str(site)])}
    profile = load(root/'profile.json')
    result = {}
    for row in profile['wheels']:
        dist = distributions[row['name'].replace('_','-')]
        require(dist.version == row['version'], 'Installed package version differs from release')
        with zipfile.ZipFile(root/'wheels'/row['filename']) as archive:
            for member in archive.namelist():
                if member.endswith(('/', '/RECORD')):
                    continue
                require(not Path(member).is_absolute() and '..' not in Path(member).parts,
                        'Unsafe wheel payload')
                if '.data/data/' in member:
                    target = root/'venv'/member.split('.data/data/', 1)[1]
                else:
                    require('.data/' not in member, 'Unsupported wheel layout')
                    target = Path(dist.locate_file(member))
                require(not target.is_symlink() and target.resolve().is_relative_to(root/'venv') and not any(q.is_symlink() for q in target.parents if q.is_relative_to(root/'venv'))
                        and target.read_bytes() == archive.read(member), 'Installed wheel payload changed')
        result[row['name']] = dist.version
    require(not any(site.glob('*.pth')) and not (site/'sitecustomize.py').exists()
            and not (site/'usercustomize.py').exists(), 'Unexpected executable site configuration')
    files={}
    for path in site.rglob('*'):
        require(not path.is_symlink(), 'Symlink in installed packages')
        if path.is_file():files[str(path.relative_to(site))]=sha(path)
    record=root/'installed-files.json'
    if seal:save(record,files)
    else:require(files == load(record), 'Installed package inventory changed')
    return result


def installed(root, *, own_upgrade=False, allow_previous_provider=False):
    root = private(root)
    require(own_upgrade or (not (root/'logs/workspace-software-upgrade.json').exists() and not (root/'logs/workspace-software-upgrade.json').is_symlink()),
            'Workspace software upgrade requires reconciliation; retained backups are never rolled back automatically')
    receipt = load(root/'installed.json')
    host(load(root/'profile.json'))
    require(receipt['schema'] == 'hub.process-macos-installed.v1' and receipt['root'] == str(root),
            'Installation was relocated; reinstall at its final path')
    require(sha(Path(sys._base_executable).resolve()) == receipt['python_sha256'],
            'Python changed; reinstall with the current interpreter')
    check_bundle(root, receipt['bundle_sha256'],
                 allow_previous_provider=allow_previous_provider)
    require(sha(root/'control.py') == receipt['control_sha256'], 'Installed controller changed')
    require(sha(root/'installed-files.json') == receipt['installed_files_sha256'], 'Installed inventory changed')
    run([root/'venv/bin/python', '-I', '-S', '-B', root/'control.py', '_inventory', '--root', root], root)
    return receipt


def install(source, root, expected, runtime_port=8092, service_port=8091):
    profile = check_bundle(source, expected)
    host(profile)
    require(sha(__file__) == load(Path(source)/'bundle.json')['files']['process_mac.py'],
            'Use the controller delivered in this exact bundle')
    root = private(root, exists=False)
    require(not root.exists(), 'Installation already exists; data is never overwritten')
    require(type(runtime_port) is int and type(service_port) is int and runtime_port != service_port
            and all(1024 <= p <= 65535 for p in (runtime_port, service_port)), 'Invalid or duplicate ports')
    mode = {'local-review-v1': 'local_review', 'workspace-v1': 'workspace',
            'workspace-live-provider-v1': 'workspace',
            'workspace-provider-v1': 'workspace'}.get(profile.get('native_profile'), 'installation_only')
    if mode == 'workspace':
        require(root.name == 'Process-Workspace' and runtime_port == 8292 and service_port == 8291,
                'Workspace requires a separate Process-Workspace installation on ports 8292/8291')
    if mode == 'local_review':
        require(root.name == 'Process-Pilot' and runtime_port == 8192 and service_port == 8191,
                'Local review requires a separate Process-Pilot installation on ports 8192/8191')
    require(shutil.disk_usage(root.parent if root.parent.exists() else Path.home()).free >= 128*1024**2,
            'At least 128 MiB free disk space is required')
    root.mkdir(mode=0o700, parents=True)
    os.chmod(root, 0o700)
    for name in ('home', 'config', 'data', 'logs', 'jobs', *(['exports'] if mode == 'local_review' else [])):
        (root/name).mkdir(mode=0o700)
    shutil.copyfile(Path(source)/'bundle.json', root/'bundle.json')
    for name in load(Path(source)/'bundle.json')['files']:
        target = root/name
        target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        shutil.copyfile(Path(source)/name, target)
        if name in {'native/'+row['filename'] for row in native_rows(profile)}:
            target.chmod(0o500)
    shutil.copyfile(__file__, root/'control.py')
    venv.EnvBuilder(with_pip=True, symlinks=True).create(root/'venv')
    python = root/'venv/bin/python'
    wheels = [root/'wheels'/row['filename'] for row in profile['wheels']]
    command = [python, '-I', '-B', '-m', 'pip', 'install', '--isolated', '--no-index', '--no-deps',
               '--no-compile', '--no-cache-dir', '--disable-pip-version-check', *wheels]
    result = run(command, root, timeout=180, check=False)
    (root/'logs/install.log').write_bytes(result.stdout+result.stderr)
    require(result.returncode == 0, 'Offline package install failed; retain root and inspect logs/install.log')
    run([python, '-I', '-B', '-m', 'pip', 'check'], root)
    config = {'schema': 'hub.process-macos-config.v1', 'mode': mode,
              'runtime_port': runtime_port, 'service_port': service_port}
    save(root/'config/local.json', config)
    save(root/'config/frank.json', {'schema': 'frank.config.v1', 'environment': 'production',
         'runtime_endpoint': 'http://127.0.0.1:'+str(runtime_port), 'journal': str(root/'data/frank.db'),
         'allow_local_dev_untrusted': False,
         'integrations': {'schema': 'frank.integrations.v1', 'integrations': [], 'actors': []}})
    if mode == 'workspace':
        workspace_prepare_plan(root)
    run([python, '-I', '-S', '-B', root/'control.py', '_seal', '--root', root], root)
    save(root/'installed.json', {'schema': 'hub.process-macos-installed.v1', 'root': str(root),
         'bundle_sha256': expected, 'control_sha256': sha(root/'control.py'),
         'python_sha256': sha(Path(sys._base_executable).resolve()),
         'installed_files_sha256':sha(root/'installed-files.json'), 'authority_qualified': False})
    (root/'Process.command').write_text('''#!/bin/bash
set -euo pipefail
install_dir="$(cd -- "$(dirname -- "$0")" && pwd -P)"
action="${1:-doctor}"
if (($#)); then shift; fi
exec "$install_dir/venv/bin/python" -I -S -B "$install_dir/control.py" "$action" --root "$install_dir" "$@"
''')
    (root/'Process.command').chmod(0o700)
    return {'installed': True, 'root': str(root), 'authority': 'pending', 'external_effects': False}


def config(root):
    value = load(private(root/'config/local.json'))
    require(set(value) == {'schema', 'mode', 'runtime_port', 'service_port'}
            and value['schema'] == 'hub.process-macos-config.v1' and value['mode'] in {'installation_only', 'local_review', 'workspace'}
            and all(type(value[k]) is int and 1024 <= value[k] <= 65535 for k in ('runtime_port', 'service_port'))
            and value['runtime_port'] != value['service_port'], 'Invalid local installation configuration')
    if value['mode'] == 'local_review':
        require(load(root/'profile.json').get('native_profile') == 'local-review-v1'
                and root.name == 'Process-Pilot'
                and value['runtime_port'] == 8192 and value['service_port'] == 8191,
                'Local-review mode requires its isolated pinned release and ports')
    if value['mode'] == 'workspace':
        require(load(root/'profile.json').get('native_profile') in {
                    'workspace-v1', 'workspace-live-provider-v1', 'workspace-provider-v1'}
                and root.name == 'Process-Workspace' and value['runtime_port'] == 8292
                and value['service_port'] == 8291, 'Workspace target differs from isolated release')
    frank = load(private(root/'config/frank.json'))
    require(frank['environment'] == 'production' and frank['allow_local_dev_untrusted'] is False
            and frank['integrations'] == {'schema': 'frank.integrations.v1', 'integrations': [], 'actors': []},
            'Installation doctor does not activate providers or development authority')
    return value


# The release opts into this bounded physical-Mac pilot. No default install is
# upgraded in place, and the browser never supplies filenames or argv.
PILOT_ACTIONS = {'pilot-setup', 'pilot-initialize', 'pilot-next', 'pilot-inspect',
                 'pilot-resume', 'pilot-renew', 'pilot-export'}
PILOT_RUN = 'local-review-pilot-20261017-001'
PILOT_SELECTION = 'config/pilot-controller.json'
PILOT_OPERATION = 'data/pilot-operation.json'


def bounded_private(path, maximum=65536):
    path = private(path)
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        before = os.fstat(fd)
        require(stat.S_ISREG(before.st_mode) and before.st_uid == os.getuid()
                and stat.S_IMODE(before.st_mode) == 0o600 and before.st_nlink == 1
                and 0 < before.st_size <= maximum, 'Invalid private pilot input')
        with os.fdopen(os.dup(fd), 'rb') as stream:
            raw = stream.read(maximum + 1)
        after = os.fstat(fd)
        require(len(raw) == before.st_size and
                (before.st_dev, before.st_ino, before.st_size, before.st_mtime_ns, before.st_ctime_ns) ==
                (after.st_dev, after.st_ino, after.st_size, after.st_mtime_ns, after.st_ctime_ns),
                'Pilot input changed while being read')
        return raw
    finally:
        os.close(fd)


def closed_json(raw):
    def pairs(rows):
        result = {}
        for key, value in rows:
            require(key not in result, 'Duplicate pilot metadata key')
            result[key] = value
        return result
    try:
        return json.loads(raw, object_pairs_hook=pairs,
                          parse_constant=lambda value: (_ for _ in ()).throw(InstallError('Invalid pilot number')))
    except (ValueError, RecursionError):
        raise InstallError('Invalid pilot metadata') from None


def pilot_profile(root):
    value = config(root)
    require(value['mode'] == 'local_review' and root.name == 'Process-Pilot'
            and value['runtime_port'] == 8192 and value['service_port'] == 8191,
            'This action requires the isolated local-review installation')
    profile = load(root/'profile.json')
    require(profile.get('native_profile') == 'local-review-v1' and len(native_rows(profile)) == 4,
            'Local review requires the pinned native release')
    return value


def pilot_inputs(root, expected=None, *, workflow=False):
    pilot_profile(root)
    raw = bounded_private(root/PILOT_SELECTION, 16384)
    digest = hashlib.sha256(raw).hexdigest()
    if expected is not None:
        require(type(expected) is str and re.fullmatch('[a-f0-9]{64}', expected)
                and digest == expected, 'Pilot selection changed after review')
    selection = closed_json(raw)
    require(type(selection) is dict and set(selection) == {'schema', 'setup_plan_sha256', 'workflow_sha256'}
            and selection['schema'] == 'hub.process-macos-pilot.v1'
            and type(selection['setup_plan_sha256']) is str
            and re.fullmatch('[a-f0-9]{64}', selection['setup_plan_sha256'])
            and (selection['workflow_sha256'] is None or type(selection['workflow_sha256']) is str
                 and re.fullmatch('[a-f0-9]{64}', selection['workflow_sha256'])),
            'Invalid owner-selected pilot configuration')
    require(not workflow or selection['workflow_sha256'] is not None,
            'Select the exact workflow after native setup before execution')
    for name, key in [('config/pilot-setup-plan.json', 'setup_plan_sha256'),
                      ('config/pilot-workflow.json', 'workflow_sha256')]:
        if selection[key] is None:
            continue
        require(hashlib.sha256(bounded_private(root/name)).hexdigest() == selection[key],
                'Pilot input differs from owner selection')
    plan = closed_json(bounded_private(root/'config/pilot-setup-plan.json', 16384))
    require(type(plan) is dict and plan.get('schema') == 'castalia.wallet-local-review-setup.v1'
            and plan.get('pilot_root') == str(root), 'Owner plan selects another installation')
    return selection, digest


def pilot_complete(root, selection):
    raw = bounded_private(root/'authority/COMPLETE.json', 65536)
    receipt = closed_json(raw)
    require(type(receipt) is dict and receipt.get('schema') == 'castalia.wallet-local-review-setup-complete.v1'
            and receipt.get('plan_sha256') == selection['setup_plan_sha256']
            and receipt.get('root') == str(root) and receipt.get('run_id') == PILOT_RUN
            and receipt.get('activation') is False and type(receipt.get('configuration_hashes')) is dict,
            'Pilot setup is incomplete or selects another owner plan')
    hashes = receipt['configuration_hashes']
    require(set(hashes) == {'command-authority.json', 'wallet-command.json', 'runtime-policy.json',
                            'runtime-receiver.json', 'result-authority.json', 'result-policy.json',
                            'frank-local-review.json'}, 'Incomplete pilot configuration closure')
    for name in hashes:
        digest = hashes.get(name)
        require(type(digest) is str and re.fullmatch('[a-f0-9]{64}', digest)
                and hashlib.sha256(bounded_private(root/'authority/config'/name)).hexdigest() == digest,
                'Pilot authority configuration changed')
    return receipt


def pilot_cli_cleanup(root):
    path = root/'data/frank-local-review-cleanup.json'
    # Presence, including malformed or substituted state, blocks new native
    # launches. Saved identifiers never authorize a signal or deletion.
    return path.exists() or path.is_symlink()


def pilot_operation(root):
    path = root/PILOT_OPERATION
    if not path.exists() and not path.is_symlink():
        return None
    value = closed_json(bounded_private(path, 4096))
    require(type(value) is dict and set(value) == {'schema', 'operation_id', 'action', 'state'}
            and value['schema'] == 'hub.local-review.operation.v1'
            and type(value['operation_id']) is str and re.fullmatch('[a-f0-9]{32}', value['operation_id'])
            and value['action'] in PILOT_ACTIONS
            and value['state'] in {'running', 'cleanup_unresolved'}, 'Invalid pilot operation state')
    return value


def finish_pilot_operation(root, operation, *, unresolved=False):
    # A retained operation is a reason to stop. It is never authority to signal a
    # PID saved by an earlier process, or to erase another operation's state.
    require(pilot_operation(root) == operation, 'Pilot operation state changed')
    path = root/PILOT_OPERATION
    if unresolved:
        replacement = {**operation, 'state': 'cleanup_unresolved'}
        temporary = root/'data'/('pilot-operation-'+operation['operation_id']+'.next')
        save(temporary, replacement)
        os.replace(temporary, path)
    else:
        path.unlink()
    directory = os.open(root/'data', os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def run_pilot(argv, root, action, *, timeout=90):
    require(pilot_operation(root) is None and not pilot_cli_cleanup(root),
            'Pilot process cleanup is unresolved; inspect retained operation state')
    operation = {'schema': 'hub.local-review.operation.v1', 'operation_id': uuid.uuid4().hex,
                 'action': action, 'state': 'running'}
    save(root/PILOT_OPERATION, operation)
    with (root/PILOT_OPERATION).open('rb') as state:
        os.fsync(state.fileno())
    directory = os.open(root/'data', os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    # This one-shot CLI owns its detached native helpers. SIGINT gives its async
    # finally blocks time to drain them before the outer Node deadline.
    with tempfile.TemporaryFile(dir=root/'logs') as out, tempfile.TemporaryFile(dir=root/'logs') as err:
        child = None
        reason = None
        forced = False
        try:
            child = subprocess.Popen([str(x) for x in argv], cwd=root, env=environment(root),
                                     stdin=subprocess.DEVNULL, stdout=out, stderr=err)
            deadline = time.monotonic() + timeout
            while child.poll() is None:
                if time.monotonic() >= deadline:
                    reason = 'Pilot command timed out'
                if os.fstat(out.fileno()).st_size + os.fstat(err.fileno()).st_size > 2*1024*1024:
                    reason = 'Pilot command output exceeded its bound'
                if reason:
                    child.send_signal(signal.SIGINT)
                    try:
                        child.wait(timeout=15)
                    except subprocess.TimeoutExpired:
                        forced = True
                        # Persist the uncertainty before forced termination.
                        finish_pilot_operation(root, operation, unresolved=True)
                        child.kill()
                        child.wait(timeout=5)
                    break
                time.sleep(.02)
            if os.fstat(out.fileno()).st_size + os.fstat(err.fileno()).st_size > 2*1024*1024:
                reason = 'Pilot command output exceeded its bound'
            out.seek(0); err.seek(0)
            stdout, stderr = out.read(2*1024*1024), err.read(2*1024*1024)
            if child.returncode not in (0, 2, 3) or pilot_cli_cleanup(root):
                if not forced:
                    finish_pilot_operation(root, operation, unresolved=True)
                forced = True
                reason = reason or 'Pilot cleanup ownership is unresolved'
            if reason or child.returncode:
                name = 'pilot-'+operation['operation_id']
                for suffix, data in [('stdout', stdout), ('stderr', stderr)]:
                    with (root/'logs'/(name+'.'+suffix+'.log')).open('xb') as stream:
                        os.fchmod(stream.fileno(), 0o600); stream.write(data)
                raise InstallError((reason or 'Pilot command denied or outcome unknown')+'; private logs retained')
            return closed_json(stdout)
        finally:
            # A failed launch has no child helpers. An exceptional wait or forced
            # termination retains the marker rather than reopening the pilot.
            if not forced and (child is None or child.returncode in (0, 2, 3)):
                primary = sys.exc_info()[0] is not None
                try:
                    finish_pilot_operation(root, operation)
                except (InstallError, OSError):
                    # The retained/replaced marker continues to deny new work.
                    if not primary:
                        raise


def pilot_report(root):
    result = {'mode': 'local_review', 'run_id': PILOT_RUN, 'setup': 'not_selected',
              'cleanup_unresolved': pilot_operation(root) is not None or pilot_cli_cleanup(root),
              'workflow': None, 'external_effects': False}
    selected = root/PILOT_SELECTION
    if not selected.exists() and not selected.is_symlink():
        return result
    selection, _ = pilot_inputs(root)
    result['workflow_selected'] = selection['workflow_sha256'] is not None
    authority = root/'authority'
    if not authority.exists() and not authority.is_symlink():
        result['setup'] = 'absent'
        return result
    if not (authority/'COMPLETE.json').exists():
        result['setup'] = 'partial'
        return result
    pilot_complete(root, selection)
    result['setup'] = 'configured'
    # This is only local immutable configuration validation, not a network
    # request or a readiness/authorization assertion.
    result['authorization'] = 'checked_per_request'
    observation = root/'data/pilot-observation.json'
    if observation.exists() or observation.is_symlink():
        result['workflow'] = closed_json(bounded_private(observation, 65536))
    return result


def pilot_admission(root, selection):
    # This existing receiver operator changes only the isolated new-run gate.
    # It supplies no service permission, key or provider authority.
    plan_raw = bounded_private(root/'config/pilot-setup-plan.json', 16384)
    require(hashlib.sha256(plan_raw).hexdigest() == selection['setup_plan_sha256'],
            'Owner setup plan changed')
    plan = closed_json(plan_raw)
    policy = {'schema': 'runtime.new-run-admission.v1', 'enabled': True,
              'composition_digest': plan['composition_sha256']}
    path = root/'config/runtime-admission.json'
    if path.exists() or path.is_symlink():
        require(closed_json(bounded_private(path, 4096)) == policy,
                'Runtime admission differs from the selected composition')
        return
    fd, temporary = tempfile.mkstemp(prefix='.pilot-admission-', dir=root/'config')
    request = Path(temporary)
    try:
        with os.fdopen(fd, 'w') as stream:
            os.fchmod(stream.fileno(), 0o600)
            json.dump({'schema': 'runtime.new-run-admission-apply.v1', 'policy': policy,
                       'expected_digest': None}, stream, sort_keys=True)
            stream.flush(); os.fsync(stream.fileno())
        run([root/'venv/bin/python', '-I', '-B', '-m', 'process_runtime.admission',
             'apply', '--policy', path, '--request-file', request], root)
        require(closed_json(bounded_private(path, 4096)) == policy,
                'Runtime admission publication differs from its selected policy')
    finally:
        request.unlink(missing_ok=True)


def pilot_cli(root, selection, receipt, action):
    require(action in {'initialize', 'next', 'inspect', 'resume', 'renew', 'export'},
            'Unsupported fixed local-review action')
    master = root/'authority/config/frank-local-review.json'
    return [root/'venv/bin/python', '-I', '-B', '-m', 'frank_executor.local_review_cli', action,
            '--config', master, '--config-sha256', receipt['configuration_hashes']['frank-local-review.json'],
            '--workflow', root/'config/pilot-workflow.json', '--workflow-sha256', selection['workflow_sha256']]


def retain_pilot_inspection(root, value):
    require(type(value) is dict and set(value) == {'schema', 'run_id', 'run_state', 'recoverable',
            'export_available', 'steps', 'pending_commands', 'unresolved_effects'}
            and value['schema'] == 'frank.local-review.inspection.v1' and value['run_id'] == PILOT_RUN
            and type(value['run_state']) is str and 0 < len(value['run_state']) <= 64
            and type(value['recoverable']) is bool and type(value['export_available']) is bool
            and all(type(value[key]) is list for key in ('steps', 'pending_commands', 'unresolved_effects')),
            'Local-review inspection returned an invalid summary')
    observation = {**value, 'schema': 'hub.local-review.observation.v1',
                   'observed_at': int(time.time()*1000)}
    path = root/'data/pilot-observation.json'
    temporary = root/'data'/('pilot-observation-'+uuid.uuid4().hex+'.next')
    save(temporary, observation)
    with temporary.open('rb') as source:
        os.fsync(source.fileno())
    require(temporary.stat().st_size <= 65536, 'Pilot inspection exceeds its retained bound')
    os.replace(temporary, path)
    directory = os.open(root/'data', os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    return observation


def pilot_action(root, action, expected):
    installed(root)
    require(expected is not None, 'Supply the reviewed pilot selection pin')
    require(action in PILOT_ACTIONS, 'Unsupported pilot action')
    selection, digest = pilot_inputs(root, expected, workflow=action != 'pilot-setup')
    require(pilot_operation(root) is None and not pilot_cli_cleanup(root), 'Pilot cleanup is unresolved')
    if action == 'pilot-setup':
        require(not (root/'authority').exists() and not (root/'authority').is_symlink(),
                'Authority root already exists; partial state is retained, never reset')
        return run_pilot([root/'native/castalia-wallet-local-review-setup', 'create', '--plan',
                          root/'config/pilot-setup-plan.json', '--plan-sha256', selection['setup_plan_sha256']],
                         root, action, timeout=90)
    receipt = pilot_complete(root, selection)
    if action == 'pilot-initialize':
        pilot_admission(root, selection)
    command = action.removeprefix('pilot-')
    result = run_pilot(pilot_cli(root, selection, receipt, command), root, action, timeout=90)
    if command == 'inspect':
        return retain_pilot_inspection(root, result)
    # Preserve a successful mutation if the separate observation is unavailable.
    # A retained cleanup marker still blocks every subsequent native launch.
    try:
        # Inspection authenticates the run plus every committed output/receipt.
        # Reuse the manual inspection budget as the observed run grows.
        observed = run_pilot(pilot_cli(root, selection, receipt, 'inspect'),
                             root, 'pilot-inspect', timeout=90)
        retain_pilot_inspection(root, observed)
        inspection = 'retained'
    except (InstallError, OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
        inspection = 'unavailable'
    return {'action': action, 'action_completed': True, 'inspection': inspection}


# Generic authoring has no SOP, run, executor or provider activation.
WORKSPACE_ACTIONS = {'workspace-status', 'workspace-prepare', 'workspace-setup', 'workspace-start',
                     'workspace-stop', 'workspace-command', 'workspace-renew-prepare', 'workspace-renew', 'workspace-renew-resume',
                     'workspace-runtime-observation-prepare', 'workspace-runtime-observation-apply',
                     'workspace-runtime-observation-resume',
                     'workspace-provider-authority-prepare', 'workspace-provider-authority',
                     'workspace-provider-authority-resume', 'workspace-provider-service-prepare',
                     'workspace-provider-service-setup', 'workspace-provider-admit-once',
                     'workspace-provider-pull-once',
                     'workspace-provider-pull-references-once',
                     'workspace-provider-resume-admission-once', 'workspace-provider-advance-once',
                     'workspace-provider-resume-once', 'workspace-provider-activation-once',
                     'workspace-provider-admission-open-prepare',
                     'workspace-provider-admission-close-prepare', 'workspace-provider-admission-apply',
                     'workspace-provider-deliver-handoff-once',
                     'workspace-provider-frank-operation',
                     'workspace-provider-review-operation',
                     'workspace-provider-projection-start',
                     'workspace-provider-projection-stop'}
WORKSPACE_CONFIGS = {'command-authority.json', 'wallet-command.json',
                     'runtime-policy.json', 'runtime-receiver.json'}
PROVIDER_FRANK_ACTOR = 'frank-hermes-pilot'
PROVIDER_REVIEW_ACTOR = 'zenith-brand-reviewer'
PROVIDER_FRANK_STEPS = {'qualify-intake', 'research-market', 'research-visual',
                        'develop-strategy', 'develop-system', 'roundtable-review',
                        'package-deliverables'}


def workspace_profile(root):
    require(config(root)['mode'] == 'workspace', 'This action requires the isolated workspace')
    return load(root/'profile.json')


def workspace_prepare_plan(root, expected=None):
    profile = workspace_profile(root)
    require(not (root/'authority').exists() and not (root/'authority').is_symlink(),
            'Existing native custody is retained; preparation is create-only')
    plan = root/'config/workspace-setup-plan.json'
    previous = bounded_private(plan, 16384) if plan.exists() else None
    require(not plan.is_symlink(), 'Workspace proposal cannot be a symlink')
    current = hashlib.sha256(previous).hexdigest() if previous is not None else None
    require(current == expected, 'Workspace proposal changed after review')
    if previous is not None:
        history = root/'config'/('workspace-setup-plan-history-'+current+'.json')
        if history.exists():
            require(bounded_private(history, 16384) == previous, 'Workspace proposal history changed')
        else:
            with history.open('xb') as stream:
                os.fchmod(stream.fileno(), 0o600);stream.write(previous);stream.flush();os.fsync(stream.fileno())
    rows = {r['role']: r for r in native_rows(profile)}
    at = int(time.time())
    value = {'schema': 'castalia.wallet-workspace-setup.v1', 'workspace_root': str(root),
             'not_before': str(at-5), 'not_after': str(at+3590),
             'identity_not_after': str(at-5+365*86400),
             'wallet_command_sha256': rows['wallet-command']['sha256'],
             'verifier_sha256': rows['context-verifier']['sha256']}
    temporary = root/'config'/('workspace-proposal-'+uuid.uuid4().hex+'.next')
    save(temporary, value)
    with temporary.open('rb') as stream:
        os.fsync(stream.fileno())
    proposed_sha256 = hashlib.sha256(bounded_private(temporary, 16384)).hexdigest()
    os.replace(temporary, plan)
    directory = os.open(plan.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    return {'schema': 'hub.workspace-proposal.v1', 'plan_sha256': proposed_sha256,
            'not_before': value['not_before'], 'not_after': value['not_after'],
            'identity_not_after': value['identity_not_after'], 'authority_created': False, 'process_created': False}


WORKSPACE_SELECTION = 'config/workspace-native-selection.json'
WORKSPACE_RENEW_PLAN = 'config/workspace-renewal-plan.json'
WORKSPACE_RENEW_HOLD = 'logs/workspace-renewal.json'
WORKSPACE_RENEWAL_FIELDS = {'schema','workspace_root','previous_complete','not_before','not_after','wallet_command_sha256','verifier_sha256'}
WORKSPACE_OBSERVATION_REVIEW = 'castalia.wallet-workspace-runtime-owner-observation.v1'
WORKSPACE_OBSERVATION_COMMAND = 'castalia.wallet-service-command.runtime-owner-observation.v1'
WORKSPACE_OBSERVATION_DESCRIPTORS = {
    'runtime.store.describe.v1': ('process-runtime.v1:store.describe', 'c9d58184aeb39d8e4114961b56e8d7022560add463a4ce332be56f312ba64559'),
    'runtime.version.graph.v1': ('process-runtime.v1:version.graph', 'adb729fdd5dec49394cba9d7b5c4039e6448fe632f6a746411b72d45f1188604'),
    'runtime.run.observation.v1': ('process-runtime.v1:run.observation', 'a6cd76972a80cf45522e83e1db077d70b7cae386f2f127dc78f43030d866b70b'),
}
WORKSPACE_UPGRADE_HOLD = 'logs/workspace-software-upgrade.json'
WORKSPACE_PROVIDER_SERVICE_PLAN = 'config/provider-service-plan.json'
WORKSPACE_PROVIDER_SERVICE_SELECTION = 'config/provider-service-selection.json'
WORKSPACE_PROVIDER_ADMISSION_PLAN = 'config/provider-admission-plan.json'
WORKSPACE_AUTHORING_SCOPE = 'five authoring/catalog operations in one isolated Runtime store; events are store scoped'
WORKSPACE_PROVIDER_SCOPE = 'finite Frank Hermes pilot for one exact handoff, derived Run and Actor; authoring/catalog retained'
PROVIDER_PROCESS_ID = 'zenith.anima.brand-package'
PROVIDER_PROCESS_VERSION = 'zenith.anima.brand-package-v1'
PROVIDER_PROCESS_COMPILATION = '1b4848c714775871a7b1cee4b04d73e43994e30838ec5a312ea10993d0b07ee2'


def workspace_sync(directory):
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def workspace_store(path, raw, *, replace=False):
    require(type(raw) is bytes and len(raw) <= 65536, 'Workspace metadata exceeds its bound')
    if path.exists() or path.is_symlink():
        previous = bounded_private(path)
        if not replace:
            require(previous == raw, 'Retained workspace metadata changed')
            return
    temporary = path.parent/('.workspace-'+uuid.uuid4().hex+'.next')
    with temporary.open('xb') as stream:
        os.fchmod(stream.fileno(), 0o600);stream.write(raw);stream.flush();os.fsync(stream.fileno())
    if not replace:
        require(not path.exists() and not path.is_symlink(), 'Workspace metadata appeared during publication')
    os.replace(temporary, path)
    workspace_sync(path.parent)


def workspace_bytes(value):
    return (json.dumps(value, sort_keys=True, separators=(',', ':'), allow_nan=False)+'\n').encode()


def workspace_selected(root):
    selection = root/WORKSPACE_SELECTION
    if not selection.exists() and not selection.is_symlink():
        return root/'authority/COMPLETE.json', None
    value = closed_json(bounded_private(selection, 4096))
    require(type(value) is dict and set(value) == {'schema','native_generation','complete_sha256'}
            and value['schema'] == 'hub.workspace-native-selection.v1'
            and type(value['native_generation']) is int and 1 < value['native_generation'] <= 9007199254740991
            and type(value['complete_sha256']) is str and re.fullmatch('[a-f0-9]{64}', value['complete_sha256']),
            'Invalid selected workspace native receipt')
    return root/'authority/renewals'/str(value['native_generation'])/'COMPLETE.json', value['complete_sha256']


def workspace_receipt(root, path, expected=None):
    raw = bounded_private(path)
    require(expected is None or hashlib.sha256(raw).hexdigest() == expected, 'Selected workspace receipt changed')
    receipt = closed_json(raw)
    require(type(receipt) is dict and receipt.get('root') == str(root)
            and receipt.get('activation') is False and type(receipt.get('configuration_hashes')) is dict
            and set(receipt['configuration_hashes']) == WORKSPACE_CONFIGS,
            'Workspace native receipt differs from selected owner composition')
    observation_plan = None
    if path == root/'authority/COMPLETE.json':
        require(receipt.get('schema') == 'castalia.wallet-workspace-setup-complete.v1'
                and receipt.get('plan_sha256') == hashlib.sha256(bounded_private(root/'config/workspace-setup-plan.json',16384)).hexdigest(),
                'Workspace native setup receipt differs from selected owner plan')
    else:
        generation = receipt.get('native_generation')
        require(type(generation) is int and 1 < generation <= 9007199254740991
                and path == root/'authority/renewals'/str(generation)/'COMPLETE.json'
                and receipt.get('schema') == 'castalia.wallet-workspace-renewal-complete.v1'
                and type(receipt.get('plan_sha256')) is str and re.fullmatch('[a-f0-9]{64}', receipt['plan_sha256']),
                'Invalid workspace renewal receipt')
        plan_raw = bounded_private(root/'config'/('workspace-renewal-plan-history-'+receipt['plan_sha256']+'.json'),16384)
        require(hashlib.sha256(plan_raw).hexdigest() == receipt['plan_sha256'], 'Renewal plan history changed')
        plan = closed_json(plan_raw)
        require(type(plan) is dict and receipt.get('previous_complete') == plan.get('previous_complete'), 'Renewal predecessor changed')
        if plan.get('schema') == WORKSPACE_OBSERVATION_REVIEW:
            observation_plan = plan
    files = workspace_receipt_files(path,receipt)
    if observation_plan is not None:
        workspace_observation_receipt_selection(root,path,receipt,observation_plan,files)
    else:
        require('runtime_observation' not in receipt, 'Runtime observation scope lacks its reviewed plan')
    return receipt


def workspace_receipt_files(path, receipt):
    files = {}
    for name, digest in receipt['configuration_hashes'].items():
        require(type(digest) is str and re.fullmatch('[a-f0-9]{64}',digest), 'Workspace native configuration changed')
        raw = bounded_private(path.parent/'config'/name)
        require(hashlib.sha256(raw).hexdigest() == digest, 'Workspace native configuration changed')
        files[name] = raw
    return files


def workspace_config_directory(root, receipt):
    return root/'authority/renewals'/str(receipt['native_generation'])/'config' if receipt.get('schema') == 'castalia.wallet-workspace-renewal-complete.v1' else root/'authority/config'


def workspace_holds(root, *, own_renewal=False, own_upgrade=False, resume_generation=None):
    paths = [root/'logs/workspace-operation.json',root/'data/frank-workspace-cleanup.json']
    if not own_upgrade:
        paths.append(root/WORKSPACE_UPGRADE_HOLD)
    if not own_renewal:
        paths.append(root/WORKSPACE_RENEW_HOLD)
    paths.extend(root/'authority/native'/name for name in ['wallet-transition.json','wallet-transition','.wallet-transition.tmp'])
    if resume_generation is not None:
        paths = [p for p in paths if p.parent != root/'authority/native']
    if any(p.exists() or p.is_symlink() for p in paths):
        return True
    renewals = root/'authority/renewals'
    if renewals.is_symlink():
        return True
    if renewals.exists():
        for index,p in enumerate(renewals.iterdir()):
            if index >= 64:
                return True
            if p.is_symlink() or not p.is_dir() or not re.fullmatch('[1-9][0-9]{0,15}',p.name):
                return True
            if int(p.name) != resume_generation and not (p/'COMPLETE.json').is_file():
                return True
    return False


def workspace_stopped(root):
    require(not any(launch_status(root,name) for name in COMPONENTS), 'Stop workspace before permission renewal or software upgrade')
    check_ports(config(root))


def workspace_observation_target(target):
    require(type(target) is dict and set(target) == {'expected_store','pin','run_id'},
            'Invalid Runtime observation target')
    store,pin = target['expected_store'],target['pin']
    require(type(store) is dict and set(store) == {'store_id','dataset_epoch'}
            and all(type(value) is str and re.fullmatch('[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}',value)
                    for value in store.values()), 'Invalid Runtime observation Store or epoch')
    require(type(pin) is dict and set(pin) == {'process_id','process_version','compilation_hash'}
            and type(pin['compilation_hash']) is str and re.fullmatch('[a-f0-9]{64}',pin['compilation_hash'])
            and all(type(value) is str and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._:-]{0,127}',value)
                    for value in (pin['process_id'],pin['process_version'],target['run_id'])),
            'Invalid Runtime observation process pin or Run')


def workspace_observation_successor(previous, observation):
    require(type(observation) is dict and set(observation) == {'action','target'}
            and observation['action'] in ('enable','rollback'), 'Invalid Runtime observation review')
    target = observation['target']
    workspace_observation_target(target)
    old = previous.get('runtime_observation')
    if 'runtime_observation' in previous:
        workspace_observation_target(old)
    if observation['action'] == 'rollback':
        require(old == target, 'Runtime observation rollback must select the current target')
        return None
    require(old is None or old == target, 'Runtime observation target must be rolled back before replacement')
    return target


def workspace_observation_receipt(previous, successor, observation):
    target = workspace_observation_successor(previous,observation)
    require(all((key in previous) == (key in successor) and previous.get(key) == successor.get(key)
                for key in ('scope','actor_id','run_id','handoff_id')),
            'Runtime observation successor changed legacy authority scope')
    require(('runtime_observation' not in successor if target is None else successor.get('runtime_observation') == target),
            'Runtime observation successor differs from the reviewed target')


def workspace_observation_receipt_shape(receipt, generation):
    flags = {'activation','service_started','runtime_store_initialized','process_created','run_created'}
    fields = {'schema','plan_sha256','root','holder','native_generation','native_sha256','command_issuer',
              'configuration_hashes','not_before','not_after','identity_not_after','journal_capacity','scope'}|flags
    schema = 'castalia.wallet-workspace-setup-complete.v1'
    if generation > 1:
        schema = 'castalia.wallet-workspace-renewal-complete.v1'
        fields.add('previous_complete')
        if receipt.get('scope') == WORKSPACE_PROVIDER_SCOPE:
            fields.update(('actor_id','run_id','handoff_id'))
        if 'runtime_observation' in receipt:
            fields.add('runtime_observation')
    require(set(receipt) == fields and receipt['schema'] == schema and all(receipt[key] is False for key in flags)
            and receipt['scope'] in (WORKSPACE_AUTHORING_SCOPE,WORKSPACE_PROVIDER_SCOPE) and receipt['native_generation'] == generation
            and receipt['journal_capacity'] == 'local_review_pilot_512'
            and type(receipt['holder']) is dict and type(receipt['command_issuer']) is dict
            and set(receipt['command_issuer']) == {'node_id','key_id','public_key_hex'},
            'Closed inactive Runtime observation owner receipt required')


def workspace_observation_config(root, path, receipt, files, verifier_sha256):
    directory = path.parent/'config'
    wallet = closed_json(files['wallet-command.json'])
    authority = closed_json(files['command-authority.json'])
    receiver = closed_json(files['runtime-receiver.json'])
    policy = closed_json(files['runtime-policy.json'])
    target = receipt.get('runtime_observation')
    holder,issuer = receipt['holder'],receipt['command_issuer']
    wallet_fields = {'schema','native_configuration','native_configuration_sha256','wallet_root','application','store_binding','expected_state'}
    wallet_schema = 'castalia.wallet-service-command.v1'
    if target is not None:
        workspace_observation_target(target)
        wallet_fields.add('runtime_observation')
        wallet_schema = WORKSPACE_OBSERVATION_COMMAND
    require(type(wallet) is dict and set(wallet) == wallet_fields and wallet.get('runtime_observation') == target
            and wallet['schema'] == wallet_schema and wallet['application'] == 'runtime'
            and wallet['native_configuration'] == str(directory/'command-authority.json')
            and wallet['native_configuration_sha256'] == receipt['configuration_hashes']['command-authority.json']
            and wallet['wallet_root'] == str(root/'authority/wallet')
            and wallet['store_binding'] == {'store_id':holder['store_id'],'subject_id':holder['subject_id'],
                'application':'runtime','purpose':holder['purpose'],'minimum_revision':holder['state_revision']},
            'Runtime observation Wallet configuration differs from the selected receipt')
    state = wallet['expected_state']
    state_pin = hashlib.sha256(json.dumps(holder,sort_keys=True,separators=(',', ':'),ensure_ascii=False,allow_nan=False).encode()).hexdigest()
    require(type(state) is dict and set(state) == {'state_revision','state_sha256'}
            and state['state_revision'] == holder['state_revision'] and state['state_sha256'] == state_pin,
            'Runtime observation Wallet state pin differs')
    authority_fields = {'schema':'secs.service-authority-configuration.v1','wallet_root':str(root/'authority/wallet'),
        'native_root':str(root/'authority/native'),'issuer_root':str(root/'authority/command-issuer'),
        'journal_root':str(root/'authority/command-journal'),'native_generation':receipt['native_generation'],
        'native_sha256':receipt['native_sha256'],'issuer_key_id':issuer['key_id'],'issuer_node_id':issuer['node_id'],
        'issuer_public_key_hex':issuer['public_key_hex'],'maximum_ttl':30,'journal_capacity':receipt['journal_capacity']}
    require(type(authority) is dict and set(authority) == set(authority_fields)|{'wallet_observation_pin'}
            and all(authority[key] == value for key,value in authority_fields.items()),
            'Runtime observation Native configuration differs from the selected receipt')
    startup = authority['wallet_observation_pin']
    require(type(startup) is dict and set(startup) == {'schema','store_id','minimum_state_revision',
                'minimum_key_generation','expected_wallet_reference_sha256'}
            and startup['schema'] == 'secs.wallet-current-startup-pin.v2' and startup['store_id'] == holder['store_id']
            and startup['minimum_state_revision'] == holder['state_revision']
            and startup['minimum_key_generation'] == holder['key_generation']
            and type(startup['expected_wallet_reference_sha256']) is str
            and re.fullmatch('[a-f0-9]{64}',startup['expected_wallet_reference_sha256']),
            'Runtime observation Native Wallet reference differs from the selected holder')
    require(receiver == {'schema':'runtime.receiver-configuration.v1','audience':'runtime://receiver-local',
                'native_verifier':{'executable':str(root/'native/process-runtime-secs-check'),'sha256':verifier_sha256},
                'policy_file':str(directory/'runtime-policy.json')},
            'Runtime observation receiver differs from the reviewed verifier or policy')
    start,end = receipt['not_before'],receipt['not_after']
    require(type(policy) is dict and set(policy) == {'schema','audience','keys','descriptors','permissions','revoked_subject_keys'}
            and policy['schema'] == 'runtime.receiver-policy.v1' and policy['audience'] == receiver['audience']
            and policy['keys'] == [{'key_id':issuer['key_id'],'public_key_hex':issuer['public_key_hex'],
                'not_before':start,'not_after':end,'production_authority':True,'revoked_at':None,'status':'active'}]
            and policy['revoked_subject_keys'] == [] and type(policy['descriptors']) is list
            and type(policy['permissions']) is list and len(policy['descriptors']) == len(policy['permissions']),
            'Runtime observation policy differs from the selected issuer or validity window')
    descriptors,permissions = {},{}
    for descriptor,permission in zip(policy['descriptors'],policy['permissions']):
        require(type(descriptor) is dict and set(descriptor) == {'operation','handler_id','fingerprint'}
                and type(descriptor['operation']) is str and descriptor['operation'] not in descriptors
                and type(descriptor['fingerprint']) is str and re.fullmatch('[a-f0-9]{64}',descriptor['fingerprint'])
                and type(permission) is dict and set(permission) == {'operation','subject_id','key_id','effect',
                    'resource','resource_match','active','not_before_ms','not_after_ms'}
                and permission['operation'] == descriptor['operation'] and permission['subject_id'] == holder['subject_id']
                and permission['key_id'] == holder['key_id'] and permission['effect'] == 'allow' and permission['active'] is True
                and permission['not_before_ms'] == start*1000 and permission['not_after_ms'] == end*1000,
                'Invalid Runtime observation policy descriptor or permission')
        op = descriptor['operation']
        descriptors[op] = (descriptor['handler_id'],descriptor['fingerprint'])
        permissions[op] = (permission['resource_match'],permission['resource'])
    expected = {} if target is None else dict(zip(WORKSPACE_OBSERVATION_DESCRIPTORS,('store',
        'versions/'+target['pin']['process_version']+'/graph','runs/'+target['run_id']+'/observation')))
    require({name:descriptors[name] for name in WORKSPACE_OBSERVATION_DESCRIPTORS if name in descriptors}
                == {name:WORKSPACE_OBSERVATION_DESCRIPTORS[name] for name in expected}
            and {name:permissions[name] for name in WORKSPACE_OBSERVATION_DESCRIPTORS if name in permissions}
                == {name:('exact',resource) for name,resource in expected.items()},
            'Runtime observation policy differs from the exact reviewed operations')
    scope = [(op,descriptors[op],permissions[op]) for op in descriptors if op not in WORKSPACE_OBSERVATION_DESCRIPTORS]
    return scope,state['state_sha256']


def workspace_observation_receipt_selection(root, path, receipt, plan, files):
    generation = receipt['native_generation'] - 1
    previous = root/'authority/COMPLETE.json' if generation == 1 else root/'authority/renewals'/str(generation)/'COMPLETE.json'
    binding = plan.get('previous_complete')
    require(set(plan) == WORKSPACE_RENEWAL_FIELDS|{'observation'}
            and type(binding) is dict and set(binding) == {'path','sha256'} and binding['path'] == str(previous)
            and type(binding['sha256']) is str and re.fullmatch('[a-f0-9]{64}',binding['sha256'])
            and all(type(plan[key]) is str and re.fullmatch('[a-f0-9]{64}',plan[key])
                    for key in ('wallet_command_sha256','verifier_sha256'))
            and plan['not_before'] == str(receipt.get('not_before')) and plan['not_after'] == str(receipt.get('not_after'))
            and plan.get('workspace_root') == str(root), 'Invalid Runtime observation predecessor binding')
    raw = bounded_private(previous)
    old = closed_json(raw)
    require(hashlib.sha256(raw).hexdigest() == binding['sha256'] and type(old) is dict
            and old.get('root') == str(root) and old.get('native_generation') == generation
            and old.get('activation') is False and type(old.get('configuration_hashes')) is dict
            and set(old['configuration_hashes']) == WORKSPACE_CONFIGS,
            'Runtime observation predecessor receipt changed')
    workspace_observation_receipt_shape(old,generation)
    workspace_observation_receipt_shape(receipt,generation+1)
    workspace_renewal_identity(old,receipt,plan)
    old_scope,old_state = workspace_observation_config(root,previous,old,workspace_receipt_files(previous,old),plan['verifier_sha256'])
    scope,_ = workspace_observation_config(root,path,receipt,files,plan['verifier_sha256'])
    require(scope == old_scope and receipt['holder'].get('previous_state_sha256') == old_state,
            'Runtime observation successor changed legacy rules or the Wallet predecessor')


def workspace_observation_preflight(root, plan, rows, retained=None):
    predecessor = plan['previous_complete']
    if retained is None:
        previous,pin = workspace_selected(root)
        require(predecessor['path'] == str(previous) and (pin is None or pin == predecessor['sha256']),
                'Runtime observation review selects another predecessor')
    else:
        require(predecessor == retained, 'Retained Runtime observation predecessor changed')
        previous = Path(retained['path'])
    receipt = workspace_receipt(root,previous,predecessor['sha256'])
    workspace_observation_successor(receipt,plan['observation'])
    old_start,old_end,identity_end = (receipt.get(key) for key in ('not_before','not_after','identity_not_after'))
    require(all(type(value) is int for value in (old_start,old_end,identity_end))
            and old_start <= int(plan['not_before']) and old_end < int(plan['not_after']) <= identity_end,
            'Runtime observation window does not extend the current receipt within the same identity')
    for role,pin_field in (('wallet-command','wallet_command_sha256'),('context-verifier','verifier_sha256')):
        row = rows[role]
        require(row['sha256'] == plan[pin_field], 'Runtime observation executable pins changed')
        check_native_payload(private(root/'native'/row['filename']),row)
    directory = workspace_config_directory(root,receipt)
    receiver = closed_json(bounded_private(directory/'runtime-receiver.json'))
    require(type(receiver) is dict and receiver.get('native_verifier') == {
        'executable':str(root/'native'/rows['context-verifier']['filename']),
        'sha256':plan['verifier_sha256'],
    }, 'Runtime observation predecessor verifier differs from the installed pin')
    workspace_observation_receipt_shape(receipt,receipt['native_generation'])
    workspace_observation_config(root,previous,receipt,workspace_receipt_files(previous,receipt),plan['verifier_sha256'])


def workspace_renewal_plan(root, selection, *, observation_review=False, retained=None):
    """Read exact renewal bytes. Observation review is separate from existing apply callers."""
    raw = bounded_private(root/WORKSPACE_RENEW_PLAN,16384)
    require(type(selection) is str and re.fullmatch('[a-f0-9]{64}',selection)
            and hashlib.sha256(raw).hexdigest() == selection, 'Workspace renewal plan changed after review')
    value = closed_json(raw)
    ordinary = WORKSPACE_RENEWAL_FIELDS
    live = ordinary | {'actor_id','run_id','handoff_id'}
    schemas = {'castalia.wallet-workspace-renewal.v1':ordinary, 'castalia.wallet-workspace-live-provider-authority.v1':live}
    if observation_review:
        schemas = {WORKSPACE_OBSERVATION_REVIEW:ordinary | {'observation'}}
    require(type(value) is dict and type(value.get('schema')) is str and value['schema'] in schemas
            and set(value) == schemas[value['schema']] and value['workspace_root'] == str(root),
            'Invalid workspace renewal proposal')
    if value['schema'] == 'castalia.wallet-workspace-live-provider-authority.v1':
        require(type(value['actor_id']) is str and re.fullmatch('[a-zA-Z0-9._:-]{1,128}',value['actor_id'])
                and type(value['handoff_id']) is str and re.fullmatch('[a-f0-9]{64}',value['handoff_id'])
                and value['run_id'] == 'handoff-'+value['handoff_id'][:48],
                'Invalid provider Actor, handoff or derived Run identity')
    previous = value['previous_complete']
    require(type(previous) is dict and set(previous) == {'path','sha256'}
            and type(previous['path']) is str and type(previous['sha256']) is str
            and re.fullmatch('[a-f0-9]{64}',previous['sha256']), 'Invalid renewal predecessor')
    for key in ['not_before','not_after']:
        require(type(value[key]) is str and re.fullmatch('[1-9][0-9]{0,15}',value[key])
                and int(value[key]) <= 9007199254740991, 'Invalid renewal time')
    start,end = int(value['not_before']),int(value['not_after'])
    require(start < end and end-start <= 3600, 'Renewal permission window exceeds one hour')
    rows = {row['role']:row for row in native_rows(workspace_profile(root))}
    require(value['wallet_command_sha256'] == rows['wallet-command']['sha256']
            and value['verifier_sha256'] == rows['context-verifier']['sha256'], 'Renewal executable pins changed')
    if value['schema'] == WORKSPACE_OBSERVATION_REVIEW:
        workspace_observation_preflight(root,value,rows,retained)
    return raw,value


def workspace_prepare_renewal(root, expected=None, *, actor_id=None, run_id=None, handoff_id=None, observation=None):
    require(not workspace_holds(root), 'Workspace renewal or cleanup must be reconciled')
    workspace_stopped(root)
    require(not workspace_admission(root)[0]['enabled'],
            'Close Runtime run admission before changing authority')
    receipt = workspace_ready(root)
    observed = observation is not None
    if observed:
        workspace_observation_successor(receipt,observation)
    else:
        require('runtime_observation' not in receipt, 'Review the active Runtime observation scope explicitly')
    previous,pin = workspace_selected(root)
    previous_raw = bounded_private(previous)
    require(pin is None or hashlib.sha256(previous_raw).hexdigest() == pin, 'Selected workspace receipt changed')
    plan = root/WORKSPACE_RENEW_PLAN
    old = bounded_private(plan,16384) if plan.exists() or plan.is_symlink() else None
    require((hashlib.sha256(old).hexdigest() if old is not None else None) == expected, 'Workspace renewal proposal changed after review')
    at = int(time.time());start=at-5;end=at+3590
    identity_end = receipt.get('identity_not_after',receipt.get('holder',{}).get('not_after'))
    require(type(identity_end) is int and end <= identity_end, 'Machine identity cannot cover the proposed permission window; identity is retained')
    rows={row['role']:row for row in native_rows(workspace_profile(root))}
    provider = actor_id is not None or run_id is not None or handoff_id is not None
    require(not (provider and observed), 'Runtime observation review retains the existing provider scope')
    require(not provider or (type(actor_id) is str and re.fullmatch('[a-zA-Z0-9._:-]{1,128}',actor_id)
            and type(handoff_id) is str and re.fullmatch('[a-f0-9]{64}',handoff_id)
            and run_id == 'handoff-'+handoff_id[:48]),
            'Provider authority requires an exact Actor, handoff and derived Run')
    value={'schema':'castalia.wallet-workspace-live-provider-authority.v1' if provider else 'castalia.wallet-workspace-renewal.v1','workspace_root':str(root),
           'previous_complete':{'path':str(previous),'sha256':hashlib.sha256(previous_raw).hexdigest()},
           'not_before':str(start),'not_after':str(end),
           'wallet_command_sha256':rows['wallet-command']['sha256'],'verifier_sha256':rows['context-verifier']['sha256']}
    if provider:value.update(actor_id=actor_id,run_id=run_id,handoff_id=handoff_id)
    if observed:
        value.update(schema=WORKSPACE_OBSERVATION_REVIEW,observation=observation)
        workspace_observation_preflight(root,value,rows)
    if old is not None:
        workspace_store(root/'config'/('workspace-renewal-proposal-history-'+expected+'.json'),old)
    raw=workspace_bytes(value);workspace_store(plan,raw,replace=old is not None)
    return {'schema':'hub.workspace-renewal-proposal.v1','plan_sha256':hashlib.sha256(raw).hexdigest(),
            'not_before':value['not_before'],'not_after':value['not_after'],'identity_not_after':str(identity_end),
            'same_identity':True,'authority_changed':provider or observed,
            **({'actor_id':actor_id,'run_id':run_id,'handoff_id':handoff_id,'permission_count':23} if provider else {}),
            **({'observation':observation,'operations':list(WORKSPACE_OBSERVATION_DESCRIPTORS),
                'previous_complete':value['previous_complete'],'wallet_command_sha256':value['wallet_command_sha256'],
                'verifier_sha256':value['verifier_sha256']} if observed else {})}


def workspace_renewal_identity(old,new,plan):
    immutable=['schema','store_id','subject_id','purpose','application','key_generation','key_id','public_key_hex','public_key_sha256','created_at','key_created_at','not_before','not_after','state','revoked_at']
    a,b=old.get('holder'),new.get('holder')
    require(type(a) is dict and type(b) is dict and all(k in a and k in b and a[k] == b[k] for k in immutable)
            and a.get('state') == 'active' and type(a.get('state_revision')) is int
            and b.get('state_revision') == a['state_revision']+1
            and new.get('command_issuer') == old.get('command_issuer')
            and new.get('identity_not_after',b.get('not_after')) == old.get('identity_not_after',a.get('not_after'))
            and new.get('journal_capacity') == old.get('journal_capacity'), 'Renewal changed identity, issuer or capacity')
    if plan['schema'] == WORKSPACE_OBSERVATION_REVIEW:
        workspace_observation_receipt(old,new,plan['observation'])
    elif plan['schema'] == 'castalia.wallet-workspace-live-provider-authority.v1':
        require(new.get('scope') == WORKSPACE_PROVIDER_SCOPE
                and new.get('actor_id') == plan['actor_id'] and new.get('run_id') == plan['run_id']
                and new.get('handoff_id') == plan['handoff_id'],
                'Provider renewal changed the exact Actor, handoff, derived Run or fixed scope')
    else:
        require(new.get('scope') == old.get('scope'), 'Renewal changed authority scope')


def workspace_frank(root, action, master, pin, input_path=None, input_pin=None):
    argv=[root/'venv/bin/python','-I','-B','-m','frank_executor.workspace_cli',action,'--config',master,'--config-sha256',pin]
    if input_path is not None:
        argv += ['--input',input_path,'--input-sha256',input_pin]
    return workspace_run(argv,root)


def workspace_observation_operation(root, selection):
    operation = closed_json(bounded_private(root/WORKSPACE_RENEW_HOLD))
    fields = {'schema','plan_sha256','previous_complete','previous_configuration_sha256',
              'previous_admission_sha256','previous_selection_sha256','successor_generation'}
    require(type(operation) is dict and set(operation) == fields
            and operation['schema'] == 'hub.workspace-renewal-operation.v1' and operation['plan_sha256'] == selection
            and type(operation['previous_complete']) is dict
            and type(operation['successor_generation']) is int and 1 < operation['successor_generation'] <= 9007199254740991
            and all(type(operation[key]) is str and re.fullmatch('[a-f0-9]{64}',operation[key])
                    for key in ('previous_configuration_sha256','previous_admission_sha256'))
            and (operation['previous_selection_sha256'] is None or type(operation['previous_selection_sha256']) is str
                 and re.fullmatch('[a-f0-9]{64}',operation['previous_selection_sha256'])),
            'Resume requires the exact retained Runtime observation renewal')
    return operation


def workspace_observation_resume_selection(root, selection, operation):
    path = root/WORKSPACE_SELECTION
    raw = bounded_private(path,4096) if path.exists() or path.is_symlink() else None
    if (hashlib.sha256(raw).hexdigest() if raw is not None else None) == operation['previous_selection_sha256']:
        return
    selected,pin = workspace_selected(root)
    current = workspace_receipt(root,selected,pin)
    require(current.get('native_generation') == operation['successor_generation']
            and current.get('plan_sha256') == selection and current.get('previous_complete') == operation['previous_complete'],
            'Selected Runtime observation generation changed during renewal')


def workspace_observation_completed(root, selection):
    operation_dir = root/'logs'/('workspace-renewal-'+selection)
    result = closed_json(bounded_private(operation_dir/'COMPLETE.json'))
    path,pin = workspace_selected(root)
    receipt = workspace_ready(root)
    observation_plan = bounded_private(root/'config'/('workspace-renewal-plan-history-'+selection+'.json'),16384)
    require(type(result) is dict and set(result) == {'schema','plan_sha256','previous_complete','complete',
                'configuration_sha256','migration_sha256','journal','commands_preserved','identity_preserved','execution_enabled'}
            and result.get('schema') == 'hub.workspace-renewal-complete.v1'
            and result.get('plan_sha256') == selection and result.get('complete') == {'path':str(path),'sha256':pin}
            and receipt['plan_sha256'] == selection and receipt.get('previous_complete') == result.get('previous_complete')
            and hashlib.sha256(observation_plan).hexdigest() == selection
            and closed_json(observation_plan).get('schema') == WORKSPACE_OBSERVATION_REVIEW
            and result.get('configuration_sha256') == sha(root/'config/frank-workspace.json')
            and result.get('execution_enabled') is False and result.get('commands_preserved') is True
            and result.get('identity_preserved') is True, 'Runtime observation renewal is no longer selected')
    return result


def workspace_renewal_readiness(readiness, expected):
    require(type(readiness) is dict and readiness.get('schema') == 'frank.workspace-renewal-readiness.v1'
            and readiness.get('configuration_sha256') == expected and readiness.get('journal') in {'absent','bound'}
            and readiness.get('ready') is True and readiness.get('pending_commands') == 0
            and readiness.get('cleanup_retained') is False, 'Frank renewal readiness is unresolved')


def workspace_renew(root, selection, *, resume=False, observation_review=False):
    workspace_stopped(root)
    retained = None
    if observation_review:
        require(type(selection) is str and re.fullmatch('[a-f0-9]{64}',selection), 'Supply the reviewed Runtime observation plan')
        if resume:
            marker = root/WORKSPACE_RENEW_HOLD
            if not marker.exists() and not marker.is_symlink():
                return workspace_observation_completed(root,selection)
            retained = workspace_observation_operation(root,selection)
    raw,plan=workspace_renewal_plan(root,selection,observation_review=observation_review,
                                    retained=None if retained is None else retained['previous_complete'])
    history=root/'config'/('workspace-renewal-plan-history-'+selection+'.json')
    operation_dir=root/'logs'/('workspace-renewal-'+selection)
    marker=root/WORKSPACE_RENEW_HOLD
    if resume:
        operation=retained if retained is not None else closed_json(bounded_private(marker))
        require(type(operation) is dict and operation.get('schema') == 'hub.workspace-renewal-operation.v1'
                and operation.get('plan_sha256') == selection, 'Resume requires the exact retained renewal')
        require(bounded_private(history,16384) == raw, 'Retained renewal plan changed')
        if observation_review:
            workspace_observation_resume_selection(root,selection,operation)
    else:
        require(not workspace_holds(root), 'Workspace renewal or cleanup must be reconciled')
        old=workspace_ready(root);previous,pin=workspace_selected(root);previous_raw=bounded_private(previous)
        require(plan['previous_complete'] == {'path':str(previous),'sha256':hashlib.sha256(previous_raw).hexdigest()}, 'Renewal selects another predecessor')
        require(type(old.get('native_generation')) is int and 1 <= old['native_generation'] < 9007199254740991, 'Invalid native generation')
        if observation_review:
            require(workspace_admission(root)[0]['enabled'] is False, 'Close Runtime run admission before Runtime observation renewal')
        else:
            require('runtime_observation' not in old, 'Review the active Runtime observation scope explicitly')
        master=bounded_private(root/'config/frank-workspace.json');admission=bounded_private(root/'config/workspace-admission.json')
        selected=bounded_private(root/WORKSPACE_SELECTION,4096) if (root/WORKSPACE_SELECTION).exists() else None
        if not operation_dir.exists():
            operation_dir.mkdir(mode=0o700);workspace_sync(operation_dir.parent)
        private(operation_dir)
        workspace_store(operation_dir/'previous-configuration.json',master)
        workspace_store(operation_dir/'previous-admission.json',admission)
        if selected is not None:workspace_store(operation_dir/'previous-selection.json',selected)
        workspace_store(history,raw)
        operation={'schema':'hub.workspace-renewal-operation.v1','plan_sha256':selection,
                   'previous_complete':plan['previous_complete'],'previous_configuration_sha256':hashlib.sha256(master).hexdigest(),
                   'previous_admission_sha256':hashlib.sha256(admission).hexdigest(),
                   'previous_selection_sha256':hashlib.sha256(selected).hexdigest() if selected is not None else None,
                   'successor_generation':old['native_generation']+1}
        workspace_store(marker,workspace_bytes(operation))
    generation=operation.get('successor_generation')
    require(type(generation) is int and 1 < generation <= 9007199254740991
            and operation.get('previous_complete') == plan['previous_complete'], 'Invalid retained renewal binding')
    require(not workspace_holds(root,own_renewal=True,resume_generation=generation if resume else None), 'Workspace cleanup or another native transition is unresolved')
    old_path=Path(plan['previous_complete']['path'])
    require(old_path == root/'authority/COMPLETE.json' or old_path == root/'authority/renewals'/str(generation-1)/'COMPLETE.json', 'Renewal predecessor path differs')
    old=workspace_receipt(root,old_path,plan['previous_complete']['sha256'])
    old_master=operation_dir/'previous-configuration.json';old_master_raw=bounded_private(old_master)
    require(hashlib.sha256(old_master_raw).hexdigest() == operation['previous_configuration_sha256']
            and closed_json(old_master_raw) == workspace_master(root,old), 'Retained old client composition changed')
    require(hashlib.sha256(bounded_private(operation_dir/'previous-admission.json')).hexdigest() == operation['previous_admission_sha256'], 'Retained admission changed')
    new_path=root/'authority/renewals'/str(generation)/'COMPLETE.json'
    completed=operation_dir/'COMPLETE.json'
    native_started=operation_dir/'native-started.json'
    try:
        # Readiness is a read-only no-pending-intent barrier; it never replays a command.
        try:
            readiness=workspace_frank(root,'check-renewal',old_master,operation['previous_configuration_sha256'])
            expected_readiness=operation['previous_configuration_sha256']
        except InstallError:
            require(resume and new_path.exists() and not (root/'logs/workspace-operation.json').exists()
                    and (operation_dir/'next-configuration.json').exists(), 'Resolve pending Frank commands before permission renewal')
            next_bytes=bounded_private(operation_dir/'next-configuration.json')
            require(bounded_private(root/'config/frank-workspace.json') == next_bytes, 'Retained successor client composition changed')
            expected_readiness=hashlib.sha256(next_bytes).hexdigest()
            readiness=workspace_frank(root,'check-renewal',root/'config/frank-workspace.json',expected_readiness)
        workspace_renewal_readiness(readiness,expected_readiness)
        workspace_store(operation_dir/('readiness-'+expected_readiness+'.json'),workspace_bytes(readiness))
        workspace_store(native_started,workspace_bytes({'plan_sha256':selection}))
        output=workspace_run([root/'native/castalia-wallet-workspace-setup','resume-renewal' if resume else 'renew','--plan',history,'--plan-sha256',selection],root,native_renewal=True)
        require(type(output) is dict and output.get('schema') == 'castalia.wallet-workspace-renewal-output.v1'
                and (not observation_review or set(output) == {'schema','status','complete'})
                and output.get('status') == 'configured_not_activated'
                and type(output.get('complete')) is dict and set(output['complete']) == {'path','sha256'}
                and output['complete']['path'] == str(new_path), 'Native renewal output differs from retained plan')
        new_pin=output['complete']['sha256'];new=workspace_receipt(root,new_path,new_pin)
        require(new.get('native_generation') == generation and new.get('plan_sha256') == selection
                and new.get('previous_complete') == plan['previous_complete']
                and new.get('not_before') == int(plan['not_before']) and new.get('not_after') == int(plan['not_after']), 'Native renewal binding changed')
        workspace_renewal_identity(old,new,plan)
        workspace_receipt(root,old_path,plan['previous_complete']['sha256'])
        workspace_store(operation_dir/'native-result.json',workspace_bytes(output))
        next_master=workspace_bytes(workspace_master(root,new))
        next_admission=workspace_bytes({'schema':'runtime.new-run-admission.v1','enabled':False,'composition_digest':selection})
        next_selection=workspace_bytes({'schema':'hub.workspace-native-selection.v1','native_generation':generation,'complete_sha256':new_pin})
        workspace_store(operation_dir/'next-configuration.json',next_master)
        workspace_store(operation_dir/'next-admission.json',next_admission)
        workspace_store(operation_dir/'next-selection.json',next_selection)
        current_master=bounded_private(root/'config/frank-workspace.json')
        require(current_master in (old_master_raw,next_master), 'Live client configuration changed during renewal')
        migration_sha=None
        if readiness['journal'] == 'absent':
            journal=root/'data/frank-workspace.db'
            require(not any(path.exists() or path.is_symlink() for path in [journal,Path(str(journal)+'-wal'),Path(str(journal)+'-shm'),Path(str(journal)+'-journal')]),
                    'Workspace journal appeared after absent-journal readiness')
            workspace_store(root/'config/frank-workspace.json',next_master,replace=True)
            result={'schema':'hub.workspace-binding-uninitialized.v1','journal':'absent',
                    'previous_configuration_sha256':operation['previous_configuration_sha256'],
                    'configuration_sha256':hashlib.sha256(next_master).hexdigest(),'commands_preserved':True}
        else:
            migration={'schema':'frank.workspace-migration.v1',
                       'previous_configuration':{'path':str(old_master),'sha256':operation['previous_configuration_sha256']},
                       'previous_complete':plan['previous_complete'],'renewed_complete':output['complete']}
            if observation_review and plan['observation']['action'] == 'rollback':
                migration.update(schema='frank.workspace-observation-rollback.v1',
                                 runtime_observation=plan['observation']['target'])
            migration_raw=workspace_bytes(migration);migration_path=operation_dir/'migration.json';workspace_store(migration_path,migration_raw)
            migration_sha=hashlib.sha256(migration_raw).hexdigest()
            workspace_store(root/'config/frank-workspace.json',next_master,replace=True)
            result=workspace_frank(root,'migrate-binding',root/'config/frank-workspace.json',hashlib.sha256(next_master).hexdigest(),migration_path,migration_sha)
            require(type(result) is dict and result.get('schema') == 'frank.workspace-migration-result.v1'
                    and result.get('previous_configuration_sha256') == operation['previous_configuration_sha256']
                    and result.get('configuration_sha256') == hashlib.sha256(next_master).hexdigest()
                    and result.get('migration_sha256') == migration_sha
                    and result.get('previous_complete_sha256') == plan['previous_complete']['sha256']
                    and result.get('renewed_complete_sha256') == new_pin and result.get('commands_preserved') is True,
                    'Frank migration result differs from retained composition')
        workspace_store(operation_dir/'migration-result.json',workspace_bytes({k:v for k,v in result.items() if k != 'duplicate'}))
        if observation_review:
            next_pin = hashlib.sha256(next_master).hexdigest()
            rebound = workspace_frank(root,'check-renewal',root/'config/frank-workspace.json',next_pin)
            workspace_renewal_readiness(rebound,next_pin)
            require(rebound['journal'] == readiness['journal'], 'Frank journal changed during Runtime observation renewal')
            workspace_stopped(root)
            require(not workspace_holds(root,own_renewal=True), 'Runtime observation approval or cleanup changed before selection')
            rows = {row['role']:row for row in native_rows(workspace_profile(root))}
            workspace_observation_preflight(root,plan,rows,operation['previous_complete'])
            require(workspace_receipt(root,new_path,new_pin) == new, 'Runtime observation successor changed before selection')
            require(closed_json(bounded_private(marker)) == operation and bounded_private(history,16384) == raw
                    and bounded_private(root/WORKSPACE_RENEW_PLAN,16384) == raw
                    and bounded_private(root/'config/frank-workspace.json') == next_master,
                    'Runtime observation review or Frank composition changed before selection')
            workspace_observation_resume_selection(root,selection,operation)
        current_admission=bounded_private(root/'config/workspace-admission.json')
        require(current_admission in (bounded_private(operation_dir/'previous-admission.json'),next_admission), 'Run admission changed during renewal')
        workspace_store(root/'config/workspace-admission.json',next_admission,replace=True)
        selected_path=root/WORKSPACE_SELECTION
        selected_raw=bounded_private(selected_path,4096) if selected_path.exists() else None
        require(selected_raw == next_selection or (hashlib.sha256(selected_raw).hexdigest() if selected_raw is not None else None) == operation['previous_selection_sha256'], 'Selected native receipt changed during renewal')
        workspace_store(selected_path,next_selection,replace=selected_raw is not None)
        workspace_ready(root,own_renewal=True)
        receipt={'schema':'hub.workspace-renewal-complete.v1','plan_sha256':selection,
                 'previous_complete':plan['previous_complete'],'complete':output['complete'],
                 'configuration_sha256':hashlib.sha256(next_master).hexdigest(),
                 'migration_sha256':migration_sha,'journal':readiness['journal'],'commands_preserved':True,'identity_preserved':True,'execution_enabled':False}
        workspace_store(completed,workspace_bytes(receipt))
        require(closed_json(bounded_private(marker)) == operation, 'Renewal hold changed')
        marker.unlink();workspace_sync(marker.parent)
        return receipt
    except Exception as failure:
        # A known preflight denial before Native was invoked can release only our
        # own hold. Once Native could have run, preserve every recovery artifact.
        release = not native_started.exists() or (getattr(failure,'native_preflight_denied',False) and not new_path.parent.exists() and not new_path.parent.is_symlink() and not workspace_holds(root,own_renewal=True))
        if release and not (root/'logs/workspace-operation.json').exists() and not (root/'data/frank-workspace-cleanup.json').exists():
            require(closed_json(bounded_private(marker)) == operation, 'Renewal hold changed')
            marker.unlink();workspace_sync(marker.parent)
        raise


def workspace_complete(root):
    workspace_profile(root)
    selected,pin = workspace_selected(root)
    return workspace_receipt(root,selected,pin)


def workspace_master_for_profile(root, receipt, profile):
    row = next(r for r in native_rows(profile) if r['role'] == 'wallet-command')
    return {'schema': 'frank.workspace.v1',
            'runtime_endpoint': 'http://127.0.0.1:'+str(config(root)['runtime_port']),
            'journal': str(root/'data/frank-workspace.db'),
            'wallet': {'executable': str(root/'native'/row['filename']),
                       'executable_sha256': row['sha256'],
                       'configuration': str(workspace_config_directory(root,receipt)/'wallet-command.json'),
                       'configuration_sha256': receipt['configuration_hashes']['wallet-command.json']}}


def workspace_master(root, receipt):
    return workspace_master_for_profile(root, receipt, load(root/'profile.json'))


def workspace_ready(root, *, own_renewal=False, own_upgrade=False):
    require(not workspace_holds(root,own_renewal=own_renewal,own_upgrade=own_upgrade), 'Workspace renewal, software upgrade or cleanup is unresolved')
    receipt = workspace_complete(root)
    require(closed_json(bounded_private(root/'config/frank-workspace.json')) == workspace_master(root, receipt),
            'Workspace client configuration differs from native setup')
    admission = closed_json(bounded_private(root/'config/workspace-admission.json'))
    require(type(admission) is dict and set(admission) == {'schema','enabled','composition_digest'}
            and admission['schema'] == 'runtime.new-run-admission.v1'
            and type(admission['enabled']) is bool
            and type(admission['composition_digest']) is str
            and re.fullmatch('[a-f0-9]{64}',admission['composition_digest'])
            and admission['composition_digest'] == receipt['plan_sha256']
            and (not admission['enabled'] or receipt.get('scope') == WORKSPACE_PROVIDER_SCOPE),
            'Workspace run admission differs from the selected provider authority')
    return receipt


def workspace_run(argv, root, *, native_renewal=False, transport_oidc=False):
    if native_renewal:
        operation = closed_json(bounded_private(root/WORKSPACE_RENEW_HOLD))
        require(len(argv) == 6 and argv[0] == root/'native/castalia-wallet-workspace-setup'
                and argv[1] in {'renew','resume-renewal'} and argv[2] == '--plan'
                and argv[4] == '--plan-sha256' and operation.get('schema') == 'hub.workspace-renewal-operation.v1'
                and operation.get('plan_sha256') == argv[5], 'Invalid native renewal ownership mode')
    marker = root/'logs/workspace-operation.json'
    cleanup = root/'data/frank-workspace-cleanup.json'
    require(not marker.exists() and not marker.is_symlink() and not cleanup.exists()
            and not cleanup.is_symlink(), 'Workspace command cleanup is unresolved')
    operation = {'schema': 'hub.workspace-operation.v1', 'id': uuid.uuid4().hex}
    save(marker, operation)
    with marker.open('rb') as stream:
        os.fsync(stream.fileno())
    directory = os.open(marker.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
    child = None
    resolved = False
    with tempfile.TemporaryFile(dir=root/'logs') as out, tempfile.TemporaryFile(dir=root/'logs') as err:
        try:
            child = subprocess.Popen([str(x) for x in argv], cwd=root,
                                     env=environment(root, transport_oidc=transport_oidc),
                                     stdin=subprocess.DEVNULL, stdout=out, stderr=err)
            deadline = time.monotonic()+90
            reason = None
            while child.poll() is None:
                if time.monotonic() >= deadline:
                    reason = 'Workspace command timed out'
                if os.fstat(out.fileno()).st_size+os.fstat(err.fileno()).st_size > 262144:
                    reason = 'Workspace output exceeded bound'
                if reason:
                    child.send_signal(signal.SIGINT)
                    try:
                        child.wait(timeout=15)
                    except subprocess.TimeoutExpired:
                        child.kill();child.wait(timeout=5)
                        raise InstallError(reason+'; cleanup must be reconciled')
                    break
                time.sleep(.02)
            resolved = (child.returncode in (0, 2, 3) or (native_renewal and child.returncode == 4 and reason is None)) and not cleanup.exists() and not cleanup.is_symlink()
            out.seek(0);err.seek(0)
            raw, diagnostic = out.read(262145), err.read(262145)
            require(len(raw)+len(diagnostic) <= 262144, 'Workspace output exceeded bound')
            if reason or child.returncode:
                for suffix, data in [('stdout', raw), ('stderr', diagnostic)]:
                    file = root/'logs'/('workspace-'+operation['id']+'.'+suffix+'.log')
                    with file.open('xb') as stream:
                        os.fchmod(stream.fileno(), 0o600);stream.write(data)
                failure = InstallError((reason or 'Workspace command denied or outcome unknown')+'; private logs retained')
                failure.native_preflight_denied = native_renewal and child.returncode == 2 and reason is None and not cleanup.exists() and not cleanup.is_symlink()
                raise failure
            return closed_json(raw)
        finally:
            if child is None or resolved:
                require(closed_json(bounded_private(marker)) == operation, 'Workspace operation marker changed')
                marker.unlink()
                directory = os.open(marker.parent, os.O_RDONLY | os.O_DIRECTORY)
                try:
                    os.fsync(directory)
                finally:
                    os.close(directory)


def workspace_upgrade_policy(old,new):
    profiles = (old.get('native_profile'), new.get('native_profile'))
    require(profiles in {('workspace-v1', 'workspace-v1'),
                         ('workspace-v1', 'workspace-live-provider-v1'),
                         ('workspace-live-provider-v1', 'workspace-live-provider-v1'),
                         ('workspace-v1', 'workspace-provider-v1'),
                         ('workspace-live-provider-v1', 'workspace-provider-v1'),
                         ('workspace-provider-v1', 'workspace-provider-v1')}
            and all(old.get(k) == new.get(k) for k in ['schema','platform','machine','python']),
            'Software upgrade requires the same isolated workspace release profile')
    a,b={r['role']:r for r in native_rows(old)},{r['role']:r for r in native_rows(new)}
    if profiles[1] == 'workspace-provider-v1':
        require(set(b) == set(WORKSPACE_PROVIDER_ROLES)
                and set(a).issubset(set(b))
                and all(a[k]['filename'] == b[k]['filename'] for k in a),
                'Provider upgrade requires the complete fixed native role closure')
    else:
        protected = (WORKSPACE_LIVE_ROLES if profiles[0] == 'workspace-live-provider-v1'
                     else WORKSPACE_ROLES)
        require(set(protected).issubset(a) and set(protected).issubset(b)
                and all(a[k] == b[k] for k in protected),
                'Software upgrade cannot change protected native bytes or provenance')
    a,b={r['name']:r for r in old['wheels']},{r['name']:r for r in new['wheels']}
    if profiles[1] == 'workspace-provider-v1':
        require(len(b) == PROVIDER_WHEEL_COUNT
                and PROVIDER_RUNTIME_PACKAGES <= set(b)
                and (set(a) == set(b)
                     or (len(a) == BASE_WHEEL_COUNT
                         and set(b) == set(a) | PROVIDER_RUNTIME_PACKAGES)
                     or (len(a) == BASE_WHEEL_COUNT + len(PROVIDER_QUEUE_PACKAGES)
                         and PROVIDER_QUEUE_PACKAGES <= set(a)
                         and set(b) == set(a) | PROVIDER_CRYPTO_PACKAGES))
                and {'frank-executor','process-runtime','service-management'} <= set(a),
                'Provider upgrade requires the fixed runtime dependency closure')
    else:
        require(set(a) == set(b) and len(a) == BASE_WHEEL_COUNT
                and {'frank-executor','process-runtime','service-management'} <= set(a),
                'Software upgrade requires the fixed dependency closure')
    if profiles[1] != 'workspace-provider-v1':
        require(all(a[k] == b[k] for k in a if k != 'frank-executor'),
                'Software upgrade can change only the Frank wheel')
    a,b=old.get('components'),new.get('components')
    require(type(a) is dict and type(b) is dict and set(a) == set(b)
            and set(a) == {'frank','process-runtime','service-management'}
            and all(a[k].get('package') == b[k].get('package') for k in a),
            'Software upgrade cannot change component identities')
    if profiles[1] != 'workspace-provider-v1':
        require(all(a[k] == b[k] for k in a if k != 'frank'),
                'Software upgrade cannot change Runtime or Service closure')


def workspace_upgrade_client_configuration(root, receipt, old_profile, new_profile, previous_dir):
    path=root/'config/frank-workspace.json'
    previous_raw=bounded_private(path)
    require(closed_json(previous_raw) == workspace_master_for_profile(root,receipt,old_profile),
            'Retained workspace client configuration differs from the previous native setup')
    backup=previous_dir/'frank-workspace.json'
    workspace_store(backup,previous_raw)
    next_raw=workspace_bytes(workspace_master_for_profile(root,receipt,new_profile))
    if next_raw != previous_raw:
        workspace_store(path,next_raw,replace=True)
    return {'previous_configuration_sha256':hashlib.sha256(previous_raw).hexdigest(),
            'configuration_sha256':hashlib.sha256(next_raw).hexdigest(),
            'configuration_migrated':next_raw != previous_raw}


def workspace_software_upgrade(source,root,expected):
    # Invoke the exact new bundle controller. Existing installed pins are
    # verified before the first mutation; no native owner action is run here.
    require(not (root/WORKSPACE_UPGRADE_HOLD).exists() and not (root/WORKSPACE_UPGRADE_HOLD).is_symlink(),
            'Workspace software upgrade requires reconciliation; retained backups are never rolled back automatically')
    new=check_bundle(source,expected);host(new)
    require(sha(__file__) == load(Path(source)/'bundle.json')['files']['process_mac.py'],
            'Use the controller delivered in this exact upgrade bundle')
    previous=installed(root,allow_previous_provider=True);old=workspace_profile(root)
    workspace_upgrade_policy(old,new)
    workspace_stopped(root)
    require(not workspace_holds(root), 'Reconcile workspace renewal or cleanup before software upgrade')
    current=workspace_ready(root)
    selected,_=workspace_selected(root)
    authority_pin=hashlib.sha256(bounded_private(selected)).hexdigest()
    mutable=['config/frank-workspace.json','config/workspace-admission.json','config/local.json','config/frank.json']
    if (root/WORKSPACE_SELECTION).exists():mutable.append(WORKSPACE_SELECTION)
    preserved={name:hashlib.sha256(bounded_private(root/name)).hexdigest() for name in mutable}
    operation_id=uuid.uuid4().hex
    parent=root/'software-upgrades'
    if not parent.exists():
        parent.mkdir(mode=0o700);workspace_sync(root)
    private(parent)
    operation_dir=parent/operation_id;operation_dir.mkdir(mode=0o700);workspace_sync(parent)
    candidate=operation_dir/'candidate';candidate.mkdir(mode=0o700)
    old_dir=operation_dir/'previous';old_dir.mkdir(mode=0o700);workspace_sync(operation_dir)
    manifest=load(Path(source)/'bundle.json')
    for name in ['bundle.json',*manifest['files']]:
        target=candidate/name;target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        shutil.copyfile(Path(source)/name,target)
        target.chmod(next((r['mode'] for r in native_rows(new) if name == 'native/'+r['filename']),0o600))
        with target.open('rb') as stream:os.fsync(stream.fileno())
        workspace_sync(target.parent)
    check_bundle(candidate,expected)
    workspace_sync(candidate)
    operation={'schema':'hub.workspace-software-upgrade-operation.v1','id':operation_id,
               'previous_installed_sha256':hashlib.sha256(bounded_private(root/'installed.json')).hexdigest(),
               'previous_bundle_sha256':previous['bundle_sha256'],'bundle_sha256':expected,
               'selected_complete':{'path':str(selected),'sha256':authority_pin},'preserved_configuration':preserved}
    marker=root/WORKSPACE_UPGRADE_HOLD
    workspace_store(marker,workspace_bytes(operation))
    # Once the hold is durable, any interruption leaves a blocked installation
    # and every previous software object under its original basename.
    for name in ['bundle.json','profile.json','process_mac.py','control.py','installed-files.json','installed.json','wheels','native','venv']:
        path=root/name
        require(not path.is_symlink() and path.exists(), 'Installed software object changed before backup')
        os.rename(path,old_dir/name)
        workspace_sync(root);workspace_sync(old_dir)
    for name in ['bundle.json',*manifest['files']]:
        target=root/name;target.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        shutil.copyfile(candidate/name,target)
        target.chmod(next((r['mode'] for r in native_rows(new) if name == 'native/'+r['filename']),0o600))
        with target.open('rb') as stream:os.fsync(stream.fileno())
        workspace_sync(target.parent)
    shutil.copyfile(root/'process_mac.py',root/'control.py');(root/'control.py').chmod(0o600)
    # Create at its final path so interpreter and generated script paths do not
    # retain a temporary staging pathname. All installation is offline.
    venv.EnvBuilder(with_pip=True,symlinks=True).create(root/'venv')
    python=root/'venv/bin/python'
    wheels=[root/'wheels'/r['filename'] for r in new['wheels']]
    run([python,'-I','-B','-m','pip','install','--isolated','--no-index','--no-deps','--no-compile','--no-cache-dir','--disable-pip-version-check',*wheels],root,timeout=180)
    run([python,'-I','-B','-m','pip','check'],root)
    run([python,'-I','-S','-B',root/'control.py','_seal','--root',root],root)
    run([python,'-I','-S','-B',root/'control.py','_inventory','--root',root],root)
    # Flush owned installed files/directories before the final installed receipt.
    # Interpreter links refer to the unchanged pinned base Python and are skipped.
    for directory,_,names in os.walk(root/'venv',topdown=False,followlinks=False):
        for name in names:
            path=Path(directory)/name
            if not path.is_symlink():
                with path.open('rb') as stream:os.fsync(stream.fileno())
        workspace_sync(directory)
    for path in [root/'control.py',root/'installed-files.json']:
        with path.open('rb') as stream:os.fsync(stream.fileno())
    workspace_sync(root)
    check_bundle(root,expected)
    configuration=workspace_upgrade_client_configuration(root,current,old,new,old_dir)
    unchanged={name:pin for name,pin in preserved.items() if name != 'config/frank-workspace.json'}
    require(hashlib.sha256(bounded_private(selected)).hexdigest() == authority_pin
            and all(hashlib.sha256(bounded_private(root/name)).hexdigest() == pin for name,pin in unchanged.items())
            and workspace_complete(root) == current, 'Workspace authority or configuration changed during software upgrade')
    require(workspace_ready(root,own_upgrade=True) == current,
            'Upgraded workspace is not ready with the retained native authority')
    next_receipt={**previous,'bundle_sha256':expected,'control_sha256':sha(root/'control.py'),
                  'installed_files_sha256':sha(root/'installed-files.json'),'authority_qualified':False}
    next_raw=workspace_bytes(next_receipt)
    receipt={'schema':'hub.workspace-software-upgrade-complete.v1','id':operation_id,
             'previous_installed_sha256':operation['previous_installed_sha256'],
             'installed_sha256':hashlib.sha256(next_raw).hexdigest(),'bundle_sha256':expected,
             'previous_bundle_sha256':previous['bundle_sha256'],'preserved_configuration':preserved,
             **configuration,
             'selected_complete':operation['selected_complete'],'data_preserved':True,'authority_preserved':True,
             'authority_qualified':False,'external_effects':False}
    workspace_store(operation_dir/'COMPLETE.json',workspace_bytes(receipt))
    workspace_store(root/'installed.json',next_raw)
    installed(root,own_upgrade=True)
    require(closed_json(bounded_private(marker)) == operation, 'Software upgrade hold changed')
    marker.unlink();workspace_sync(marker.parent)
    return receipt


def workspace_permission(receipt):
    # This is an observation of the exact selected public receipt, never a grant.
    observed = int(time.time())
    result = {'state': 'unknown', 'not_before': None, 'not_after': None,
              'identity_not_after': None, 'observed_at': str(observed)}
    safe = lambda value: type(value) is int and 0 < value <= 9007199254740991
    start, end = receipt.get('not_before'), receipt.get('not_after')
    identity_end = receipt.get('identity_not_after')
    if not (safe(start) and safe(end) and start < end and end-start <= 3600
            and (identity_end is None or (safe(identity_end) and end <= identity_end))
            and 0 <= observed <= 9007199254740991):
        return result
    result.update(state='not_yet_valid' if observed < start else 'active' if observed < end else 'expired',
                  not_before=str(start), not_after=str(end),
                  identity_not_after=str(identity_end) if identity_end is not None else None)
    return result


def workspace_admission(root):
    value=closed_json(bounded_private(root/'config/workspace-admission.json',4096))
    require(type(value) is dict and set(value) == {'schema','enabled','composition_digest'}
            and value['schema'] == 'runtime.new-run-admission.v1'
            and type(value['enabled']) is bool and type(value['composition_digest']) is str
            and re.fullmatch('[a-f0-9]{64}',value['composition_digest']),
            'Invalid Runtime admission policy')
    raw=json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
    return value,hashlib.sha256(raw).hexdigest()


def workspace_prepare_provider_admission(root, enabled, expected=None):
    require(type(enabled) is bool, 'Provider admission target must be explicit')
    workspace_stopped(root)
    receipt=workspace_ready(root)
    require(receipt.get('scope') == WORKSPACE_PROVIDER_SCOPE,
            'Exact provider Runtime authority is required')
    if enabled:
        require(workspace_permission(receipt)['state'] == 'active',
                'Active exact provider Runtime authority is required')
    current,current_digest=workspace_admission(root)
    require(current['enabled'] != enabled, 'Runtime admission already has the requested state')
    plan=root/WORKSPACE_PROVIDER_ADMISSION_PLAN
    old=bounded_private(plan,4096) if plan.exists() else None
    require(not plan.is_symlink() and (expected is None if old is None else
            type(expected) is str and hashlib.sha256(old).hexdigest() == expected),
            'Provider admission proposal changed after review')
    value={'schema':'runtime.new-run-admission-apply.v1','expected_digest':current_digest,
           'policy':{'schema':'runtime.new-run-admission.v1','enabled':enabled,
                     'composition_digest':receipt['plan_sha256']}}
    raw=workspace_bytes(value)
    workspace_store(plan,raw,replace=old is not None)
    return {'schema':'hub.workspace-provider-admission-proposal.v1',
            'plan_sha256':hashlib.sha256(raw).hexdigest(),'enabled':enabled,
            'composition_digest':receipt['plan_sha256'],'expected_policy_sha256':current_digest,
            'provider_enabled':False}


def workspace_apply_provider_admission(root, selection):
    workspace_stopped(root)
    receipt=workspace_ready(root)
    raw=bounded_private(root/WORKSPACE_PROVIDER_ADMISSION_PLAN,4096)
    require(type(selection) is str and re.fullmatch('[a-f0-9]{64}',selection)
            and hashlib.sha256(raw).hexdigest() == selection,
            'Provider admission proposal changed after review')
    plan=closed_json(raw)
    require(type(plan) is dict and set(plan) == {'schema','expected_digest','policy'}
            and plan['schema'] == 'runtime.new-run-admission-apply.v1'
            and type(plan['expected_digest']) is str and re.fullmatch('[a-f0-9]{64}',plan['expected_digest'])
            and type(plan['policy']) is dict
            and plan['policy'] == {'schema':'runtime.new-run-admission.v1',
                                   'enabled':plan['policy'].get('enabled'),
                                   'composition_digest':receipt['plan_sha256']}
            and type(plan['policy']['enabled']) is bool
            and receipt.get('scope') == WORKSPACE_PROVIDER_SCOPE,
            'Invalid provider admission proposal')
    if plan['policy']['enabled']:
        require(workspace_permission(receipt)['state'] == 'active',
                'Active exact provider Runtime authority is required')
    current,current_digest=workspace_admission(root)
    if current == plan['policy']:
        return {'schema':'hub.workspace-provider-admission-complete.v1','duplicate':True,
                'enabled':current['enabled'],'policy_sha256':current_digest,
                'composition_digest':current['composition_digest'],'provider_enabled':False}
    require(current_digest == plan['expected_digest'],
            'Runtime admission policy changed after review')
    result=workspace_run([root/'venv/bin/python','-I','-B','-m','process_runtime.admission','apply',
                          '--policy',root/'config/workspace-admission.json',
                          '--request-file',root/WORKSPACE_PROVIDER_ADMISSION_PLAN],root)
    require(type(result) is dict and set(result) == {'schema','data'}
            and result['schema'] == 'runtime.new-run-admission-result.v1'
            and type(result['data']) is dict
            and set(result['data']) == {'policy_digest','enabled','composition_digest'}
            and result['data']['enabled'] == plan['policy']['enabled']
            and result['data']['composition_digest'] == receipt['plan_sha256'],
            'Runtime admission result differs from the reviewed proposal')
    observed,observed_digest=workspace_admission(root)
    require(observed == plan['policy'] and observed_digest == result['data']['policy_digest'],
            'Runtime admission policy differs after apply')
    return {'schema':'hub.workspace-provider-admission-complete.v1','duplicate':False,
            'enabled':observed['enabled'],'policy_sha256':observed_digest,
            'composition_digest':observed['composition_digest'],'provider_enabled':False}


def workspace_provider_service_plan(root, selection):
    raw = bounded_private(root/WORKSPACE_PROVIDER_SERVICE_PLAN, 16384)
    require(type(selection) is str and re.fullmatch('[a-f0-9]{64}', selection)
            and hashlib.sha256(raw).hexdigest() == selection,
            'Provider Service plan changed after review')
    value = closed_json(raw)
    fields = {'schema','workspace_root','generation','not_before','not_after',
              'wallet_command_sha256','verifier_sha256'}
    require(type(value) is dict and set(value) == fields
            and value['schema'] == 'castalia.wallet-provider-service-authority.v1'
            and value['workspace_root'] == str(root)
            and type(value['generation']) is str
            and re.fullmatch('[1-9][0-9]?',value['generation'])
            and 1 <= int(value['generation']) <= 64,
            'Invalid provider Service plan')
    for key in ('not_before','not_after'):
        require(type(value[key]) is str and re.fullmatch('[1-9][0-9]{0,15}',value[key])
                and int(value[key]) <= 9007199254740991, 'Invalid provider Service authority time')
    require(int(value['not_before']) < int(value['not_after'])
            and int(value['not_after'])-int(value['not_before']) <= 3600,
            'Provider Service authority exceeds one hour')
    rows = {row['role']: row for row in native_rows(workspace_profile(root))}
    require(value['wallet_command_sha256'] == rows['wallet-command']['sha256']
            and value['verifier_sha256'] == rows['context-verifier']['sha256'],
            'Provider Service executable pins changed')
    return raw,value


def workspace_provider_service_selection(root):
    path=root/WORKSPACE_PROVIDER_SERVICE_SELECTION
    if not path.exists() and not path.is_symlink():
        return None
    value=closed_json(bounded_private(path,4096))
    require(type(value) is dict and set(value) == {'schema','generation','complete_sha256'}
            and value['schema'] == 'hub.workspace-provider-service-selection.v1'
            and type(value['generation']) is int and 1 <= value['generation'] <= 64
            and type(value['complete_sha256']) is str
            and re.fullmatch('[a-f0-9]{64}',value['complete_sha256']),
            'Invalid provider Service selection')
    return value


def workspace_prepare_provider_service(root, expected=None):
    require(not workspace_holds(root), 'Workspace transition or cleanup must be reconciled')
    workspace_stopped(root);workspace_ready(root)
    current=workspace_provider_service_selection(root)
    if current is not None:
        workspace_provider_service_receipt(root,current['complete_sha256'],current['generation'])
    generation=1 if current is None else current['generation']+1
    require(generation <= 64, 'Provider Service authority generation limit reached')
    base = root/'authority/provider-service'/str(generation)
    require(not base.exists() and not base.is_symlink(),
            'Partial provider Service authority is retained for recovery')
    plan = root/WORKSPACE_PROVIDER_SERVICE_PLAN
    old = bounded_private(plan,16384) if plan.exists() or plan.is_symlink() else None
    require((hashlib.sha256(old).hexdigest() if old is not None else None) == expected,
            'Provider Service proposal changed after review')
    if old is not None:
        workspace_store(root/'config'/('provider-service-proposal-history-'+expected+'.json'),old)
    at=int(time.time());rows={row['role']:row for row in native_rows(workspace_profile(root))}
    value={'schema':'castalia.wallet-provider-service-authority.v1','workspace_root':str(root),
           'generation':str(generation),'not_before':str(at-5),'not_after':str(at+3590),
           'wallet_command_sha256':rows['wallet-command']['sha256'],
           'verifier_sha256':rows['context-verifier']['sha256']}
    raw=workspace_bytes(value);workspace_store(plan,raw,replace=old is not None)
    return {'schema':'hub.workspace-provider-service-proposal.v1',
            'plan_sha256':hashlib.sha256(raw).hexdigest(),'generation':value['generation'],
            'not_before':value['not_before'],'not_after':value['not_after'],
            'permission_count':12,'authority_created':False,'provider_enabled':False}


def workspace_provider_service_receipt(root, expected=None, generation=None):
    selected=workspace_provider_service_selection(root) if generation is None else None
    if selected is not None:
        generation=selected['generation']
        expected=selected['complete_sha256'] if expected is None else expected
    require(type(generation) is int and 1 <= generation <= 64,
            'Provider Service generation is not selected')
    path=root/'authority/provider-service'/str(generation)/'COMPLETE.json';raw=bounded_private(path)
    require(expected is None or hashlib.sha256(raw).hexdigest() == expected,
            'Selected provider Service receipt changed')
    receipt=closed_json(raw)
    require(type(receipt) is dict
            and receipt.get('schema') == 'castalia.wallet-provider-service-authority-complete.v1'
            and receipt.get('root') == str(root) and receipt.get('generation') == generation
            and receipt.get('activation') is False and receipt.get('service_started') is False
            and receipt.get('scope') == 'finite local provider lifecycle authority in one isolated Service Management store'
            and set(receipt.get('configuration_hashes',{})) == {'command-authority.json','wallet-command.json','service-receiver.json'},
            'Provider Service receipt differs from the fixed authority profile')
    plan_pin=receipt.get('plan_sha256')
    require(type(plan_pin) is str and re.fullmatch('[a-f0-9]{64}',plan_pin),
            'Provider Service receipt has an invalid plan pin')
    plan_path=root/WORKSPACE_PROVIDER_SERVICE_PLAN
    plan_raw=bounded_private(plan_path,16384)
    if hashlib.sha256(plan_raw).hexdigest() != plan_pin:
        plan_raw=bounded_private(root/'config'/('provider-service-proposal-history-'+plan_pin+'.json'),16384)
    require(plan_pin == hashlib.sha256(plan_raw).hexdigest(),
            'Provider Service receipt differs from the reviewed plan')
    config_dir=path.parent/'config'
    for name,digest in receipt['configuration_hashes'].items():
        require(type(digest) is str and re.fullmatch('[a-f0-9]{64}',digest)
                and hashlib.sha256(bounded_private(config_dir/name)).hexdigest() == digest,
                'Provider Service configuration changed')
    return receipt


def workspace_provider_service_setup(root, selection):
    workspace_stopped(root);workspace_ready(root)
    raw,plan=workspace_provider_service_plan(root,selection)
    generation=int(plan['generation'])
    selected=root/WORKSPACE_PROVIDER_SERVICE_SELECTION
    current=workspace_provider_service_selection(root)
    if current is not None and current['generation'] == generation:
        receipt=workspace_provider_service_receipt(root,current['complete_sha256'],generation)
        return {'schema':'hub.workspace-provider-service-complete.v1','duplicate':True,
                'plan_sha256':selection,'complete_sha256':current['complete_sha256'],
                'generation':generation,'provider_enabled':False,'receipt':receipt['schema']}
    require((current is None and generation == 1)
            or (current is not None and generation == current['generation']+1),
            'Provider Service plan is not the next selected generation')
    if current is not None:
        workspace_provider_service_receipt(root,current['complete_sha256'],current['generation'])
    complete=root/'authority/provider-service'/str(generation)/'COMPLETE.json'
    base=complete.parent
    require(not base.exists() or complete.is_file(),
            'Partial provider Service authority is retained; do not replay native creation')
    if not complete.exists() and not complete.is_symlink():
        output=workspace_run([root/'native/castalia-wallet-workspace-setup','create-provider-service',
                              '--plan',root/WORKSPACE_PROVIDER_SERVICE_PLAN,'--plan-sha256',selection],root)
        require(type(output) is dict
                and output == {'schema':'castalia.wallet-provider-service-authority-output.v1',
                               'status':'configured_not_activated','root':str(root),'generation':generation},
                'Provider Service native output differs from the reviewed plan')
    receipt=workspace_provider_service_receipt(root,generation=generation)
    pin=hashlib.sha256(bounded_private(complete)).hexdigest()
    workspace_store(selected,workspace_bytes({'schema':'hub.workspace-provider-service-selection.v1',
                    'generation':generation,'complete_sha256':pin}),replace=current is not None)
    return {'schema':'hub.workspace-provider-service-complete.v1','duplicate':False,
            'plan_sha256':selection,'complete_sha256':pin,'generation':generation,
            'provider_enabled':False,'receipt':receipt['schema']}


def workspace_provider_service_status(root):
    value=workspace_provider_service_selection(root)
    if value is None:
        return {'state':'proposal_ready' if (root/WORKSPACE_PROVIDER_SERVICE_PLAN).exists() else 'absent',
                'generation':None,'permission':None}
    receipt=workspace_provider_service_receipt(root,value['complete_sha256'],value['generation'])
    return {'state':'configured_native_unqualified','generation':value['generation'],
            'permission':workspace_permission(receipt)}


def workspace_provider_worker(root, action, requester_policy_sha256=None, provider_config_sha256=None):
    commands = {
        'workspace-provider-pull-once':'pull-once',
        'workspace-provider-pull-references-once':'pull-references-once',
        'workspace-provider-activation-once':'activation-brand-package-once',
        'workspace-provider-deliver-handoff-once':'deliver-handoff-once',
        'workspace-provider-admit-once':'admit-once',
        'workspace-provider-resume-admission-once':'resume-admission-once',
        'workspace-provider-advance-once':'advance-brand-package-once',
        'workspace-provider-resume-once':'resume-brand-package-once',
    }
    require(action in commands, 'Unsupported provider worker action')
    require(not workspace_holds(root), 'Workspace transition or cleanup must be reconciled')
    rows={row['role']:row for row in native_rows(workspace_profile(root))}
    pull_actions={'workspace-provider-pull-once','workspace-provider-pull-references-once'}
    preview_actions={'workspace-provider-activation-once'}
    delivery_actions={'workspace-provider-deliver-handoff-once'}
    admission_actions={'workspace-provider-admit-once','workspace-provider-resume-admission-once'}
    lifecycle_actions={'workspace-provider-advance-once','workspace-provider-resume-once'}
    require((action in pull_actions and requester_policy_sha256 is None and provider_config_sha256 is not None)
            or (action in admission_actions and requester_policy_sha256 is not None and provider_config_sha256 is None)
            or (action in preview_actions | lifecycle_actions | delivery_actions
                and requester_policy_sha256 is None and provider_config_sha256 is None),
            'Provider configuration pins differ from the selected worker action')
    argv=[root/'venv/bin/python','-I','-B','-m','service_management.provider_worker',commands[action]]
    if action not in delivery_actions:
        argv += ['--intake-database',root/'data/provider-intake.db']
    if action in pull_actions:
        row=rows.get('provider-intake-opener')
        require(row is not None, 'The installed release does not include the provider intake opener')
        config_file=root/'config'/('provider-reference-pull.json'
                                   if action == 'workspace-provider-pull-references-once'
                                   else 'provider-pull.json')
        raw=bounded_private(config_file,16384)
        require(type(provider_config_sha256) is str and re.fullmatch('[a-f0-9]{64}',provider_config_sha256)
                and hashlib.sha256(raw).hexdigest() == provider_config_sha256,
                'Exact reviewed provider pull configuration is required')
        value=closed_json(raw)
        require(type(value) is dict and set(value) == {'schema','region','topic','consumer_group','lease_seconds'}
                and value['schema'] == 'hub.provider-pull.v1'
                and type(value['region']) is str and re.fullmatch('[a-z0-9]+',value['region'])
                and type(value['topic']) is str and re.fullmatch('[A-Za-z0-9_-]+',value['topic'])
                and type(value['consumer_group']) is str and re.fullmatch('[A-Za-z0-9_-]+',value['consumer_group'])
                and type(value['lease_seconds']) is int and 30 <= value['lease_seconds'] <= 3600,
                'Invalid provider pull configuration')
        token=root/'config/provider-vercel-oidc-token'
        token_file = token.exists() or token.is_symlink()
        if token_file:
            require(not token.is_symlink() and 0 < token.stat().st_size <= 16385,
                    'Owner-private provider transport credential is required')
            private(token)
        else:
            require(type(os.environ.get('VERCEL_OIDC_TOKEN')) is str,
                    'Owner-private provider transport credential is required')
        argv += ['--region',value['region'],'--topic',value['topic'],
                 '--consumer-group',value['consumer_group'],'--limit','1',
                 '--lease-seconds',str(value['lease_seconds']),
                 '--intake-opener',root/'native'/row['filename'],
                 '--intake-opener-sha256',row['sha256']]
        if token_file:
            argv += ['--oidc-token-file',token]
    elif action in admission_actions | lifecycle_actions:
        service_status=workspace_provider_service_status(root)
        require(service_status['state'] == 'configured_native_unqualified'
                and service_status['permission']['state'] == 'active',
                'Active finite provider Service authority is required')
        service_receipt=workspace_provider_service_receipt(
            root,generation=service_status['generation'])
        service_dir=root/'authority/provider-service'/str(service_status['generation'])/'config'
        argv += ['--service-database',root/'data/service.db',
          '--native-verifier',root/'native'/rows['context-verifier']['filename'],
          '--native-verifier-sha256',rows['context-verifier']['sha256'],
          '--receiver-policy',service_dir/'service-receiver.json',
          '--wallet-command',root/'native'/rows['wallet-command']['filename'],
          '--wallet-command-sha256',rows['wallet-command']['sha256'],
          '--wallet-configuration',service_dir/'wallet-command.json',
          '--wallet-configuration-sha256',service_receipt['configuration_hashes']['wallet-command.json'],
          '--limit','1','--timeout','5']
    elif action in delivery_actions:
        argv += ['--service-database',root/'data/service.db']
    if action in lifecycle_actions | delivery_actions:
        runtime_receipt=workspace_ready(root)
        require(runtime_receipt.get('scope') == WORKSPACE_PROVIDER_SCOPE
                and workspace_permission(runtime_receipt)['state'] == 'active',
                'Active exact Actor/Run Runtime authority is required')
        if action in delivery_actions:
            admission,_=workspace_admission(root)
            require(admission == {'schema':'runtime.new-run-admission.v1','enabled':True,
                                  'composition_digest':runtime_receipt['plan_sha256']},
                    'Runtime new-run admission must be explicitly open for this authority')
        runtime_dir=workspace_config_directory(root,runtime_receipt)
        require(owns_listener(root,'runtime'),'Start the exact workspace Runtime before lifecycle advancement')
        argv += ['--runtime-endpoint','http://127.0.0.1:'+str(config(root)['runtime_port']),
                 '--runtime-wallet-command',root/'native'/rows['wallet-command']['filename'],
                 '--runtime-wallet-command-sha256',rows['wallet-command']['sha256'],
                 '--runtime-wallet-configuration',runtime_dir/'wallet-command.json',
                 '--runtime-wallet-configuration-sha256',runtime_receipt['configuration_hashes']['wallet-command.json']]
        if action in lifecycle_actions:
            argv += ['--process-id',PROVIDER_PROCESS_ID,'--process-version',PROVIDER_PROCESS_VERSION,
                     '--compilation-hash',PROVIDER_PROCESS_COMPILATION]
        else:
            argv += ['--handoff-id',runtime_receipt['handoff_id']]
    elif action in admission_actions:
        policy=root/'config/provider-requester-policy.json'
        require(type(requester_policy_sha256) is str and re.fullmatch('[a-f0-9]{64}',requester_policy_sha256)
                and hashlib.sha256(bounded_private(policy,262144)).hexdigest() == requester_policy_sha256,
                'Exact reviewed requester policy is required')
        argv += ['--requester-policy',policy]
    result=workspace_run(argv,root,
                         transport_oidc=action in pull_actions and not token_file)
    require(type(result) is dict and set(result) in (
                {'schema','command','processed','results'},
                {'schema','command','processed','results','error','recovery'})
            and result.get('schema') == 'service.provider-worker-result.v1'
            and result.get('command') == commands[action]
            and type(result.get('processed')) is int and 0 <= result['processed'] <= 1
            and type(result.get('results')) is list and len(result['results']) == result['processed'],
            'Provider worker result differs from the fixed command')
    return result


def workspace_provider_actor_operation(root, action, selection):
    """Run one exact reviewed automated or human provider operation."""
    reviewer = action == 'workspace-provider-review-operation'
    require(reviewer or action == 'workspace-provider-frank-operation',
            'Unsupported provider Actor operation')
    plan_name = 'provider-review-operation.json' if reviewer else 'provider-frank-operation.json'
    plan_path = root/'config'/plan_name
    raw = bounded_private(plan_path, 65536)
    require(type(selection) is str and re.fullmatch('[a-f0-9]{64}', selection)
            and hashlib.sha256(raw).hexdigest() == selection,
            'Exact reviewed provider Actor operation is required')
    plan = closed_json(raw)
    expected = ({'schema','action','config_sha256','run_id','request_id','decision_sha256'}
                if reviewer else
                {'schema','action','config_sha256','run_id','step_id','request_id','effect_key'})
    require(type(plan) is dict and set(plan) == expected,
            'Invalid provider Actor operation shape')
    schema = ('hub.provider-review-operation.v1' if reviewer
              else 'hub.provider-frank-operation.v1')
    allowed = ({'register','work','claim','decide'} if reviewer
               else {'check-config','register','work','execute','resume','renew'})
    require(plan['schema'] == schema and plan['action'] in allowed
            and type(plan['run_id']) is str and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._:-]{0,127}',plan['run_id'])
            and type(plan['config_sha256']) is str and re.fullmatch('[a-f0-9]{64}',plan['config_sha256']),
            'Invalid provider Actor operation')
    receipt = workspace_ready(root)
    actor = PROVIDER_REVIEW_ACTOR if reviewer else PROVIDER_FRANK_ACTOR
    require(receipt.get('scope') == WORKSPACE_PROVIDER_SCOPE
            and receipt.get('actor_id') == actor
            and receipt.get('run_id') == plan['run_id']
            and workspace_permission(receipt)['state'] == 'active',
            'Active exact Actor/Run Runtime authority is required')
    require(owns_listener(root,'runtime'), 'Start the exact workspace Runtime before Actor execution')
    config_name = 'brand-approval.json' if reviewer else 'frank-live-provider.json'
    selected_config = root/'config'/config_name
    require(hashlib.sha256(bounded_private(selected_config,65536)).hexdigest() == plan['config_sha256'],
            'Provider Actor configuration changed after review')
    module = ('frank_executor.brand_approval_cli' if reviewer
              else 'frank_executor.live_provider_cli')
    argv = [root/'venv/bin/python','-I','-B','-m',module,plan['action'],
            '--config',selected_config,'--config-sha256',plan['config_sha256']]
    if reviewer:
        request_id, decision_pin = plan['request_id'], plan['decision_sha256']
        require((plan['action'] == 'claim' and type(request_id) is str
                 and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._:-]{0,127}',request_id)
                 and decision_pin is None)
                or (plan['action'] == 'decide' and request_id is None
                    and type(decision_pin) is str and re.fullmatch('[a-f0-9]{64}',decision_pin))
                or (plan['action'] in {'register','work'} and request_id is None
                    and decision_pin is None),
                'Review operation arguments differ from its fixed action')
        if plan['action'] == 'claim':
            argv += ['--request-id',request_id]
        elif plan['action'] == 'decide':
            decision = root/'config/brand-approval-decision.json'
            require(hashlib.sha256(bounded_private(decision,1024*1024+65536)).hexdigest() == decision_pin,
                    'Approval decision changed after review')
            argv += ['--decision',decision,'--decision-sha256',decision_pin]
    else:
        step_id, request_id, effect_key = plan['step_id'], plan['request_id'], plan['effect_key']
        require((plan['action'] == 'execute' and step_id in PROVIDER_FRANK_STEPS
                 and type(request_id) is str and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._:-]{0,127}',request_id)
                 and effect_key is None)
                or (plan['action'] in {'resume','renew'} and step_id is None
                    and request_id is None and type(effect_key) is str
                    and re.fullmatch('[A-Za-z0-9][A-Za-z0-9._:-]{0,127}',effect_key))
                or (plan['action'] in {'check-config','register','work'}
                    and step_id is None and request_id is None and effect_key is None),
                'Frank operation arguments differ from its fixed action')
        if plan['action'] == 'execute':
            argv += ['--run-id',plan['run_id'],'--step-id',step_id,'--operation','compute',
                     '--scope','zenith.anima.brand-package','--request-id',request_id]
        elif plan['action'] in {'resume','renew'}:
            argv += ['--effect-key',effect_key]
    result = workspace_run(argv,root)
    require(type(result) is dict, 'Provider Actor returned an unsupported result')
    return {'schema':'hub.provider-actor-operation-result.v1','actor_id':actor,
            'run_id':plan['run_id'],'action':plan['action'],'plan_sha256':selection,
            'result':result}


def workspace_provider_projection_config(root, expected=None):
    path = root/'config/provider-projection.json'
    raw = bounded_private(path, 16384)
    pin = hashlib.sha256(raw).hexdigest()
    require(expected is None or type(expected) is str
            and re.fullmatch('[a-f0-9]{64}', expected) and expected == pin,
            'Provider projection configuration changed after review')
    value = closed_json(raw)
    require(type(value) is dict and set(value) == {
                'schema','browser_origin','public_base_url',
                'requester_policy_sha256','port'}
            and value['schema'] == 'hub.provider-projection.v1'
            and type(value['requester_policy_sha256']) is str
            and re.fullmatch('[a-f0-9]{64}', value['requester_policy_sha256'])
            and value['port'] == PROVIDER_PROJECTION_PORT,
            'Invalid provider projection configuration')
    browser = value['browser_origin']
    parsed = urllib.parse.urlsplit(browser) if type(browser) is str else None
    loopback_http = (parsed is not None and parsed.scheme == 'http'
                     and parsed.hostname in {'127.0.0.1','::1'})
    require(parsed is not None and parsed.scheme in {'http','https'}
            and (parsed.scheme == 'https' or loopback_http) and parsed.hostname
            and parsed.username is None and parsed.password is None
            and parsed.path in {'','/'} and not parsed.query and not parsed.fragment
            and not browser.endswith('/'),
            'Provider projection browser origin must be HTTPS or exact numeric-loopback HTTP')
    public = value['public_base_url']
    parsed = urllib.parse.urlsplit(public) if type(public) is str else None
    segments = [] if parsed is None else parsed.path.split('/')[1:]
    require(parsed is not None and parsed.scheme == 'https' and parsed.hostname
            and parsed.username is None and parsed.password is None
            and not parsed.query and not parsed.fragment and not public.endswith('/')
            and all(segment not in {'','.','..'}
                    and re.fullmatch('[A-Za-z0-9._~-]+',segment)
                    for segment in segments),
            'Provider projection public base must be an exact HTTPS URL with an optional normalized path')
    policy = root/'config/provider-requester-policy.json'
    require(hashlib.sha256(bounded_private(policy,262144)).hexdigest()
            == value['requester_policy_sha256'],
            'Provider projection requester policy changed after review')
    return raw, value, pin


def workspace_provider_projection_argv(root, expected):
    _, value, pin = workspace_provider_projection_config(root, expected)
    require((root/'data/provider-intake.db').is_file()
            and (root/'data/service.db').is_file(),
            'Provider projection requires existing local intake and Service stores')
    service_status = workspace_provider_service_status(root)
    require(service_status['state'] == 'configured_native_unqualified'
            and service_status['permission']['state'] == 'active',
            'Active finite provider Service authority is required')
    runtime_receipt = workspace_ready(root)
    runtime_active = (runtime_receipt.get('scope') == WORKSPACE_PROVIDER_SCOPE
                      and workspace_permission(runtime_receipt)['state'] == 'active')
    argv = [root/'venv/bin/python','-I','-B','-m',
            'service_management.provider_projection_server',
            '--intake-database',root/'data/provider-intake.db',
            '--service-database',root/'data/service.db',
            '--requester-policy',root/'config/provider-requester-policy.json',
            '--browser-origin',value['browser_origin'],
            '--public-base-url',value['public_base_url'],
            '--host','127.0.0.1','--port',str(value['port']),'--timeout','5']
    if not runtime_active:
        argv += ['--runtime-unavailable']
        return argv, pin
    rows = {row['role']:row for row in native_rows(workspace_profile(root))}
    runtime_dir = workspace_config_directory(root,runtime_receipt)
    argv += ['--runtime-endpoint','http://127.0.0.1:'+str(config(root)['runtime_port']),
             '--runtime-wallet-command',root/'native'/rows['wallet-command']['filename'],
             '--runtime-wallet-command-sha256',rows['wallet-command']['sha256'],
             '--runtime-wallet-configuration',runtime_dir/'wallet-command.json',
             '--runtime-wallet-configuration-sha256',
             runtime_receipt['configuration_hashes']['wallet-command.json']]
    return argv, pin


def workspace_provider_projection(root, action, selection):
    require(action in {'workspace-provider-projection-start',
                       'workspace-provider-projection-stop'},
            'Unsupported provider projection action')
    if action.endswith('-stop'):
        if launch_status(root, PROVIDER_PROJECTION):
            run(['/bin/launchctl','bootout',
                 f'gui/{os.getuid()}/{label(root,PROVIDER_PROJECTION)}'],root,timeout=40)
        wait_absent(root,PROVIDER_PROJECTION)
        return {'schema':'hub.provider-projection-operation.v1','running':False,
                'stopped':True,'funnel_changed':False}
    require(selection is not None,
            'Supply the reviewed provider projection configuration digest')
    projection_argv, pin = workspace_provider_projection_argv(root, selection)
    require(not launch_status(root,PROVIDER_PROJECTION),
            'Provider projection is already registered')
    if '--runtime-unavailable' not in projection_argv:
        require(owns_listener(root,'runtime'),
                'Start the exact workspace Runtime before the active provider projection')
    with socket.socket() as listener:
        try:
            listener.bind(('127.0.0.1',PROVIDER_PROJECTION_PORT))
        except OSError as error:
            raise InstallError('Provider projection port is occupied; no service was stopped') from error
    path=root/'jobs'/f'{PROVIDER_PROJECTION}.plist'
    expected_plist=plistlib.dumps(job(root,PROVIDER_PROJECTION),sort_keys=True)
    if path.exists():
        require(private(path).read_bytes() == expected_plist,'Managed provider projection plist changed')
    else:
        with path.open('xb') as stream:
            os.fchmod(stream.fileno(),0o600);stream.write(expected_plist)
    log=root/'logs'/f'{PROVIDER_PROJECTION}.log'
    if not log.exists():log.touch(mode=0o600)
    private(log)
    run(['/bin/launchctl','bootstrap',f'gui/{os.getuid()}',path],root)
    deadline=time.monotonic()+15
    try:
        while time.monotonic()<deadline:
            if (launch_status(root,PROVIDER_PROJECTION)
                    and owns_listener(root,PROVIDER_PROJECTION)
                    and probe(root,PROVIDER_PROJECTION,'live')):
                return {'schema':'hub.provider-projection-operation.v1',
                        'running':True,'selection_sha256':pin,
                        'port':PROVIDER_PROJECTION_PORT,'funnel_changed':False}
            time.sleep(.1)
        raise InstallError('Provider projection did not start; inspect its private log')
    except BaseException:
        if launch_status(root,PROVIDER_PROJECTION):
            run(['/bin/launchctl','bootout',
                 f'gui/{os.getuid()}/{label(root,PROVIDER_PROJECTION)}'],root,timeout=40)
        wait_absent(root,PROVIDER_PROJECTION)
        raise


def workspace_report(root):
    workspace_profile(root)
    pending = workspace_holds(root)
    result = {'schema': 'hub.workspace-status.v1', 'setup': 'not_selected',
              'authority': 'pending', 'execution_enabled': False,
              'provider_enabled': False, 'workflow_selected': False,
              'cleanup_unresolved': pending}
    if (root/'authority').exists():
        try:
            receipt = workspace_ready(root)
            result.update(setup='configured', authority='configured_native_unqualified',
                          permission=workspace_permission(receipt))
            if receipt.get('scope') == WORKSPACE_PROVIDER_SCOPE:
                result.update(provider_authority={'state':'configured_native_unqualified',
                              'actor_id':receipt.get('actor_id'),'run_id':receipt.get('run_id'),
                              'handoff_id':receipt.get('handoff_id'),'permission_count':23})
        except (InstallError, OSError, ValueError, KeyError, TypeError):
            result.update(setup='partial', authority='unavailable')
    elif (root/'config/workspace-setup-plan.json').exists():
        result['setup'] = 'absent'
    marker = root/WORKSPACE_RENEW_HOLD
    result['renewal'] = {'state':'none','resumable':False}
    if marker.exists() or marker.is_symlink():
        result['renewal'] = {'state':'recovery_required','resumable':False}
        try:
            operation = closed_json(bounded_private(marker))
            pin = operation.get('plan_sha256')
            current_plan = closed_json(bounded_private(root/WORKSPACE_RENEW_PLAN,16384))
            observation_review = type(current_plan) is dict and current_plan.get('schema') == WORKSPACE_OBSERVATION_REVIEW
            if observation_review:
                operation = workspace_observation_operation(root,pin)
                workspace_observation_resume_selection(root,pin,operation)
            raw,plan = workspace_renewal_plan(root,pin,observation_review=observation_review,
                                            retained=operation['previous_complete'] if observation_review else None)
            require(operation.get('schema') == 'hub.workspace-renewal-operation.v1'
                    and operation.get('previous_complete') == plan['previous_complete']
                    and bounded_private(root/'config'/('workspace-renewal-plan-history-'+pin+'.json'),16384) == raw,
                    'Retained renewal differs')
            result['renewal'].update(resumable=not (root/'logs/workspace-operation.json').exists()
                and not (root/'data/frank-workspace-cleanup.json').exists(),plan_sha256=pin)
        except (InstallError,OSError,ValueError,KeyError,TypeError):
            pass
    try:
        result['provider_service_authority']=workspace_provider_service_status(root)
    except (InstallError,OSError,ValueError,KeyError,TypeError):
        result['provider_service_authority']={'state':'unavailable','generation':None,'permission':None}
    return result


def workspace_action(root, action, raw=None, expected=None, selection=None, *, actor_id=None, run_id=None,
                     handoff_id=None, requester_policy_sha256=None, provider_config_sha256=None):
    installed(root)
    workspace_profile(root)
    if action == 'workspace-stop':
        return stop(root)
    if action == 'workspace-status':
        return doctor(root)
    if action == 'workspace-start':
        return start(root)
    if action == 'workspace-renew-prepare':
        return workspace_prepare_renewal(root,selection)
    if action in {'workspace-renew','workspace-renew-resume'}:
        return workspace_renew(root,selection,resume=action=='workspace-renew-resume')
    if action == 'workspace-runtime-observation-prepare':
        require(type(raw) is str and 0 < len(raw.encode()) <= 16384 and expected is None,
                'Supply the closed Runtime observation review via standard input')
        observation = closed_json(raw)
        require(type(observation) is dict, 'Invalid Runtime observation review')
        return workspace_prepare_renewal(root,selection,observation=observation)
    if action in {'workspace-runtime-observation-apply','workspace-runtime-observation-resume'}:
        require(raw is None and expected is None, 'Runtime observation apply and resume accept only the reviewed plan pin')
        return workspace_renew(root,selection,resume=action.endswith('-resume'),observation_review=True)
    if action == 'workspace-provider-authority-prepare':
        return workspace_prepare_renewal(root,selection,actor_id=actor_id,run_id=run_id,handoff_id=handoff_id)
    if action in {'workspace-provider-authority','workspace-provider-authority-resume'}:
        raw_plan,plan=workspace_renewal_plan(root,selection)
        require(plan['schema'] == 'castalia.wallet-workspace-live-provider-authority.v1',
                'Provider authority requires the reviewed live-provider plan')
        return workspace_renew(root,selection,resume=action.endswith('-resume'))
    if action == 'workspace-provider-service-prepare':
        return workspace_prepare_provider_service(root,selection)
    if action == 'workspace-provider-service-setup':
        return workspace_provider_service_setup(root,selection)
    if action == 'workspace-provider-admission-open-prepare':
        return workspace_prepare_provider_admission(root,True,selection)
    if action == 'workspace-provider-admission-close-prepare':
        return workspace_prepare_provider_admission(root,False,selection)
    if action == 'workspace-provider-admission-apply':
        return workspace_apply_provider_admission(root,selection)
    if action in {'workspace-provider-pull-once','workspace-provider-pull-references-once',
                  'workspace-provider-admit-once','workspace-provider-resume-admission-once',
                  'workspace-provider-activation-once','workspace-provider-advance-once',
                  'workspace-provider-resume-once','workspace-provider-deliver-handoff-once'}:
        return workspace_provider_worker(root,action,requester_policy_sha256,provider_config_sha256)
    if action in {'workspace-provider-frank-operation','workspace-provider-review-operation'}:
        return workspace_provider_actor_operation(root,action,selection)
    if action in {'workspace-provider-projection-start','workspace-provider-projection-stop'}:
        return workspace_provider_projection(root,action,selection)
    if action == 'workspace-prepare':
        require(not any(launch_status(root, name) for name in COMPONENTS), 'Stop workspace before preparing setup')
        return workspace_prepare_plan(root, selection)
    if action == 'workspace-setup':
        require(not (root/'authority').exists() and not (root/'authority').is_symlink(),
                'Existing native custody is retained; setup is create-only')
        require(not any(launch_status(root, name) for name in COMPONENTS), 'Stop workspace before setup')
        plan = root/'config/workspace-setup-plan.json'
        plan_bytes = bounded_private(plan, 16384)
        require(type(selection) is str and re.fullmatch('[a-f0-9]{64}', selection)
                and hashlib.sha256(plan_bytes).hexdigest() == selection, 'Workspace setup plan changed after review')
        value = closed_json(plan_bytes)
        require(type(value) is dict and value.get('schema') == 'castalia.wallet-workspace-setup.v1'
                and value.get('workspace_root') == str(root), 'Workspace setup selects another root')
        result = workspace_run([root/'native/castalia-wallet-workspace-setup', 'create',
                               '--plan', plan, '--plan-sha256', selection], root)
        receipt = workspace_complete(root)
        require(receipt['plan_sha256'] == selection, 'Workspace receipt differs from reviewed plan')
        # Creation never publishes a process or opens run admission.
        save(root/'config/frank-workspace.json', workspace_master(root, receipt))
        save(root/'config/workspace-admission.json', {'schema': 'runtime.new-run-admission.v1',
             'enabled': False, 'composition_digest': selection})
        return result
    require(action == 'workspace-command' and type(raw) is str
            and len(raw.encode()) <= 65536 and type(expected) is str
            and re.fullmatch('[a-f0-9]{64}', expected)
            and hashlib.sha256(raw.encode()).hexdigest() == expected, 'Workspace request pin differs')
    request = closed_json(raw.encode())
    require(type(request) is dict and set(request) == {'schema', 'action', 'payload', 'idempotency_key'}
            and request['schema'] == 'zenith.workspace-command.v1'
            and request['action'] in {'catalog', 'get', 'validate', 'draft-put', 'publish', 'resume-command'}
            and type(request['payload']) is dict and type(request['idempotency_key']) is str
            and re.fullmatch('[a-zA-Z0-9-]{16,128}', request['idempotency_key']), 'Invalid workspace request')
    receipt = workspace_ready(root)
    master = root/'config/frank-workspace.json'
    master_bytes = bounded_private(master)
    require(closed_json(master_bytes) == workspace_master(root, receipt),
            'Workspace client configuration differs from native setup')
    master_digest = hashlib.sha256(master_bytes).hexdigest()
    require(request['action'] == 'validate' or owns_listener(root, 'runtime'), 'Start workspace Runtime first')
    requests = root/'data/workspace-requests'
    if not requests.exists():
        requests.mkdir(mode=0o700)
    private(requests)
    bound = requests/(request['idempotency_key']+'.request.json')
    canonical_request = json.dumps(request, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    if bound.exists():
        require(bounded_private(bound) == canonical_request, 'Workspace idempotency identity changed action or payload')
    else:
        with bound.open('xb') as stream:
            os.fchmod(stream.fileno(), 0o600);stream.write(canonical_request);stream.flush();os.fsync(stream.fileno())
    selected = requests/(request['idempotency_key']+'.json')
    payload = json.dumps(request['payload'], sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    if selected.exists():
        require(bounded_private(selected) == payload, 'Workspace idempotency identity changed payload')
    else:
        with selected.open('xb') as stream:
            os.fchmod(stream.fileno(), 0o600);stream.write(payload);stream.flush();os.fsync(stream.fileno())
    return workspace_run([root/'venv/bin/python', '-I', '-B', '-m', 'frank_executor.workspace_cli',
                          request['action'], '--config', master, '--config-sha256', master_digest,
                          '--input', selected, '--input-sha256', hashlib.sha256(payload).hexdigest()], root)


def label(root, component):
    require(component in MANAGED_COMPONENTS, 'Unknown component')
    identity = hashlib.sha256((str(os.getuid())+':'+str(root)).encode()).hexdigest()[:20]
    return 'ca.zenith.process.'+identity+'.'+component


def job(root, component):
    action = '_run-provider-projection' if component == PROVIDER_PROJECTION else '_run'
    arguments = [str(root/'venv/bin/python'), '-I', '-S', '-B', str(root/'control.py'),
                 action, '--root', str(root)]
    if component == PROVIDER_PROJECTION:
        arguments += ['--selection-sha256', workspace_provider_projection_config(root)[2]]
    else:
        arguments += ['--component', component]
    return {'Label': label(root, component),
        'ProgramArguments': arguments,
        'RunAtLoad': True, 'KeepAlive': False, 'ExitTimeOut': 30,
        'StandardOutPath': str(root/'logs'/f'{component}.log'),
        'StandardErrorPath': str(root/'logs'/f'{component}.log')}


def launch_status(root, component):
    service = f'gui/{os.getuid()}/{label(root, component)}'
    result = run(['/bin/launchctl', 'print', service], root, check=False)
    if result.returncode:
        require(result.returncode == 113 and b'Could not find service' in result.stdout+result.stderr,
                'Launchd job status is unavailable; absence cannot be established')
        return False
    text = result.stdout.decode('utf-8')
    arguments = re.search(r'^\s*arguments = \{\s*\n(.*?)^\s*\}', text, re.M|re.S)
    actual = [line.strip() for line in arguments[1].splitlines() if line.strip()] if arguments else []
    source = re.search(r'^\s*path = (.+)$', text, re.M)
    require(actual == job(root, component)['ProgramArguments'] and source is not None
            and source[1].strip() == str(root/'jobs'/f'{component}.plist'),
            'A different job is using this install label; refusing to adopt or stop it')
    return True


def wait_absent(root,component):
    deadline=time.monotonic()+10
    while launch_status(root,component):
        require(time.monotonic()<deadline,'Managed job remains registered')
        time.sleep(.05)


def probe_body(port, route, component):
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        try:
            response = opener.open(f'http://127.0.0.1:{port}/{route}', timeout=1)
        except urllib.error.HTTPError as e:
            response = e
        with response:
            raw=response.read(16385)
            if len(raw)>16384:return False
            value = json.loads(raw)
            return (type(value) is dict and response.status == 200 and value.get(route) is True
                    and value.get('component',value.get('service')) == {
                        'runtime':'process-runtime','service':'service-management',
                        PROVIDER_PROJECTION:'service-management-provider-projection'}[component])
    except (OSError, ValueError):
        return False


def probe(root, component, route, timeout=2):
    # A child deadline also bounds slow headers/trickled bodies, not just sockets.
    port=(PROVIDER_PROJECTION_PORT if component == PROVIDER_PROJECTION
          else config(root)[component+'_port'])
    try:
        result=run([root/'venv/bin/python','-I','-S','-B',root/'control.py','_probe',
                    '--root',root,'--component',component,'--runtime-port',str(port),'--route',route],
                   root,timeout=timeout)
        return json.loads(result.stdout) is True
    except (InstallError, OSError, ValueError):
        return False


def owns_listener(root, component):
    marker=root/'logs'/f'{component}-process.json'
    if not marker.exists():return False
    value=load(marker)
    status=run(['/bin/launchctl','print',f'gui/{os.getuid()}/{label(root,component)}'],root,check=False)
    pid=re.search(rb'^\s*pid = (\d+)\s*$',status.stdout,re.M)
    if not pid or int(pid[1])!=value['wrapper_pid']:return False
    port=(PROVIDER_PROJECTION_PORT if component == PROVIDER_PROJECTION
          else config(root)[component+'_port'])
    listener=run(['/usr/sbin/lsof','-nP','-a','-p',str(value['child_pid']),
                  '-iTCP@127.0.0.1:'+str(port),'-sTCP:LISTEN','-t'],root,timeout=3,check=False)
    return listener.returncode==0 and listener.stdout.strip()==str(value['child_pid']).encode()


def doctor(root):
    installed(root)
    value = config(root)
    packages = json.loads(run([root/'venv/bin/python', '-I', '-S', '-B', root/'control.py',
                              '_inventory', '--root', root], root).stdout)
    frank = json.loads(run([root/'venv/bin/python', '-I', '-B', '-m', 'frank_executor',
                          'check-config', '--config', root/'config/frank.json'], root).stdout)
    states={}
    for name in MANAGED_COMPONENTS:
        managed=launch_status(root,name) and owns_listener(root,name)
        states[name]={'managed':managed,'live':managed and probe(root,name,'live'),
                      'ready':managed and probe(root,name,'ready')}
    result = {'installed': True, 'packages': packages, 'frank': frank,'components':states,
              'authority':'pending','pilot_ready':False,'external_effects':False}
    if value['mode'] == 'local_review':
        try:
            result['pilot'] = pilot_report(root)
        except (InstallError, OSError, ValueError, TypeError, KeyError):
            result['pilot'] = {'mode': 'local_review', 'setup': 'invalid',
                               'cleanup_unresolved': True, 'workflow': None, 'external_effects': False}
    if value['mode'] == 'workspace':
        result['workspace'] = workspace_report(root)
        result['authority'] = result['workspace']['authority']
    return result


def check_ports(value):
    for name in COMPONENTS:
        with socket.socket() as s:
            s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
            try:
                s.bind(('127.0.0.1', value[name+'_port']))
            except OSError as e:
                raise InstallError('Component port is occupied; no service was stopped') from e


def base_components_started_default_deny(report):
    components = report.get('components') if type(report) is dict else None
    return type(components) is dict and all(
        type(components.get(name)) is dict
        and components[name].get('managed') is True
        and components[name].get('live') is True
        and components[name].get('ready') is False
        for name in COMPONENTS)


def start(root):
    installed(root)
    value = config(root)
    require(not any(launch_status(root, name) for name in COMPONENTS), 'Already registered; use status or stop first')
    if value.get('mode', 'installation_only') == 'local_review':
        selection, _ = pilot_inputs(root)
        require(pilot_operation(root) is None and not pilot_cli_cleanup(root), 'Pilot cleanup is unresolved')
        pilot_complete(root, selection)
    if value.get('mode') == 'workspace':
        workspace_ready(root)
    check_ports(value)
    started = []
    try:
        for name in COMPONENTS:
            path = root/'jobs'/f'{name}.plist'
            expected = plistlib.dumps(job(root, name), sort_keys=True)
            if path.exists():
                require(private(path).read_bytes() == expected, 'Managed plist changed')
            else:
                with path.open('xb') as f:
                    os.fchmod(f.fileno(), 0o600); f.write(expected)
            log = root/'logs'/f'{name}.log'
            if not log.exists():
                log.touch(mode=0o600)
            private(log)
            marker_path=root/'logs'/f'{name}-process.json'
            previous_generation=load(marker_path).get('generation') if marker_path.exists() else None
            started.append(name)
            run(['/bin/launchctl', 'bootstrap', f'gui/{os.getuid()}', path], root)
            deadline = time.monotonic()+15
            while True:
                require(time.monotonic() < deadline, 'Component did not start; inspect private component log')
                if marker_path.exists():
                    marker = load(marker_path)
                    if marker['generation'] != previous_generation:
                        terminal = root/'logs'/f'{name}-shutdown.json'
                        require(not terminal.exists() or load(terminal).get('generation') != marker['generation'],
                                'Component exited during startup; no foreign listener was adopted')
                        if owns_listener(root,name) and probe(root,name,'live',timeout=max(.1,min(2,deadline-time.monotonic()))):
                            break
                time.sleep(.1)
        report=doctor(root)
        require(base_components_started_default_deny(report),
                'Final component liveness or default-deny readiness differs; stopping this installation')
        return report
    except BaseException:
        unresolved = []
        for name in reversed(started):
            try:
                if launch_status(root, name):
                    run(['/bin/launchctl', 'bootout', f'gui/{os.getuid()}/{label(root, name)}'], root,timeout=40)
                wait_absent(root,name)
            except (InstallError, OSError, subprocess.SubprocessError):
                unresolved.append(name)
        if unresolved:
            raise InstallError('Startup failed and owned job cleanup is unresolved; run stop before retrying')
        raise


def stop(root):
    # Stop remains available even if package or interpreter pins drift.
    root = private(root)
    errors=[]
    ordered = [PROVIDER_PROJECTION, *reversed(COMPONENTS)]
    for name in ordered:
        try:
            if launch_status(root, name):
                run(['/bin/launchctl', 'bootout', f'gui/{os.getuid()}/{label(root, name)}'], root,timeout=40)
        except (InstallError,OSError,subprocess.SubprocessError):errors.append(name)
    require(not errors,'Some owned jobs could not be stopped or inspected; retry stop')
    for name in MANAGED_COMPONENTS:wait_absent(root,name)
    for name in MANAGED_COMPONENTS:
        marker = root/'logs'/f'{name}-process.json'
        if marker.exists():
            child_pid = load(marker)['child_pid']
            deadline = time.monotonic()+5
            while True:
                try:
                    os.kill(child_pid, 0)
                except ProcessLookupError:
                    break
                require(time.monotonic() < deadline, 'Child process absence is unresolved after stop')
                time.sleep(.1)
    results = {name:load(root/'logs'/f'{name}-shutdown.json') for name in MANAGED_COMPONENTS
               if (root/'logs'/f'{name}-shutdown.json').exists()}
    return {'stopped': True, 'data_preserved': True, 'shutdown': results}


def supervise(root, component, selection=None):
    installed(root)
    value = config(root)
    if component == PROVIDER_PROJECTION:
        argv, _ = workspace_provider_projection_argv(root, selection)
    else:
        argv = [root/'venv/bin/python', '-I', '-B', '-m', COMPONENTS[component],
                '--database', root/'data'/f'{component}.db', '--port', str(value[component+'_port']),
                '--environment', 'production']
    if value['mode'] == 'local_review' and component == 'runtime':
        selection, _ = pilot_inputs(root)
        pilot_complete(root, selection)
        argv += ['--receiver-config', root/'authority/config/runtime-receiver.json',
                 '--admission-policy', root/'config/runtime-admission.json']
    if value['mode'] == 'workspace' and component == 'runtime':
        receipt = workspace_ready(root)
        argv += ['--receiver-config', workspace_config_directory(root,receipt)/'runtime-receiver.json',
                 '--admission-policy', root/'config/workspace-admission.json']
    child = None
    stopping = False
    def stopped(signum, frame):
        nonlocal stopping
        stopping = True
        if child is not None and child.poll() is None:
            child.send_signal(signal.SIGINT if component == 'runtime' else signal.SIGTERM)
    signal.signal(signal.SIGTERM, stopped)
    signal.signal(signal.SIGINT, stopped)
    child = subprocess.Popen([str(x) for x in argv], cwd=root, env=environment(root), start_new_session=False)
    if stopping:stopped(signal.SIGTERM,None)
    generation = uuid.uuid4().hex
    forced = False
    try:
        marker = root/'logs'/f'{component}-process.json'
        temporary = marker.with_suffix('.next')
        with temporary.open('w') as f:
            os.fchmod(f.fileno(), 0o600);json.dump({'generation':generation,'wrapper_pid':os.getpid(),'child_pid':child.pid},f)
        os.replace(temporary,marker)
        while child.poll() is None:
            if stopping:
                try:
                    child.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    forced = True
                    child.kill()
                    child.wait(timeout=5)
                break
            time.sleep(.1)
    finally:
        if child.poll() is None:
            stopped(signal.SIGTERM,None)
            try:child.wait(timeout=15)
            except subprocess.TimeoutExpired:
                forced=True;child.kill();child.wait(timeout=5)
    result = {'component': component, 'generation':generation, 'child_pid': child.pid, 'exit_code': child.returncode,
              'shutdown': 'forced' if forced else 'graceful' if stopping and child.returncode == 0 else 'failed'}
    path = root/'logs'/f'{component}-shutdown.json'
    temporary = path.with_suffix('.next')
    with temporary.open('w') as f:
        os.fchmod(f.fileno(), 0o600);json.dump(result, f)
    os.replace(temporary, path)
    return result


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['bundle', 'install', 'workspace-software-upgrade', 'doctor', 'status', 'start', 'stop', '_inventory', '_seal', '_probe', '_run', '_run-provider-projection', *sorted(PILOT_ACTIONS), *sorted(WORKSPACE_ACTIONS)])
    parser.add_argument('--root', type=Path, default=DEFAULT)
    parser.add_argument('--bundle', type=Path)
    parser.add_argument('--bundle-sha256')
    parser.add_argument('--wheelhouse', type=Path)
    parser.add_argument('--output', type=Path)
    parser.add_argument('--profile', choices=['installation', 'local-review', 'workspace'], default='installation')
    parser.add_argument('--nativehouse', type=Path)
    parser.add_argument('--selection-sha256')
    parser.add_argument('--request-stdin', action='store_true')
    parser.add_argument('--request-sha256')
    parser.add_argument('--actor-id')
    parser.add_argument('--run-id')
    parser.add_argument('--handoff-id')
    parser.add_argument('--provider-policy-sha256')
    parser.add_argument('--provider-config-sha256')
    parser.add_argument('--component', choices=MANAGED_COMPONENTS)
    parser.add_argument('--route',choices=['live','ready'],default='live')
    parser.add_argument('--runtime-port', type=int, default=8092)
    parser.add_argument('--service-port', type=int, default=8091)
    args = parser.parse_args()
    try:
        request_raw = None
        if args.request_stdin:
            require(args.action in {'workspace-command','workspace-runtime-observation-prepare'},
                    'Standard input is only accepted for workspace commands and Runtime observation review preparation')
            bound = 16384 if args.action == 'workspace-runtime-observation-prepare' else 65536
            request_bytes = sys.stdin.buffer.read(bound+1)
            require(0 < len(request_bytes) <= bound, 'Workspace input exceeds its bound')
            request_raw = request_bytes.decode('utf-8')
        if args.action == 'bundle':
            require(args.wheelhouse and args.output, 'Supply wheelhouse and output')
            result = bundle(args.wheelhouse, args.output, profile_name=args.profile, nativehouse=args.nativehouse)
        elif args.action == 'install':
            require(args.bundle, 'Supply the offline bundle')
            result = install(args.bundle, args.root, args.bundle_sha256, args.runtime_port, args.service_port)
        elif args.action in ('_inventory','_seal'):
            result = inventory(args.root,seal=args.action=='_seal')
        elif args.action == '_probe':
            result = probe_body(args.runtime_port,args.route,args.component)
        elif args.action == '_run':
            require(args.component, 'Supply component')
            result = supervise(args.root, args.component)
        elif args.action == '_run-provider-projection':
            require(args.selection_sha256 is not None,
                    'Supply the reviewed provider projection selection pin')
            result = supervise(args.root, PROVIDER_PROJECTION, args.selection_sha256)
        else:
            root = private(args.root)
            with (root/'operation.lock').open('a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                if args.action == 'workspace-software-upgrade':
                    require(args.bundle and args.bundle_sha256, 'Supply the exact supported workspace upgrade bundle and digest')
                    result = workspace_software_upgrade(args.bundle,root,args.bundle_sha256)
                elif args.action in WORKSPACE_ACTIONS:
                    require(args.action == 'workspace-provider-authority-prepare'
                            or args.actor_id is None and args.run_id is None and args.handoff_id is None,
                            'Actor, handoff and Run are accepted only while preparing provider authority')
                    require(args.action in {'workspace-provider-admit-once','workspace-provider-resume-admission-once'}
                            or args.provider_policy_sha256 is None,
                            'Requester policy pin is accepted only for provider admission')
                    require(args.action in {'workspace-provider-pull-once',
                                            'workspace-provider-pull-references-once'}
                            or args.provider_config_sha256 is None,
                            'Provider pull configuration pin is accepted only for provider pull')
                    result = workspace_action(root, args.action, request_raw, args.request_sha256,
                                              args.selection_sha256, actor_id=args.actor_id, run_id=args.run_id,
                                              handoff_id=args.handoff_id,
                                              requester_policy_sha256=args.provider_policy_sha256,
                                              provider_config_sha256=args.provider_config_sha256)
                elif args.action in PILOT_ACTIONS:
                    require(args.selection_sha256 is not None, 'Supply the reviewed pilot selection pin')
                    result = pilot_action(root, args.action, args.selection_sha256)
                else:
                    if args.action == 'start' and config(root)['mode'] == 'local_review':
                        require(args.selection_sha256 is not None, 'Supply the reviewed pilot selection pin')
                        pilot_inputs(root, args.selection_sha256)
                    result = {'doctor': doctor, 'status': doctor, 'start': start, 'stop': stop}[args.action](root)
        print(json.dumps(result, sort_keys=True));return (result['exit_code'] or (0 if result['shutdown']=='graceful' else 2)) if args.action=='_run' else 0
    except (InstallError, OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError, zipfile.BadZipFile) as exc:
        message = str(exc) if isinstance(exc, InstallError) else 'Mac setup rejected; check prerequisites, private configuration and installation logs.'
        print(json.dumps({'ok': False, 'error': message}));return 2


if __name__ == '__main__':
    raise SystemExit(main())
