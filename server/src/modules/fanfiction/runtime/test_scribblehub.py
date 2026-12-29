import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from bs4 import BeautifulSoup
from scribblehub import LocalTransport, ordered_links, PolicyError


def links(rows):
    return BeautifulSoup(''.join(f'<li {attr}><a href="/chapter/{key}/">{key}</a></li>'
                                 for key, attr in rows), 'html.parser').select('a')


class ScribbleTest(unittest.TestCase):
    def test_numeric_not_title_or_id_order(self):
        rows = [(9, 'order=10'), (5, 'order=2'), (7, 'order=1')]
        self.assertEqual([a.text for a in ordered_links(links(rows), ['7', '5'])], ['7', '5', '9'])

    def test_reversed_and_unchanged(self):
        for sequence in ('321', '123'):
            result = ordered_links(links([(x, '') for x in sequence]), ['1', '2'])
            self.assertEqual([a.text for a in result], list('123'))

    def test_ambiguous_or_reduced(self):
        for rows in [[(1, '')], [(1, ''), (1, '')], [(1, 'order=2'), (2, 'order=2')],
                     [(1, 'order=2'), (2, '')], [(2, 'order=1'), (1, 'order=2')]]:
            with self.assertRaises(PolicyError):
                ordered_links(links(rows), ['1', '2'])

    def test_local_scope_and_content(self):
        base = 'https://www.scribblehub.com'
        local = LocalTransport(base + '/series/123/work/')
        for method, url in [('GET', base + '/series/124/work/'), ('POST', base + '/login/'),
                            ('GET', 'https://example.com/series/123/work/')]:
            with self.assertRaises(PolicyError):
                local.request(method, url)
        with tempfile.TemporaryDirectory() as directory:
            cwd = os.getcwd()
            try:
                os.chdir(directory)
                with patch('scribblehub.uuid.uuid4') as key:
                    key.return_value.hex = 'abc'
                    Path('abc.reply').write_bytes(b'<div id="chp_raw">Text</div>')
                    self.assertEqual(local.request('GET', base + '/read/123-work/chapter/4/')[0], 200)
                    self.assertEqual(os.listdir(), [])
            finally:
                os.chdir(cwd)

    def test_pinned_adapter_appends_once_through_file_relay(self):
        import json
        import shutil
        from zipfile import ZipFile
        from fanficfare_wrapper import execute_request
        from safe_transport import SafeTransport
        from chapter_locks import chapters

        base = 'https://www.scribblehub.com'
        url = base + '/series/123/story/'
        count = 2

        def page(kind, path):
            if kind == 'series':
                return f"""<link rel="canonical" href="{url}"><div class="fic_title">Story</div>
                <span class="auth_name_fic">Writer</span><div class="author"><div property="author"><span property="name"><a href="{base}/profile/1/author/">Writer</a></span></div></div>
                <span title="Last updated: Jan 15, 2024 01:00 AM">Active</span>
                <div class="fic_image"><img src="https://cdn.scribblehub.com/cover.jpg"></div><span class="fic_date_pub">Jan 14, 2024</span>"""
            if kind == 'contents':
                return ''.join(f'<li order="{i}"><a class="toc_a" href="{base}/read/123-story/chapter/{i}/">Chapter {i}</a></li>'
                               for i in range(count, 0, -1))
            return f'<div id="chp_raw"><p>Body of the chapter at {path}.</p></div>'

        def direct(_, method, link, *args, **kwargs):
            kind = 'series' if link == url else 'contents' if method == 'POST' else 'chapter'
            return 200, page(kind, link).encode(), link

        def answer(_):
            task = json.loads(Path('pending.json').read_text())
            self.assertEqual(set(task), {'kind', 'id', 'work', 'path'})
            Path(task['id'] + '.reply').write_text(page(task['kind'], task['path']))

        with tempfile.TemporaryDirectory() as directory:
            cwd = os.getcwd()
            try:
                os.chdir(directory)
                with patch.object(SafeTransport, 'request', direct):
                    execute_request({'operation': 'download', 'url': url, 'configuration': '[www.scribblehub.com]\ninclude_images:false'})
                shutil.move('output.epub', 'input.epub')
                count = 3
                with patch('scribblehub.time.sleep', answer):
                    for _ in range(2):
                        result = execute_request({'operation': 'update', 'url': url, 'localScribble': True,
                                                  'configuration': '[www.scribblehub.com]\ninclude_images:false', 'preserveInstalledEdition': True})
                        self.assertEqual(result['cookies'], [])
                        if result['result']['output'] == 'output.epub':
                            shutil.move('output.epub', 'input.epub')
                        with ZipFile('input.epub') as archive:
                            self.assertEqual([link.split('/')[-2] for link, _ in chapters(archive)[2]], ['1', '2', '3'])
            finally:
                os.chdir(cwd)
