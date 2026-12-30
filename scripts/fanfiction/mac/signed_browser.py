"""Zen native messaging. Only the extension installed for this device can connect."""
import fcntl
import json
import os
from pathlib import Path
import select
import struct
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parent
VERIFY = 'Finish verification in Zen to resume ScribbleHub updates.'


def read_exact(size):
    deadline = time.monotonic() + 85
    data = bytearray()
    while len(data) < size:
        if not select.select([sys.stdin], [], [], max(0, deadline - time.monotonic()))[0]:
            raise TimeoutError()
        chunk = os.read(sys.stdin.fileno(), min(size-len(data), 65536))
        if not chunk:
            raise EOFError()
        data.extend(chunk)
    return data


def receive():
    size, = struct.unpack('=I', read_exact(4))
    if not 0 < size <= 20*1024*1024:
        raise ValueError('Invalid message size')
    message = json.loads(read_exact(size))
    if not isinstance(message, dict):
        raise ValueError('Expected object')
    return message


def send(**message):
    data = json.dumps(message).encode()
    sys.stdout.buffer.write(struct.pack('=I', len(data)) + data)
    sys.stdout.buffer.flush()


class Zen:
    session = None

    verification = False

    def response(self):
        message = receive()
        self.verification = message.get('state') == 'paused' and message.get('verification') is True
        return message

    def start(self):
        send(state='start')
        if self.response().get('state') != 'ready':
            raise PermissionError('Sign in to ScribbleHub')

    def cleanup(self):
        pass

    def reset(self):
        pass

    def call(self, request):
        send(state='page', url=request['url'], post=request.get('postData'))
        response = self.response()
        if response.get('state') != 'content' or response.get('url') != request['url']:
            raise PermissionError('Page unavailable')
        return {'solution': {'status': 200, 'url': request['url'], 'response': response['html']}}


def run():
    import worker
    if len(sys.argv) != 3 or sys.argv[2] != 'scribblehub@bookorbit.local' or Path(sys.argv[1]).name != 'studio.bookorbit.scribble.json':
        raise PermissionError('Invalid extension')
    message = receive()
    with (ROOT / 'worker.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            send(state='busy')
            return
        pending = ROOT / 'zen-request'
        paused = ROOT / 'paused'
        mode = message.get('mode')
        if mode in ('installed', 'startup', 'dismissed'):
            (ROOT / 'zen-installed').touch()
            if paused.exists() and paused.read_text() in (VERIFY, 'Check ScribbleHub in Zen and click the BookOrbit extension.', 'Check the ScribbleHub session.', 'Sign in to ScribbleHub on this Mac.'):
                if mode == 'dismissed':
                    (ROOT / 'retry-after').write_text(str(time.time() + 900))
                paused.unlink()
            send(state='installed')
            return
        if message.get('mode') == 'manual':
            (ROOT / 'paused').unlink(missing_ok=True)
            (ROOT / 'retry-after').unlink(missing_ok=True)
        elif (message.get('mode') != 'scheduled' or not pending.exists() or
              time.time() - pending.stat().st_mtime > 120 or pending.read_text() != message.get('ticket')):
            send(state='expired')
            return
        pending.unlink(missing_ok=True)
        (ROOT / 'zen-installed').touch()
        browser = Zen()
        try:
            worker.batch(browser)
        except (worker.SignInRequired, PermissionError, EOFError, TimeoutError):
            paused.write_text(VERIFY)
            if browser.verification:
                # The browser can select a tab without activating Zen on macOS.
                try:
                    subprocess.run(['/usr/bin/open', '-a', 'Zen'], timeout=5, check=False,
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                except (OSError, subprocess.TimeoutExpired):
                    pass
            fcntl.flock(lock, fcntl.LOCK_UN)
            send(state='paused')
            return
        except Exception:
            (ROOT / 'retry-after').write_text(str(time.time()+900))
            send(state='error')
            return
        send(state='done')


if __name__ == '__main__':
    os.umask(0o077)
    run()
