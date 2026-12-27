"""Read modification dates explicitly associated with a source chapter."""

import json
import re
from datetime import datetime
from urllib.parse import urlsplit

from bs4 import BeautifulSoup
from append_epub import source_identity

MARKER = re.compile(r'<!-- bookorbit:source-modified:[^>]* -->')


def chapter_date_targets(links):
    # Fiction.live range endpoints return post arrays, not chapter edit dates.
    # An unchanged URL can use the installed body. New and resized ranges
    # still miss the exact URL map and are fetched normally.
    return {source_identity(url) for url in links if not re.fullmatch(
        r'https://fiction\.live/api/anonkun/(?:chapters/[\w-]+/\d+/\d+|route/[\w-]+/chapters)/?', url)}


def page_identity(url):
    return urlsplit(source_identity(url))._replace(fragment='').geturl().rstrip('/')


def chapter_edit_date(content, expected, final):
    if page_identity(expected) != page_identity(final):
        return None
    soup = BeautifulSoup(content, 'html.parser')
    if urlsplit(final).hostname in ('royalroad.com', 'www.royalroad.com'):
        for stamp in soup.select('[data-rr-tooltip-trigger] time[unixtime]'):
            label = stamp.parent.parent.select_one('[data-rr-tooltip-content]')
            if label and label.get_text(' ', strip=True) == 'Edited At' and re.fullmatch(r'[0-9]{10}', stamp['unixtime']):
                return int(stamp['unixtime'])
        return None
    for script in soup.select('script[type="application/ld+json"]'):
        try:
            document = json.loads(script.string or '')
        except ValueError:
            continue
        entries = document if isinstance(document, list) else document.get('@graph', [document]) if isinstance(document, dict) else []
        if not isinstance(entries, list):
            continue
        for item in entries:
            if (isinstance(item, dict) and item.get('@type') in ('Chapter', 'https://schema.org/Chapter')
                    and isinstance(item.get('url'), str) and page_identity(item['url']) == page_identity(expected)):
                modified = iso_date(item.get('dateModified'))
                if modified is not None:
                    return modified
    canonical = soup.select_one('meta[property="og:url"][content]')
    article = soup.select_one('meta[property="og:type"][content="article"]')
    modified = soup.select_one('meta[property="article:modified_time"][content]')
    if canonical and article and modified and page_identity(canonical['content']) == page_identity(expected):
        return iso_date(modified['content'])
    return None


def iso_date(text):
    if not isinstance(text, str):
        return None
    try:
        value = datetime.fromisoformat(text)
        if value.tzinfo is not None:
            seconds = int(value.timestamp())
            return seconds if 1000000000 <= seconds < 10000000000 else None
    except (ValueError, OverflowError):
        pass
    return None



def install_chapter_edit_dates(adapter, watched):
    original = adapter.getChapterTextNum
    configuration = adapter.configuration

    def chapter(url, index):
        if watched is not None and source_identity(url) not in watched:
            return original(url, index)
        configuration.chapter_date_url = url
        configuration.chapter_modified_at = None
        try:
            html = original(url, index)
            modified = configuration.chapter_modified_at
        finally:
            configuration.chapter_date_url = None
            configuration.chapter_modified_at = None
        if not isinstance(html, str):
            return html
        # The checkpoint retains this marker when a download resumes.
        html = MARKER.sub('', html)
        return f'<!-- bookorbit:source-modified:{modified} -->' + html if modified else html

    adapter.getChapterTextNum = chapter
