import unittest
from unittest.mock import Mock

from chapter_dates import chapter_date_targets, chapter_edit_date
from fanficfare_wrapper import can_reuse_edition, read_royal_road_metadata
from safe_transport import BrowserVerification


class ChapterDateTest(unittest.TestCase):
    def test_reuse_requires_complete_exact_chapter_map(self):
        adapter = Mock()
        adapter.get_chapters.return_value = [{'url': 'a'}, {'url': 'b'}]
        self.assertTrue(can_reuse_edition(adapter, {'a', 'b'}, set(), 2))
        self.assertFalse(can_reuse_edition(adapter, {'a', 'b'}, {'a'}, 2))
        self.assertFalse(can_reuse_edition(adapter, {'a', 'c'}, set(), 2))
        self.assertFalse(can_reuse_edition(adapter, {'a', 'b'}, set(), 3))
        adapter.get_chapters.return_value = [{'url': 'a'}, {'url': 'a'}]
        self.assertFalse(can_reuse_edition(adapter, {'a', 'b'}, set(), 2))

    def test_only_skip_undated_json_ranges(self):
        story = 'https://fiction.live/api/anonkun/chapters/story/123/456/'
        article = 'https://example.org/book/chapter-one'
        royal = 'https://www.royalroad.com/fiction/123/story/chapter/321/one'
        self.assertEqual(chapter_date_targets([story, article, royal, 'https://fiction.live/api/anonkun/route/id/chapters']),
                         {article, 'https://www.royalroad.com/fiction/chapter/321'})

    def test_only_the_royal_road_edit_timestamp_counts(self):
        url = 'https://www.royalroad.com/fiction/123/story/chapter/321/one'
        template = '<div><div data-rr-tooltip-trigger><time unixtime="1760000000"/></div><div data-rr-tooltip-content>{}</div></div>'
        self.assertIsNone(chapter_edit_date(template.format('Created At'), url, url))
        self.assertEqual(chapter_edit_date(template.format('Edited At'), url, url.replace('/one', '/renamed')), 1760000000)

    def test_only_modification_metadata_for_the_same_article_counts(self):
        url = 'https://example.org/book/chapter-one'
        article = f'<meta property="og:url" content="{url}"><meta property="og:type" content="article">'
        date = '<meta property="article:modified_time" content="2025-10-09T08:53:20Z">'
        self.assertEqual(chapter_edit_date(article + date, url, url), 1760000000)
        self.assertIsNone(chapter_edit_date(article + date.replace('modified', 'published'), url, url))
        self.assertIsNone(chapter_edit_date(article + date, url, 'https://example.org/book'))
        self.assertIsNone(chapter_edit_date(date, url, url))


class RoyalRoadAccessTest(unittest.TestCase):
    def test_public_metadata_reuses_cookies_without_submitting_credentials(self):
        adapter = Mock()
        login = adapter.performLogin
        adapter.getStoryMetadataOnly.side_effect = lambda **_: (adapter.performLogin(), 'metadata')[1]
        self.assertEqual(read_royal_road_metadata(adapter, True), 'metadata')
        login.assert_not_called()
        self.assertIs(adapter.performLogin, login)

    def test_signin_is_retried_only_when_the_story_requires_authentication(self):
        from fanficfare.exceptions import FailedToLogin
        adapter = Mock()
        login = adapter.performLogin
        results = iter([FailedToLogin('https://www.royalroad.com/fiction/1', 'Login required'), 'metadata'])

        def metadata(**_):
            adapter.performLogin()
            result = next(results)
            if isinstance(result, Exception):
                raise result
            return result

        adapter.getStoryMetadataOnly.side_effect = metadata
        self.assertEqual(read_royal_road_metadata(adapter, True), 'metadata')
        login.assert_called_once()
        adapter.getStoryMetadataOnly.side_effect = BrowserVerification('Verification required')
        with self.assertRaises(BrowserVerification):
            read_royal_road_metadata(adapter, True)
        login.assert_called_once()
