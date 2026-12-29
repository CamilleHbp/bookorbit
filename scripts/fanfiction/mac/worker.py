"""One scheduled check, followed by at most one batch of paired jobs."""
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess
import sys
import time
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

from browser import Browser

ROOT = Path(__file__).resolve().parent
SITE = 'https://www.scribblehub.com'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class SignInRequired(Exception):
    pass


def api(endpoint, **payload):
    url = (ROOT / 'server').read_text().strip()
    if not re.fullmatch(r'https://[a-zA-Z0-9.-]+', url):
        raise ValueError('Invalid server')
    request = Request(url + '/api/v1/fanfiction/scribble-device/' + endpoint,
                      data=json.dumps(payload, ensure_ascii=False).encode(),
                      headers={'User-Agent': 'BookOrbit/1.0 (macOS; ScribbleHub updater)',
                               'Authorization': 'Bearer ' + (ROOT / 'pair').read_text().strip(),
                               'Content-Type': 'application/json'})
    with build_opener(NoRedirect()).open(request, timeout=20) as reply:
        return json.loads(reply.read(16384))


def sign_in():
    subprocess.run(['/usr/bin/open', '-a', 'Zen', SITE + '/login/'], check=True)
    print('Sign in to ScribbleHub in Zen, then click the BookOrbit ScribbleHub extension.')
    if not (ROOT / 'zen-installed').exists():
        print('In Zen, open about:debugging#/runtime/this-firefox and choose Load Temporary Add-on.')
        print('Select', ROOT / 'Zen/manifest.json')
        subprocess.run(['/usr/bin/open', '-R', str(ROOT / 'Zen/manifest.json')], check=True)


def request_zen():
    pending = ROOT / 'zen-request'
    if pending.exists():
        if time.time() - pending.stat().st_mtime > 120:
            pending.unlink()
            (ROOT / 'zen-installed').unlink(missing_ok=True)
            raise SignInRequired()
        return
    if not (ROOT / 'zen-installed').exists():
        raise SignInRequired()
    ticket = secrets.token_hex(16)
    pending.write_text(ticket)
    subprocess.run(['/usr/bin/open', '-g', '-a', 'Zen', SITE + '/#bookorbit-' + ticket], check=True)


def fetch(browser, task):
    from bs4 import BeautifulSoup
    work, path, kind = task['work'], task['path'], task['kind']
    if not re.fullmatch('[0-9]+', work):
        raise ValueError('Invalid work')
    paths = {'stats': rf'/series/{work}/[\w-]+/stats/', 'series': rf'/series/{work}/[\w-]+/', 'contents': '/wp-admin/admin-ajax.php',
             'chapter': rf'/read/{work}-[\w-]+/chapter/[0-9]+/?'}
    if not re.fullmatch(paths[kind], path):
        raise ValueError('Invalid path')
    request = dict(cmd='request.get', session=browser.session, url=SITE+path, maxTimeout=60000, disableMedia=True)
    if kind == 'contents':
        request.update(cmd='request.post', postData='action=wi_getreleases_pagination&pagenum=-1&mypostid='+work)
    solution = browser.call(request)['solution']
    final = urlsplit(solution['url'])
    if solution['status'] != 200 or final.scheme != 'https' or final.netloc != 'www.scribblehub.com' or not re.fullmatch(paths[kind], final.path):
        raise RuntimeError('Website response unavailable')
    page = BeautifulSoup(solution['response'], 'html.parser')
    for element in page.select('script,form,iframe,style,nav,header,footer,input,button,object,embed'):
        element.decompose()
    if kind == 'contents':
        links = page.select('a.toc_a[href]')
        if not links:
            raise RuntimeError('Missing contents')
        parts = []
        for a in links:
            rank = a.parent.get('order')
            row = page.new_tag('li')
            if rank is not None:
                row['order'] = rank
            row.append(a)
            parts.append(str(row))
        content = ''.join(parts)
    elif kind == 'stats':
        content = str(page.select_one('table.table_pro_overview') or '<table></table>')
    elif kind == 'chapter':
        chapter = page.select_one('#chp_raw')
        if not chapter or not chapter.get_text(strip=True):
            raise RuntimeError('Missing text')
        content = str(chapter)
    else:
        if not page.select_one('.fic_title'):
            raise RuntimeError('Missing title')
        fields = page.select('link[rel=canonical], .fic_title, .auth_name_fic, div.author, .wi_fic_desc, '
                             '.wi_fic_showtags_inner, a.fic_genre, ul.ul_rate_expand, span[title^=Last], .fic_image, .fic_date_pub')
        content = ''.join(str(item) for item in fields)
    if len(content.encode()) > 16*1024*1024:
        raise RuntimeError('Invalid page')
    return content


def download(browser, lease):
    previous = None
    deadline = time.monotonic() + 7500
    while time.monotonic() < deadline:
        reply = api('exchange', lease=lease)
        if reply['state'] == 'done':
            return
        if reply['state'] == 'fetch' and reply['task']['id'] != previous:
            task = reply['task']
            previous = task['id']
            try:
                content = fetch(browser, task)
            except Exception as error:
                api('exchange', lease=lease, id=previous, html='')
                raise SignInRequired() from error
            api('exchange', lease=lease, id=previous, html=content)
            time.sleep(3)
        else:
            time.sleep(1.5)


def batch(browser):
    browser.cleanup()
    paused = ROOT / 'paused'
    if paused.exists():
        return
    availability = api('check', start=False)
    if availability['state'] != 'pending':
        return
    if isinstance(browser, Browser) and availability.get('signIn', True):
        request_zen()
        return
    try:
        browser.start()
        for _ in range(50):
            browser.reset()
            job = api('check', start=True)
            if job['state'] != 'claimed':
                return
            download(browser, job['lease'])
            next_job = api('check', start=False)
            if next_job['state'] != 'pending' or (isinstance(browser, Browser) and next_job.get('signIn', True)):
                return
    finally:
        browser.cleanup()


def stop(*_):
    raise SystemExit(0)


def main():
    os.umask(0o077)
    for event in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(event, stop)
    if sys.argv[1:] == ['login']:
        sign_in()
        return
    with (ROOT / 'worker.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        cooldown = ROOT / 'retry-after'
        if cooldown.exists() and float(cooldown.read_text()) > time.time():
            return
        try:
            batch(Browser(ROOT))
            cooldown.unlink(missing_ok=True)
        except SignInRequired:
            (ROOT / 'paused').write_text('Sign in to ScribbleHub on this Mac.')
            print('Sign in to ScribbleHub on this Mac.', file=sys.stderr)
            subprocess.run(['/usr/bin/osascript', '-e',
                            'display notification "Open ScribbleHub Sign in to resume updates." with title "BookOrbit"'],
                           timeout=10, check=False)
        except Exception as error:
            cooldown.write_text(str(time.time()+900))
            print('Update deferred:', type(error).__name__, file=sys.stderr)


if __name__ == '__main__':
    main()
