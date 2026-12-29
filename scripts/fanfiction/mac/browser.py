"""Batch-scoped Docker resources. Use an opted-in loopback container or a private browser."""
import json
import os
from pathlib import Path
import subprocess
import time
import uuid

IMAGE = 'ghcr.io/flaresolverr/flaresolverr@sha256:c80ae007ce2ccdcd217a12426e4f039ef763ff90738c808d38810c3e59323767'
LABEL = 'studio.bookorbit.scribble.device='
DOCKER = '/usr/local/bin/docker'
CALL = """import sys,urllib.request
data=sys.stdin.buffer.read()
url='http://127.0.0.1:8191/'
req=urllib.request.Request(url+'v1',data,{'Content-Type':'application/json'}) if data else url
try: response=urllib.request.urlopen(req,timeout=82)
except urllib.error.HTTPError as error: response=error
with response:
    sys.stdout.buffer.write(response.read(20000000))
"""


def docker(*args, data=None, timeout=30):
    env = {**os.environ, 'DOCKER_CONTEXT': 'desktop-linux'}
    result = subprocess.run([DOCKER, *args], input=data, capture_output=True, timeout=timeout, env=env)
    if result.returncode:
        raise RuntimeError('Docker operation failed')
    return result.stdout.decode().strip()


def status():
    return json.loads(docker('desktop', 'status', '--format', 'json'))


def stop_owned(label):
    for kind in ('container', 'network'):
        ids = docker(kind, 'ls', '-aq' if kind == 'container' else '-q', '--filter', 'label='+label).split()
        for resource in ids:
            if kind == 'container':
                docker('container', 'rm', '-f', resource)
            else:
                docker('network', 'rm', resource)


class Browser:
    def __init__(self, directory):
        self.directory = directory
        self.label = LABEL + (directory / 'device').read_text().strip()
        self.marker = directory / 'active.json'
        self.name = 'bookorbit-' + uuid.uuid4().hex[:12]
        self.session = None
        self.shared = directory / 'existing-container'
        self.borrowed = directory / 'borrowed'
        self.gateway = self.name + '-gateway'

    def cleanup(self):
        if not self.marker.exists():
            return
        state = status()
        if state['Status'].lower() == 'running':
            if self.borrowed.exists():
                container_id = self.borrowed.read_text()
                if container_id and docker('ps', '-q', '--filter', 'id='+container_id):
                    docker('stop', '--time', '12', container_id)
                self.borrowed.unlink()
            stop_owned(self.label)
            owned = self.marker.read_text()
            if owned and owned == state.get('SessionID') and not docker('ps', '-q'):
                if status().get('SessionID') == owned and not docker('ps', '-q'):
                    docker('desktop', 'stop', timeout=120)
        elif state['Status'].lower() != 'stopped':
            raise RuntimeError('Docker Desktop changing state')
        self.marker.unlink(missing_ok=True)

    def start(self):
        self.cleanup()
        state = status()['Status'].lower()
        self.marker.write_text('')
        if state == 'stopped':
            docker('desktop', 'start', timeout=180)
            self.marker.write_text(status().get('SessionID') or '')
        elif state != 'running':
            raise RuntimeError('Docker is not ready')
        stop_owned(self.label)
        network = self.name + '-private'
        gateway = self.name + '-gateway'
        if not self.shared.exists():
            docker('network', 'create', '--internal', '--label', self.label, network)
        options = ['--rm', '-d', '--label', self.label, '--log-driver', 'none',
                   '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges']
        docker('run', *options, '--name', gateway, '--memory', '128m', '--pids-limit', '96',
               '--entrypoint', 'python', IMAGE, '-c', Path(__file__).with_name('gateway.py').read_text(), timeout=180)
        if self.shared.exists():
            name = self.shared.read_text().strip()
            if name != 'flaresolverr':
                raise RuntimeError('Invalid existing container')
            info = json.loads(docker('inspect', '--type', 'container', name))[0]
            bindings = info['HostConfig']['PortBindings'] or {}
            env = dict(item.split('=', 1) for item in info['Config']['Env'] if '=' in item)
            if (info['Image'] != IMAGE.split('@')[1] or info['HostConfig']['NetworkMode'] != 'bridge'
                    or info['HostConfig']['AutoRemove'] or env.get('LOG_HTML', 'false').lower() != 'false'
                    or env.get('LOG_LEVEL', 'info').lower() == 'debug'
                    or any(port['HostIp'] != '127.0.0.1' for ports in bindings.values() for port in ports)):
                raise RuntimeError('Existing FlareSolverr settings changed')
            self.gateway = docker('inspect', '--format', '{{.NetworkSettings.Networks.bridge.IPAddress}}', gateway)
            self.name = info['Id']
            self.borrowed.write_text(self.name)
            if not info['State']['Running']:
                docker('start', self.name)
        else:
            docker('network', 'connect', network, gateway)
            docker('run', *options, '--name', self.name, '--network', network, '--shm-size', '256m',
                   '--memory', '3g', '--cpus', '2', '--pids-limit', '512', '-e', 'LOG_HTML=false',
                   '-e', 'LOG_LEVEL=warning', IMAGE)
        for _ in range(30):
            try:
                self.call(None)
                return
            except (RuntimeError, ValueError):
                time.sleep(1)
        raise RuntimeError('Browser readiness timed out')

    def call(self, payload):
        data = json.dumps(payload).encode() if payload else b''
        reply = json.loads(docker('exec', '-i', self.name, 'python', '-c', CALL, data=data, timeout=90))
        if payload and reply.get('status') != 'ok':
            raise RuntimeError('Verification timed out' if 'timeout' in str(reply.get('message')).lower() else 'Browser rejected request')
        return reply

    def reset(self):
        if self.session:
            self.call(dict(cmd='sessions.destroy', session=self.session))
        self.session = uuid.uuid4().hex
        self.call(dict(cmd='sessions.create', session=self.session,
                       proxy={'url': 'http://' + self.gateway + ':8181'}))
