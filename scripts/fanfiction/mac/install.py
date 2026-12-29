"""Install or refresh the private Mac worker and print the server pairing record."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import secrets
import shutil
import subprocess
import sys
import uuid

LABEL = 'studio.bookorbit.scribble'
BASE = Path.home() / 'Library/Application Support/BookOrbit/ScribbleHub'
HERE = Path(__file__).resolve().parent
PLIST = Path.home() / 'Library/LaunchAgents' / (LABEL + '.plist')


def install():
    parser = argparse.ArgumentParser()
    parser.add_argument('server')
    parser.add_argument('user', type=int)
    parser.add_argument('library', type=int)
    parser.add_argument('token_version', type=int)
    parser.add_argument('--reuse-flaresolverr', action='store_true')
    parser.add_argument('--enable', action='store_true')
    args = parser.parse_args()
    if sys.platform != 'darwin' or not re.fullmatch(r'https://[a-zA-Z0-9.-]+', args.server):
        parser.error('Use a Mac and the HTTPS origin of your BookOrbit server')
    os.umask(0o077)
    BASE.mkdir(parents=True, exist_ok=True)
    BASE.chmod(0o700)
    origin = BASE / 'server'
    if origin.exists() and origin.read_text() != args.server:
        parser.error('Unpair the previous server first')
    origin.write_text(args.server)
    if args.reuse_flaresolverr:
        (BASE / 'existing-container').write_text('flaresolverr')
    for name in ('worker.py', 'browser.py', 'gateway.py', 'signed_browser.py', 'Sign in.command'):
        shutil.copy2(HERE / name, BASE / name)
    for name, value in [('device', uuid.uuid4().hex), ('pair', secrets.token_hex(32))]:
        path = BASE / name
        if not path.exists():
            with path.open('x') as out:
                out.write(value)
        path.chmod(0o600)
    python = BASE / 'venv/bin/python'
    if not python.exists():
        subprocess.run(['uv', 'venv', '--python', '3.13', str(BASE/'venv')], check=True)
    subprocess.run(['uv', 'pip', 'install', '--python', str(python), '-r', str(HERE/'requirements.txt')], check=True)
    extension = BASE / 'Zen'
    extension.mkdir(exist_ok=True)
    for name in ('manifest.json', 'background.js', 'wake.js'):
        shutil.copy2(HERE / 'zen' / name, extension / name)
    launcher = BASE / 'native-host'
    launcher.write_text("""#!/bin/sh
set -eu
cd "$(dirname "$0")"
exec ./venv/bin/python -E -s -B signed_browser.py "$@"
""")
    launcher.chmod(0o700)
    hosts = Path.home() / 'Library/Application Support/Mozilla/NativeMessagingHosts'
    hosts.mkdir(parents=True, exist_ok=True)
    host = hosts / (LABEL + '.json')
    config = dict(name=LABEL, description='BookOrbit ScribbleHub', type='stdio', path=str(launcher),
                  allowed_extensions=['scribblehub@bookorbit.local'])
    if host.exists() and json.loads(host.read_text()).get('path') != str(launcher):
        parser.error('Another installation owns the native host')
    host.write_text(json.dumps(config))
    record = dict(userId=args.user, libraryId=args.library, tokenVersion=args.token_version,
                  digest=hashlib.sha256((BASE/'pair').read_bytes()).hexdigest())
    (BASE/'scribble-device.json').write_text(json.dumps(record))
    PLIST.parent.mkdir(exist_ok=True, parents=True)
    with PLIST.open('wb') as out:
        plistlib.dump(dict(Label=LABEL, ProgramArguments=[str(python), '-E', '-s', str(BASE/'worker.py')],
                           EnvironmentVariables={'PATH': '/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin'},
                           WorkingDirectory=str(BASE), StandardErrorPath=str(BASE/'status.log'),
                           RunAtLoad=True, StartInterval=60, ExitTimeOut=150, ProcessType='Background'), out)
    if args.enable:
        domain = 'gui/' + str(os.getuid())
        if subprocess.run(['launchctl', 'print', domain+'/'+LABEL], capture_output=True).returncode:
            subprocess.run(['launchctl', 'bootstrap', domain, str(PLIST)], check=True)
    print(BASE / 'Sign in.command')


if __name__ == '__main__':
    install()
