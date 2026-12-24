import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from controlled_config import merge_configuration, validate_ini
from epub_policy import validate_epub
from fanficfare_wrapper import run, execute_request
from safe_transport import PolicyError


class ConfigurationTest(unittest.TestCase):
    def test_live_activity_is_throttled_keeps_counts_and_resets_between_stages(self):
        from fanficfare_wrapper import ProgressReporter
        events = []
        reporter = ProgressReporter(events.append)
        reporter.total = 10
        with patch('fanficfare_wrapper.time.monotonic', return_value=10):
            reporter.emit({'stage': 'downloading', 'completedChapters': 3, 'totalChapters': 10})
            for _ in range(100):
                reporter.activity('illustrations', 4)
            self.assertEqual(len(events), 1)
        with patch('fanficfare_wrapper.time.monotonic', return_value=12):
            reporter.activity('website', 4)
            self.assertEqual(events[-1], {'stage': 'downloading', 'completedChapters': 3, 'totalChapters': 10, 'activity': 'website', 'currentChapter': 4, 'illustration': 100})
            reporter.emit({'stage': 'validating', 'completedChapters': 10, 'totalChapters': 10})
            self.assertNotIn('activity', events[-1])
            self.assertNotIn('currentChapter', events[-1])

    def test_large_ao3_story_uses_bounded_chapter_requests(self):
        from fanficfare import adapters
        from controlled_config import make_configuration
        from fanficfare_wrapper import install_bounded_otw_chapters
        from safe_transport import ResponseLimitError, SafeTransport
        url = 'https://archiveofourown.org/works/123456'
        adapter = adapters.getAdapter(make_configuration(url, '', SafeTransport()), url)
        first = url + '/chapters/123457'
        adapter.add_chapter('First', first)
        adapter.add_chapter('Second', url + '/chapters/123458')
        install_bounded_otw_chapters(adapter)
        page = '<html><body><div class="preface group"></div><div id="chapters"><div class="userstuff module"><p>First chapter text</p></div></div></body></html>'

        def request(chapter_url):
            if 'view_full_work=true' in chapter_url:
                raise ResponseLimitError('Whole work exceeds the response budget')
            return page
        with patch.object(adapter, 'get_request', side_effect=request) as fetch:
            result = adapter.getChapterTextNum(first, 0)
        self.assertIn('First chapter text', result)
        self.assertEqual(fetch.call_count, 2)
        self.assertIn('view_full_work=true', fetch.call_args_list[0].args[0])
        self.assertNotIn('view_full_work=true', fetch.call_args_list[1].args[0])
        with patch.object(adapter, 'get_request', return_value=page) as fetch:
            adapter.getChapterTextNum(url + '/chapters/123458', 1)
        self.assertEqual(fetch.call_count, 1)
        self.assertNotIn('view_full_work=true', fetch.call_args.args[0])

    def test_small_ao3_story_keeps_one_whole_work_request(self):
        from fanficfare import adapters
        from controlled_config import make_configuration
        from fanficfare_wrapper import install_bounded_otw_chapters
        from safe_transport import SafeTransport
        url = 'https://archiveofourown.org/works/123456'
        adapter = adapters.getAdapter(make_configuration(url, '', SafeTransport()), url)
        first = url + '/chapters/123457'
        adapter.add_chapter('First', first)
        adapter.add_chapter('Second', url + '/chapters/123458')
        install_bounded_otw_chapters(adapter)
        page = '<html><body><div class="preface group"></div><div id="chapter-1"><div class="userstuff module"><p>First chapter text</p></div></div><div id="chapter-2"><div class="userstuff module"><p>Second chapter text</p></div></div></body></html>'
        with patch.object(adapter, 'get_request', return_value=page) as fetch:
            self.assertIn('First chapter text', adapter.getChapterTextNum(first, 0))
            self.assertIn('Second chapter text', adapter.getChapterTextNum(url + '/chapters/123458', 1))
        self.assertEqual(fetch.call_count, 1)
        self.assertIn('view_full_work=true', fetch.call_args.args[0])

    def test_oversized_ao3_chapter_still_fails_at_the_response_limit(self):
        from fanficfare import adapters
        from controlled_config import make_configuration
        from fanficfare_wrapper import install_bounded_otw_chapters
        from safe_transport import ResponseLimitError, SafeTransport
        url = 'https://archiveofourown.org/works/123456'
        adapter = adapters.getAdapter(make_configuration(url, '', SafeTransport()), url)
        first = url + '/chapters/123457'
        adapter.add_chapter('First', first)
        adapter.add_chapter('Second', url + '/chapters/123458')
        install_bounded_otw_chapters(adapter)
        with patch.object(adapter, 'get_request', side_effect=ResponseLimitError('Response budget exceeded')) as fetch:
            with self.assertRaises(ResponseLimitError):
                adapter.getChapterTextNum(first, 0)
        self.assertEqual(fetch.call_count, 2)

    def test_preview_without_a_rulebook_has_no_mapping_version(self):
        from fanficfare.adapters.adapter_test1 import TestSiteAdapter
        with patch.object(TestSiteAdapter, 'getSiteURLPattern', return_value=r'^https?://test1\.com/?\?sid=\d+$'):
            result = execute_request({'operation': 'preview', 'url': 'https://test1.com/?sid=1', 'configuration': ''})
        self.assertTrue(result['ok'])
        preview = result['result']
        self.assertNotIn('labelMappingVersion', preview)
        self.assertGreater(preview['chapterCount'], 0)
        self.assertGreater(preview['pendingLabelCount'], 0)
        self.assertTrue(preview['rawLabels'])
        self.assertEqual(preview['tags'], [])

    def test_matching_survives_download_update_and_refresh(self):
        import xml.etree.ElementTree as ET
        from fanficfare.adapters.adapter_test1 import TestSiteAdapter
        extract = TestSiteAdapter.doExtractChapterUrlsAndMetadata

        def metadata(adapter, get_cover=True):
            extract(adapter, get_cover=get_cover)
            adapter.story.addToList('category', 'Approved fandom')
            adapter.story.addToList('characters', 'Private Character')
            adapter.story.addToList('ships', 'Private Character/Someone')

        policy = {'version': 7, 'rules': [
            {'source': None, 'field': 'fandoms', 'value': 'Approved fandom',
             'targets': [{'field': 'tags', 'name': 'fandom.approved'}]},
        ]}
        original = os.getcwd()
        with tempfile.TemporaryDirectory() as directory, patch.object(TestSiteAdapter, 'getSiteURLPattern', return_value=r'^https?://test1\.com/?\?sid=\d+$'), patch.object(TestSiteAdapter, 'doExtractChapterUrlsAndMetadata', metadata):
            try:
                os.chdir(directory)
                for operation in ['download', 'update', 'refresh']:
                    with self.subTest(operation=operation):
                        result = run({'operation': operation, 'url': 'https://test1.com/?sid=1', 'configuration': '', 'tagMatching': policy})
                        preview = result['preview']
                        self.assertEqual(preview['tags'], ['fandom.approved'])
                        self.assertEqual(preview['labelMappingVersion'], 7)
                        self.assertEqual(preview['categories']['characters'], [])
                        self.assertEqual(preview['categories']['relationships'], [])
                        self.assertTrue(any(label['value'] == 'Private Character' for label in preview['rawLabels']))
                        with ZipFile('output.epub') as archive:
                            opf = next(name for name in archive.namelist() if name.endswith('.opf'))
                            subjects = [node.text for node in ET.fromstring(archive.read(opf)).iter('{http://purl.org/dc/elements/1.1/}subject')]
                            self.assertEqual(subjects, ['fandom.approved'])
                        Path('output.epub').replace('input.epub')
            finally:
                os.chdir(original)

    def test_webp_chapter_images_survive_download_update_and_refresh(self):
        from io import BytesIO
        import posixpath
        import xml.etree.ElementTree as ET
        from PIL import Image
        from fanficfare.adapters.adapter_test1 import TestSiteAdapter
        from safe_transport import SafeTransport
        source = BytesIO()
        Image.new('RGB', (2400, 1800), (50, 120, 180)).save(source, 'PNG')
        fetched = []
        urls = ['https://test1.com/illustration.png', 'https://test1.com/alias.png']

        def chapter(adapter, url):
            markup = '<p>Illustration</p>' + ''.join(f'<img src="{src}"/>' for src in urls)
            return adapter.utf8FromSoup(url, adapter.make_soup(markup))

        def request(_transport, method, url, parameters=None, headers=None):
            self.assertIn(url, urls)
            fetched.append(url)
            return 200, source.getvalue(), url

        original = os.getcwd()
        with tempfile.TemporaryDirectory() as directory, patch.object(TestSiteAdapter, 'getSiteURLPattern', return_value=r'^https?://test1\.com/?\?sid=\d+$'), patch.object(TestSiteAdapter, 'getChapterText', chapter), patch.object(SafeTransport, 'request', request):
            try:
                os.chdir(directory)
                for operation in ['download', 'update', 'refresh']:
                    with self.subTest(operation=operation):
                        run({'operation': operation, 'url': 'https://test1.com/?sid=1', 'configuration': ''})
                        with ZipFile('output.epub') as archive:
                            images = [name for name in archive.namelist() if name.endswith('.webp')]
                            self.assertEqual(len(images), 1)
                            self.assertLessEqual(len(archive.read(images[0])), 256 * 1024)
                            sources = set()
                            for name in archive.namelist():
                                if name.endswith('.xhtml'):
                                    for image in ET.fromstring(archive.read(name)).iter('{http://www.w3.org/1999/xhtml}img'):
                                        path = posixpath.normpath(posixpath.join(posixpath.dirname(name), image.attrib['src']))
                                        self.assertIn(path, images)
                                        sources.add(image.attrib['longdesc'])
                            self.assertEqual(sources, set(urls))
                            opf = next(name for name in archive.namelist() if name.endswith('.opf'))
                            self.assertIn(b'image/webp', archive.read(opf))
                        Path('output.epub').replace('input.epub')
                self.assertCountEqual(fetched, urls * 2)
            finally:
                os.chdir(original)

    def test_source_cover_downloaded_once_and_retained_on_update_and_refresh(self):
        from io import BytesIO
        from PIL import Image
        from fanficfare.adapters.adapter_test1 import TestSiteAdapter
        from safe_transport import SafeTransport
        image_buffer = BytesIO()
        Image.new('LA', (120, 160), (128, 255)).save(image_buffer, 'PNG')
        image = image_buffer.getvalue()
        extract = TestSiteAdapter.doExtractChapterUrlsAndMetadata
        fetched = []

        def metadata(adapter, get_cover=True):
            extract(adapter, get_cover=get_cover)
            if get_cover:
                adapter.setCoverImage(adapter.url, 'https://test1.com/cover.png')

        def request(_transport, method, url, parameters=None, headers=None):
            self.assertEqual(url, 'https://test1.com/cover.png')
            fetched.append(url)
            return 200, image, url

        original = os.getcwd()
        with tempfile.TemporaryDirectory() as directory, patch.object(TestSiteAdapter, 'getSiteURLPattern', return_value=r'^https?://test1\.com/?\?sid=\d+$'), patch.object(TestSiteAdapter, 'doExtractChapterUrlsAndMetadata', metadata), patch.object(SafeTransport, 'request', request):
            try:
                os.chdir(directory)
                payload = {'url': 'https://test1.com/?sid=1', 'configuration': ''}
                run({**payload, 'operation': 'preview'})
                self.assertEqual(fetched, [])
                for operation in ['download', 'update', 'refresh']:
                    with self.subTest(operation=operation):
                        run({**payload, 'operation': operation})
                        with ZipFile('output.epub') as archive:
                            opf = next(name for name in archive.namelist() if name.endswith('.opf'))
                            self.assertIn(b'name="cover"', archive.read(opf))
                            cover = next(name for name in archive.namelist() if name.endswith("/cover.webp"))
                            with Image.open(BytesIO(archive.read(cover))) as embedded:
                                self.assertEqual(embedded.size, (120, 160))
                                self.assertEqual(embedded.format, 'WEBP')
                            self.assertIn(b'image/webp', archive.read(opf))
                        Path('output.epub').replace('input.epub')
                self.assertEqual(len(fetched), 1)
            finally:
                os.chdir(original)

    def test_fictionlive_covers_default_to_enabled_and_respect_profile_settings(self):
        from controlled_config import make_configuration
        from fanficfare.adapters.adapter_fictionlive import FictionLiveAdapter
        from safe_transport import SafeTransport
        url = 'https://fiction.live/stories/Example/17CharacterIDhere/home'
        data = {'t': 'Example', 'cht': 1700000000000, 'rt': 1690000000000,
                'contentRating': 'teen', 'u': [{'n': 'Writer', '_id': 'writer-id'}],
                'i': ['https://example.org/cover.png'], 'nsfwCover': True}
        configuration = make_configuration(url, '', SafeTransport([]))
        self.assertEqual(configuration.getConfig('include_images'), 'true')
        adapter = FictionLiveAdapter(configuration, url)
        with patch.object(adapter, 'setCoverImage') as cover:
            adapter.extract_metadata(data, True)
            cover.assert_called_once_with(adapter.url, data['i'][0])
        configuration = make_configuration(url, '[defaults]\ninclude_images: false\n[fiction.live]\nshow_nsfw_cover_images: false\n', SafeTransport([]))
        self.assertFalse(configuration.getConfig('include_images'))
        adapter = FictionLiveAdapter(configuration, url)
        with patch.object(adapter, 'setCoverImage') as cover:
            adapter.extract_metadata(data, True)
            cover.assert_not_called()

    def test_uses_raw_chapter_and_word_counts_instead_of_formatted_metadata(self):
        from fanficfare.adapters.adapter_test1 import TestSiteAdapter
        original = TestSiteAdapter.getStoryMetadataOnly

        def metadata(adapter, *args, **kwargs):
            story = original(adapter, *args, **kwargs)
            story.setMetadata('numChapters', 1000)
            story.setMetadata('numWords', 123456)
            self.assertEqual(story.getMetadata('numChapters'), '1,000')
            return story

        with patch.object(TestSiteAdapter, 'getSiteURLPattern', return_value=r'^https?://test1\.com/?\?sid=\d+$'), patch.object(TestSiteAdapter, 'getStoryMetadataOnly', metadata):
            preview = run({'operation': 'preview', 'url': 'https://test1.com/?sid=1', 'configuration': '[defaults]\ninclude_images: false\n'})
        self.assertEqual(preview['chapterCount'], 1000)
        self.assertEqual(preview['wordCount'], 123456)

    def test_unknown_or_unbounded_word_counts_are_not_estimated(self):
        from fanficfare_wrapper import metadata_count
        from unittest.mock import Mock
        for value in [None, '', 'unknown', '1.2k', -1, 1.5, True, 2147483648, '9' * 40]:
            with self.subTest(value=value):
                self.assertIsNone(metadata_count(Mock(getMetadataRaw=Mock(return_value=value)), 'numWords', 2147483647))
        self.assertEqual(metadata_count(Mock(getMetadataRaw=Mock(return_value='0')), 'numWords', 2147483647), 0)

    def test_returned_login_cookies_are_separate_from_the_public_preview(self):
        from fanficfare.adapters.adapter_test1 import TestSiteAdapter
        from safe_transport import SafeTransport
        cookie = {'name': 'session', 'value': 'renewed-secret', 'domain': 'test1.com', 'path': '/', 'secure': True, 'hostOnly': True}
        with patch.object(TestSiteAdapter, 'getSiteURLPattern', return_value=r'^https?://test1\.com/?\?sid=\d+$'), patch.object(SafeTransport, 'export_cookies', return_value=[cookie]):
            response = execute_request({'operation': 'preview', 'url': 'https://test1.com/?sid=1', 'configuration': '[defaults]\ninclude_images: false\n'})
        self.assertEqual(response['cookies'], [cookie])
        self.assertNotIn('cookies', response['result'])
        self.assertNotIn('renewed-secret', str(response['result']))

    def test_http_authentication_failures_are_configuration_blocked_instead_of_retried(self):
        from fanficfare.exceptions import HTTPErrorFFF
        from fanficfare_wrapper import failure_code
        for status in [401]:
            self.assertEqual(failure_code(HTTPErrorFFF('https://example.org/private', status, 'secret response')), 'authentication_required')
        self.assertEqual(failure_code(HTTPErrorFFF('https://example.org/private', 403, 'secret response')), 'access_denied')
        for status, code in [(404, 'source_not_found'), (410, 'source_not_found'),
                             (429, 'source_rate_limited'), (500, 'source_unavailable'), (503, 'source_unavailable')]:
            self.assertEqual(failure_code(HTTPErrorFFF('https://example.org/story', status, 'server error')), code)
        from safe_transport import ConfigurationError, DownloadLimitError, ResponseLimitError, DownloadTimeoutError
        self.assertEqual(failure_code(ConfigurationError('Unsafe setting')), 'configuration_blocked')
        self.assertEqual(failure_code(PolicyError('Unsafe destination')), 'source_policy_blocked')
        self.assertEqual(failure_code(ValueError('Invalid source content')), 'source_failed')
        self.assertEqual(failure_code(MemoryError()), 'download_memory_limit')
        from safe_transport import validate_url
        for url, code in [('invalid url', 'source_url_invalid'), ('https://example.org/' + 'a' * 4100, 'source_url_too_long'),
                          ('http://example.org/', 'source_url_protocol'), ('https://localhost/', 'source_private_address')]:
            with self.subTest(code=code), self.assertRaises(PolicyError) as rejected:
                validate_url(url)
            self.assertEqual(failure_code(rejected.exception), code)
        self.assertEqual(failure_code(DownloadLimitError('Expanded download limit exceeded')), 'download_limit')
        self.assertEqual(failure_code(ResponseLimitError('Expanded HTTP response limit exceeded')), 'response_too_large')
        self.assertEqual(failure_code(DownloadTimeoutError('Download deadline exceeded')), 'download_timeout')

    def test_unrevealed_ao3_works_are_distinct_from_transient_download_failures(self):
        from fanficfare.exceptions import FailedToDownload
        from fanficfare_wrapper import failure_code
        message = 'Site says: "This work is part of an ongoing challenge and will be revealed soon!"'
        self.assertEqual(failure_code(FailedToDownload(message)), 'source_unrevealed')
        self.assertEqual(failure_code(FailedToDownload('Temporary connection failure')), 'source_failed')
        self.assertEqual(failure_code(ValueError(message)), 'source_failed')

    def test_wrapped_website_errors_keep_the_http_status_without_exposing_the_response(self):
        from fanficfare.exceptions import HTTPErrorFFF, FailedToDownload, StoryDoesNotExist
        from fanficfare_wrapper import failure_code, http_error_status
        for status, code in [(404, 'source_not_found'), (429, 'source_rate_limited'), (503, 'source_unavailable')]:
            try:
                try:
                    raise HTTPErrorFFF('https://example.org/private', status, 'private response')
                except HTTPErrorFFF:
                    raise FailedToDownload('Adapter hid the HTTP error')
            except FailedToDownload as error:
                self.assertEqual(http_error_status(error), status)
                self.assertEqual(failure_code(error), code)
        self.assertEqual(failure_code(StoryDoesNotExist('https://example.org/missing')), 'source_not_found')

    def test_large_illustrations_are_resized_before_epub_storage(self):
        from io import BytesIO
        from PIL import Image
        from image_processing import install_image_processing
        from fanficfare import story
        install_image_processing()
        source = BytesIO()
        Image.effect_noise((2400, 3000), 100).convert('RGB').save(source, 'PNG')
        data, extension, mime = story.convert_image('https://example.org/image.png', source.getvalue(), [580, 725], False, True, 'jpg')
        with Image.open(BytesIO(data)) as image:
            self.assertLessEqual(max(image.size), 1600)
        self.assertLessEqual(len(data), 256 * 1024)
        self.assertEqual((extension, mime), ('webp', 'image/webp'))
        self.assertLess(len(data), len(source.getvalue()) // 10)

    def test_invalid_ini_syntax_is_a_settings_error(self):
        from safe_transport import ConfigurationError
        with self.assertRaises(ConfigurationError):
            validate_ini('invalid configuration')

    def test_large_rulebook_input_is_supported_and_bounded(self):
        import json
        import subprocess
        import sys
        rules = [{'source': None, 'field': 'tags', 'value': f'Label {i}', 'targets': [{'field': 'tags', 'name': 'Canonical tag'}]} for i in range(6000)]
        request = {'operation': 'validate', 'configuration': '', 'tagMatching': {'version': 1, 'rules': rules}}
        encoded = json.dumps(request)
        self.assertGreater(len(encoded), 512 * 1024)
        response = subprocess.run([sys.executable, '-I', str(Path(__file__).with_name('fanficfare_wrapper.py'))], input=encoded, text=True, capture_output=True, check=True)
        self.assertTrue(json.loads(response.stdout)['ok'])
        response = subprocess.run([sys.executable, '-I', str(Path(__file__).with_name('fanficfare_wrapper.py'))], input='x' * (8 * 1024 * 1024 + 1), text=True, capture_output=True, check=True)
        self.assertFalse(json.loads(response.stdout)['ok'])

    def test_failure_protocol_keeps_diagnostics_without_exposing_configuration(self):
        import json
        import subprocess
        import sys
        response = subprocess.run(
            [sys.executable, '-I', str(Path(__file__).with_name('fanficfare_wrapper.py'))],
            input=json.dumps({'operation': 'validate', 'configuration': '[defaults]\npassword: private-secret\ninvalid-line'}),
            text=True, capture_output=True, check=True,
        )
        result = json.loads(response.stdout)
        self.assertFalse(result['ok'])
        self.assertEqual(result['code'], 'configuration_blocked')
        self.assertEqual(result['errorClass'], 'ConfigurationError')
        self.assertIn('controlled_config.py:', result['errorLocation'])
        self.assertNotIn('private-secret', response.stdout + response.stderr)

    def test_budget_failure_in_final_image_prevents_publishing_a_partial_epub(self):
        from fanficfare.adapters.adapter_test1 import TestSiteAdapter
        from safe_transport import SafeTransport, DownloadLimitError
        from unittest.mock import Mock
        transport = SafeTransport()
        def write_story(**kwargs):
            transport.failure = DownloadLimitError('Expanded download limit exceeded')
        original = os.getcwd()
        with tempfile.TemporaryDirectory() as directory, patch('fanficfare_wrapper.SafeTransport', return_value=transport), patch('fanficfare.writers.getWriter', return_value=Mock(writeStory=write_story)), patch.object(TestSiteAdapter, 'getSiteURLPattern', return_value=r'^https?://test1\.com/?\?sid=\d+$'):
            try:
                os.chdir(directory)
                with self.assertRaises(DownloadLimitError):
                    run({'operation': 'download', 'url': 'https://test1.com/?sid=1', 'configuration': '[defaults]\ninclude_images: false\n'})
            finally:
                os.chdir(original)

    def test_fictionlive_mature_story_requires_confirmation_not_a_password(self):
        from fanficfare.adapters.adapter_fictionlive import FictionLiveAdapter
        from fanficfare.exceptions import AdultCheckRequired
        from fanficfare_wrapper import failure_code
        from controlled_config import make_configuration
        from safe_transport import SafeTransport
        url = 'https://fiction.live/stories/Example/17CharacterIDhere/home'
        data = {'t': 'Example', 'cht': 1700000000000, 'rt': 1690000000000,
                'contentRating': 'nsfw', 'u': [{'n': 'Writer', '_id': 'writer-id'}]}
        settings = '[fiction.live]\nusername: reader\npassword: secret\ndedup_img_files: true\ninclude_appendices: true\nlegend_spoilers: true\n'
        adapter = FictionLiveAdapter(make_configuration(url, settings, SafeTransport([])), url)
        with self.assertRaises(AdultCheckRequired) as raised:
            adapter.extract_metadata(data, False)
        self.assertEqual(failure_code(raised.exception), 'adult_confirmation_required')
        settings = merge_configuration(settings, edits={'section': 'fiction.live', 'isAdult': True})
        adapter = FictionLiveAdapter(make_configuration(url, settings, SafeTransport([])), url)
        adapter.extract_metadata(data, False)
        self.assertEqual(adapter.story.getMetadata('title'), 'Example')

    def test_curated_sources_match_the_pinned_adapter_configuration_sections(self):
        from fanficfare import adapters
        for section in ['fiction.live', 'archiveofourown.org', 'www.royalroad.com',
                        'forums.spacebattles.com', 'forums.sufficientvelocity.com',
                        'forum.questionablequesting.com', 'www.fanfiction.net', 'www.fictionpress.com']:
            with self.subTest(section=section):
                self.assertIn(section, adapters.getConfigSectionsFor('https://' + section))

    def test_recognizes_canonical_urls_without_network_or_authenticated_access(self):
        from safe_transport import SafeTransport
        with patch.object(SafeTransport, 'request', side_effect=AssertionError('Recognition must stay offline')):
            result = run({'operation': 'recognize', 'urls': ['https://archiveofourown.org/works/12345/chapters/45678', 'https://example.org/no-adapter', 'file:///etc/passwd']})
        self.assertEqual(result[0], {'url': 'https://archiveofourown.org/works/12345/chapters/45678', 'recognized': True, 'canonicalUrl': 'https://archiveofourown.org/works/12345', 'site': 'archiveofourown.org'})
        self.assertEqual(result[1]['reason'], 'unsupported')
        self.assertEqual(result[2]['reason'], 'unsafe')
        self.assertNotIn('authenticated', result[0])

    def test_story_identity_uses_pinned_adapter_rules(self):
        pairs = [
            ('https://www.fanfiction.net/s/2680093/1/Circular-Reasoning', 'https://www.fanfiction.net/s/2680093/29/'),
            ('https://forum.questionablequesting.com/threads/old.1234/', 'https://forum.questionablequesting.com/threads/new.1234/'),
            ('https://www.scribblehub.com/series/1234/old/', 'https://www.scribblehub.com/series/1234/new/'),
            ('https://storiesonline.net/s/22849/old', 'https://storiesonline.net/s/22849'),
            ('https://scifistories.com/n/1234/old', 'https://scifistories.com/n/1234/new'),
            ('https://storyroom.com/s/1234/old', 'https://storyroom.com/s/1234/new'),
            ('https://www.royalroad.com/fiction/1234/old', 'https://www.royalroad.com/fiction/1234/new'),
            ('https://fiction.live/stories/Old/17CharacterIDhere/home', 'https://fiction.live/stories/New/17CharacterIDhere/home'),
        ]
        def key(entry):
            self.assertTrue(entry['recognized'])
            return entry['site'], entry.get('identityUrl', entry['canonicalUrl'])
        for left, right in pairs:
            with self.subTest(left=left):
                a, b = run({'operation': 'recognize', 'urls': [left, right]})
                self.assertEqual(key(a), key(b))
        a, b, c = run({'operation': 'recognize', 'urls': [pairs[0][0], pairs[0][0].replace('2680093', '2680094'),
                                                         pairs[0][0].replace('fanfiction.net', 'fictionpress.com')]})
        self.assertNotEqual(key(a), key(b))
        self.assertNotEqual(key(a), key(c))

    def test_ao3_official_aliases_keep_the_work_id(self):
        work = 'https://archiveofourown.org/works/12345'
        urls = [f'https://{host}/works/12345/chapters/45678' for host in
                ('archive.transformativeworks.org', 'insecure.archiveofourown.org', 'secure.ao3.org')]
        recognized = run({'operation': 'recognize', 'urls': urls})
        self.assertEqual([entry['canonicalUrl'] for entry in recognized], [work] * len(urls))
        self.assertEqual([entry['url'] for entry in recognized], urls)

    def test_royal_road_uses_the_published_slug_in_preview_and_epub(self):
        from fanficfare.adapters.adapter_royalroadcom import RoyalRoadAdapter
        from fanficfare.epubutils import get_update_data

        identity = 'https://www.royalroad.com/fiction/12345'
        public = identity + '/published-title'
        chapter = public + '/chapter/67890/prologue'
        [recognized] = run({'operation': 'recognize', 'urls': [chapter]})
        self.assertEqual(recognized['canonicalUrl'], public)
        self.assertEqual(recognized['identityUrl'], identity)

        def extract(adapter, get_cover=True):
            adapter.story.setMetadata('title', 'A Different Display Title')
            adapter.story.setMetadata('author', 'Writer')
            adapter.story.setMetadata('authorId', '123')
            adapter.story.setMetadata('authorUrl', 'https://www.royalroad.com/profile/123')
            adapter.add_chapter('Prologue', chapter)

        payload = {'url': identity + '/old-title', 'configuration': '[defaults]\ninclude_images: false\n'}
        original = Path.cwd()
        with tempfile.TemporaryDirectory() as folder:
            try:
                os.chdir(folder)
                with patch.object(RoyalRoadAdapter, 'doExtractChapterUrlsAndMetadata', extract), \
                        patch.object(RoyalRoadAdapter, 'getChapterText', return_value='<p>Story text.</p>'):
                    self.assertEqual(run({**payload, 'operation': 'preview'})['canonicalUrl'], public)
                    with patch('fanficfare_wrapper.royal_road_story_url', return_value=identity):
                        run({**payload, 'operation': 'download'})
                    self.assertEqual(get_update_data('output.epub')[0], identity)
                    Path('output.epub').rename('input.epub')

                    refreshed = run({**payload, 'operation': 'refresh'})
                    self.assertEqual(refreshed['preview']['canonicalUrl'], public)
                    self.assertEqual(get_update_data('output.epub')[0], public)
            finally:
                os.chdir(original)

    def test_fictionlive_recognizes_public_and_legacy_urls_offline(self):
        from safe_transport import SafeTransport
        legacy = 'https://fiction.live/stories//17CharacterIDhere'
        public = 'https://fiction.live/stories/Example-Story/17CharacterIDhere'
        with patch.object(SafeTransport, 'request', side_effect=AssertionError('Recognition must stay offline')):
            result = run({'operation': 'recognize', 'urls': [legacy, public + '/home']})
        self.assertEqual([entry['canonicalUrl'] for entry in result],
                         [legacy.replace('/stories//', '/stories/Story/'), public])
        self.assertEqual([entry['identityUrl'] for entry in result], [legacy, legacy])

    def test_fictionlive_public_link_is_saved_when_refreshing_a_legacy_epub(self):
        from fanficfare.adapters.adapter_fictionlive import FictionLiveAdapter
        from fanficfare.epubutils import get_update_data

        legacy = 'https://fiction.live/stories//17CharacterIDhere'
        expected = 'https://fiction.live/stories/A-New-Story/17CharacterIDhere'
        payload = {'url': legacy, 'configuration': '[defaults]\ninclude_images: false\n'}

        def extract(adapter, get_cover=True):
            adapter.extract_metadata({
                't': 'A Néw Story!', 'cht': 1700000000000, 'rt': 1690000000000,
                'contentRating': 'teen', 'u': [{'n': 'Writer', '_id': 'writer-id'}]
            }, get_cover)
            adapter.add_chapter('Chapter 1', legacy + '/home')

        original = Path.cwd()
        with tempfile.TemporaryDirectory() as folder:
            try:
                os.chdir(folder)
                with patch.object(FictionLiveAdapter, 'doExtractChapterUrlsAndMetadata', extract), \
                        patch.object(FictionLiveAdapter, 'getChapterText', return_value='<p>Story text.</p>'):
                    self.assertEqual(run({**payload, 'operation': 'preview'})['canonicalUrl'], expected)
                    with patch('fanficfare_wrapper.fictionlive_story_url', return_value=legacy):
                        run({**payload, 'operation': 'download'})
                    self.assertEqual(get_update_data('output.epub')[0], legacy)
                    Path('output.epub').rename('input.epub')

                    refreshed = run({**payload, 'operation': 'refresh', 'url': expected})
                    self.assertEqual(refreshed['preview']['canonicalUrl'], expected)
                    self.assertEqual(get_update_data('output.epub')[0], expected)
            finally:
                os.chdir(original)

    def test_site_catalog_excludes_fixture_adapters_and_recognition_is_bounded(self):
        self.assertFalse(any(site['id'] in ['test1.com', 'test2.com'] for site in run({'operation': 'sites'})['sites']))
        with self.assertRaises(PolicyError):
            run({'operation': 'recognize', 'urls': ['https://example.org'] * 101})

    def test_rejects_unsafe_advanced_options_in_every_section(self):
        for option in ['pre_process_cmd', 'post_process_cmd', 'use_browser_cache', 'http_proxy', 'https_proxy', 'use_nsapa_proxy', 'browser_cache_path', 'username_filelist', 'output_filename', 'include_images_filelist', 'use_ssl_default_seclevelone']:
            with self.subTest(option=option), self.assertRaises(PolicyError):
                validate_ini('[archiveofourown.org:epub]\n' + option + ': unsafe\n')

    def test_preserves_explicit_advanced_sections(self):
        value = '[defaults]\ninclude_titlepage: true\n[archiveofourown.org]\nusername: reader\npassword: hidden\n'
        self.assertEqual(validate_ini(value), value)

    def test_masked_secrets_are_unchanged_and_structured_edits_preserve_advanced_sections(self):
        previous = '[defaults]\ninclude_titlepage: true\n[archiveofourown.org]\nusername: private-reader\npassword: secret\n'
        masked = merge_configuration(previous, redact=True)
        self.assertNotIn('secret', masked)
        self.assertNotIn('private-reader', masked)
        restored = merge_configuration(previous, masked, {'section': 'archiveofourown.org', 'username': 'reader'})
        self.assertIn('password = secret', restored)
        self.assertIn('include_titlepage = true', restored)
        cleared = merge_configuration(restored, edits={'section': 'archiveofourown.org', 'password': ''})
        self.assertNotIn('secret', cleared)

    def test_hostile_archive_paths(self):
        for filename in ['../outside', '/outside', 'C:/outside', 'a\\outside']:
            with self.subTest(filename=filename), tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / 'hostile.epub'
                with ZipFile(path, 'w') as archive:
                    archive.writestr(filename, 'bad')
                with self.assertRaises(PolicyError):
                    validate_epub(path)

    def test_pinned_adapter_can_generate_and_update_an_epub_without_cli_configuration(self):
        from fanficfare.adapters.adapter_test1 import TestSiteAdapter
        original = os.getcwd()
        with tempfile.TemporaryDirectory() as directory, patch.object(TestSiteAdapter, 'getSiteURLPattern', return_value=r'^https?://test1\.com/?\?sid=\d+$'):
            try:
                os.chdir(directory)
                Path('personal.ini').write_text('[defaults]\npre_process_cmd: invalid\noutput_filename: outside.epub\n')
                request = {'operation': 'download', 'url': 'https://test1.com/?sid=1', 'configuration': '[defaults]\ninclude_images: false\nextratags: Remote tag\n', 'tagMatching': {'version': 1, 'rules': [{'source': None, 'field': 'tags', 'value': 'Remote tag', 'targets': [{'field': 'tags', 'name': 'Mapped tag'}]}]}}
                progress = []
                result = run(request, report_progress=progress.append)
                self.assertEqual(progress[0], {'stage': 'metadata'})
                chapters = [item for item in progress if item['stage'] == 'downloading']
                self.assertEqual(chapters[0]['completedChapters'], 0)
                self.assertEqual(chapters[-1]['completedChapters'], result['preview']['chapterCount'])
                self.assertEqual([item['stage'] for item in progress[-2:]], ['packaging', 'validating'])
                self.assertEqual(result['output'], 'output.epub')
                self.assertIn('Mapped tag', result['preview']['tags'])
                self.assertNotIn('Remote tag', result['preview']['tags'])
                self.assertGreater(validate_epub('output.epub'), 2)
                Path('output.epub').rename('input.epub')
                with patch.object(TestSiteAdapter, 'getChapterText', side_effect=AssertionError('Existing chapters must be preserved')):
                    result = run({**request, 'operation': 'update'})
                self.assertEqual(result['output'], 'output.epub')
                self.assertIn('Mapped tag', result['preview']['tags'])
                self.assertNotIn('Remote tag', result['preview']['tags'])
                Path('output.epub').unlink()
                original_chapter = TestSiteAdapter.getChapterText
                refreshed = []

                def chapter(adapter, url):
                    refreshed.append(url)
                    adapter.story.setMetadata('numWords', 234567)
                    adapter.story.setMetadata('title', 'Refreshed story title')
                    return original_chapter(adapter, url) + '<p>Refreshed passage.</p>'

                with patch.object(TestSiteAdapter, 'getChapterText', chapter):
                    refreshed_result = run({**request, 'operation': 'refresh'})
                self.assertEqual(refreshed_result['preview']['wordCount'], 234567)
                self.assertEqual(refreshed_result['preview']['title'], 'Refreshed story title')
                self.assertGreater(len(refreshed), 0)
                with ZipFile('output.epub') as archive:
                    opf = next(name for name in archive.namelist() if name.endswith('.opf'))
                    self.assertIn(b'>Mapped tag<', archive.read(opf))
                    self.assertNotIn(b'>Remote tag<', archive.read(opf))
                    self.assertTrue(any(b'Refreshed passage.' in archive.read(name) for name in archive.namelist() if name.endswith('.xhtml')))
                self.assertFalse(Path('outside.epub').exists())
            finally:
                os.chdir(original)


if __name__ == '__main__':
    unittest.main()
