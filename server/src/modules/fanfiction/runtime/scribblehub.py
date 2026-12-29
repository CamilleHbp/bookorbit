"""ScribbleHub listing integrity and the paired, content-only transport."""
import json
import re
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit
from zipfile import ZipFile

from chapter_locks import chapters
from safe_transport import (SafeTransport, PolicyError, MAX_RESPONSE_BYTES,
                            DownloadLimitError, validate_url)


def chapter_id(url):
    path = urlsplit(url).path
    match = re.search(r'/chapter/(\d+)/?$', path)
    return match.group(1) if match else path.rstrip('/')


def invalid_order():
    raise PolicyError('Check the ScribbleHub chapter list', code='source_chapter_reduction')


def ordered_links(links, previous):
    identifiers = [chapter_id(link['href']) for link in links]
    if not identifiers or len(set(identifiers)) != len(identifiers):
        invalid_order()
    values = [link.parent.get('order') for link in links]
    if any(v is not None for v in values):
        if not all(re.fullmatch(r'[0-9]{1,15}', v or '') for v in values):
            invalid_order()
        ranks = list(map(int, values))
        if len(set(ranks)) != len(ranks):
            invalid_order()
        links = [link for _, link in sorted(zip(ranks, links))]
    elif previous:
        known = set(previous)
        seen = [key for key in identifiers if key in known]
        if len(previous) < 2 and identifiers != previous:
            invalid_order()
        if seen == previous[::-1]:
            links = links[::-1]
    if previous:
        known = set(previous)
        if [chapter_id(a['href']) for a in links if chapter_id(a['href']) in known] != previous:
            invalid_order()
    return links


def protect_listing(adapter, updating):
    if adapter.getSiteDomain() != 'www.scribblehub.com':
        return
    original = adapter.post_request

    def post(url, parameters, *args, **kwargs):
        data = original(url, parameters, *args, **kwargs)
        if not isinstance(parameters, dict) or parameters.get('action') != 'wi_getreleases_pagination':
            return data
        links = adapter.make_soup(data).select('a.toc_a')
        if any(not link.get('href') for link in links):
            invalid_order()
        if not links:
            raise PolicyError('Missing chapter list', code='source_browser_verification')
        previous = []
        if updating:
            with ZipFile('input.epub') as archive:
                _, _, entries = chapters(archive, metadata_only=True)
                previous = [chapter_id(url) for url, _ in entries if '/chapter/' in url]
            if not previous and not all(link.parent.has_attr('order') for link in links):
                invalid_order()
        # The pinned adapter consumes only the anchors, in response order.
        return ''.join(str(a) for a in ordered_links(links, previous))

    adapter.post_request = post


class LocalTransport(SafeTransport):
    def __init__(self, url, **kwargs):
        super().__init__(**kwargs)
        self.work = re.fullmatch(r'https://(?:www\.)?scribblehub\.com/series/(\d+)/[^/?#]*/?', url)
        if not self.work:
            raise PolicyError('Unsupported local work')

    def request(self, method, url, parameters=None, headers=None):
        if any(k.lower() == 'accept' and v.startswith('image/') for k, v in (headers or {}).items()):
            return super().request(method, url, parameters, headers)
        parsed, host = validate_url(url)
        work = self.work.group(1)
        if host not in ('www.scribblehub.com', 'scribblehub.com') or parsed.query or parsed.fragment:
            raise PolicyError('Unexpected local destination')
        if method == 'POST' and parsed.path == '/wp-admin/admin-ajax.php' and isinstance(parameters, dict) and (
                parameters.get('action') == 'wi_getreleases_pagination' and str(parameters.get('mypostid')) == work):
            task = 'contents'
        elif method == 'GET' and re.fullmatch(rf'/series/{work}/[^/]+/', parsed.path):
            task = 'series'
        elif method == 'GET' and re.fullmatch(rf'/series/{work}/[^/]+/stats/', parsed.path):
            task = 'stats'
        elif method == 'GET' and re.fullmatch(rf'/read/{work}-[^/]+/chapter/\d+/?', parsed.path):
            task = 'chapter'
        else:
            raise PolicyError('Unexpected local request')
        if self.remaining_requests <= 0:
            raise DownloadLimitError('Too many requests')
        self.remaining_requests -= 1
        self.report_activity('website')
        key = uuid.uuid4().hex
        pending = Path('pending.tmp')
        pending.write_text(json.dumps(dict(id=key, kind=task, path=parsed.path, work=work)))
        pending.replace('pending.json')
        response = Path(key + '.reply')
        until = min(self.deadline, time.monotonic() + 105)
        while time.monotonic() < until:
            if response.exists():
                Path('pending.json').unlink(missing_ok=True)
                data = response.read_bytes()
                response.unlink()
                if not data:
                    raise PolicyError('Local session needs attention', code='source_browser_verification')
                if len(data) > MAX_RESPONSE_BYTES:
                    raise DownloadLimitError('Local response too large')
                if task == 'chapter' and b'chp_raw' not in data:
                    raise PolicyError('Missing chapter body', code='source_browser_verification')
                return 200, data, url
            time.sleep(0.25)
        raise PolicyError('Local worker disconnected', code='source_browser_unavailable')
