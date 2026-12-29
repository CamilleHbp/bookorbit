"""One scheduled check, followed by at most one batch of paired jobs."""
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time
from urllib.parse import urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request

from browser import Browser

ROOT = Path(__file__).resolve().parent
SITE = 'https://www.scribblehub.com'
KEY = 'BookOrbit ScribbleHub'


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class SignInRequired(Exception):
    pass


def keychain():
    from keyring.backends.macOS import Keyring
    return Keyring()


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
    from signed_browser import SignInWindow
    from playwright.sync_api import sync_playwright
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=False, executable_path=
            '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser')
        context = browser.new_context()
        page = context.new_page()
        page.goto(SITE + '/login/', wait_until='domcontentloaded')
        while not page.is_closed():
            cookies = [c for c in context.cookies(SITE) if c['name'].startswith('wordpress_logged_in_')
                       and c['domain'].lstrip('.') in ('scribblehub.com', 'www.scribblehub.com')]
            if cookies:
                keychain().set_password(KEY, 'session', json.dumps(cookies))
                (ROOT / 'paused').unlink(missing_ok=True)
                (ROOT / 'retry-after').unlink(missing_ok=True)
                print('Signed in. Keep this window open while pending updates finish.', flush=True)
                with (ROOT / 'worker.lock').open('a') as lock:
                    fcntl.flock(lock, fcntl.LOCK_EX)
                    batch(SignInWindow(page))
                print('Finished checking for pending updates.')
                return
            page.wait_for_timeout(1000)
    raise SignInRequired()


def session():
    value = keychain().get_password(KEY, 'session')
    cookies = json.loads(value or '[]')
    if not cookies or any(0 < c['expires'] <= time.time() for c in cookies):
        raise SignInRequired()
    return [{k: c[k] for k in ('name', 'value', 'path', 'domain', 'secure')} for c in cookies]


def fetch(browser, task, cookies):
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
    elif kind == 'series':
        request.update(cookies=cookies)
    solution = browser.call(request)['solution']
    final = urlsplit(solution['url'])
    if solution['status'] != 200 or final.scheme != 'https' or final.netloc != 'www.scribblehub.com' or not re.fullmatch(paths[kind], final.path):
        raise RuntimeError('Website response unavailable')
    page = BeautifulSoup(solution['response'], 'html.parser')
    if kind != 'contents' and cookies and not page.select_one('a[href*="logout"], .logged-in, #wpadminbar, a[href*="/profile/"][class*="user"], .loggedin, .user_panel'):
        raise SignInRequired()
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
    if len(content.encode()) > 16*1024*1024 or any(c['value'] in content for c in cookies):
        raise RuntimeError('Invalid page')
    return content


def download(browser, lease, cookies):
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
                content = fetch(browser, task, cookies)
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
    cookies = session() if availability.get("signIn", True) or not isinstance(browser, Browser) else []
    try:
        browser.start()
        for _ in range(50):
            browser.reset()
            job = api('check', start=True)
            if job['state'] != 'claimed':
                return
            download(browser, job['lease'], cookies)
            if api('check', start=False)['state'] != 'pending':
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
        try:
            sign_in()
        except SignInRequired:
            (ROOT / 'paused').write_text('Check the ScribbleHub session.')
            sys.exit('Could not confirm access. Updates are paused until the next sign-in.')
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
