import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from epub_policy import EpubPolicyError
from update_epub import normalize_chapter, prepare_update, saved_cover


class UpdateEpubTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.old = Path(folder.name) / 'input.epub'
        self.new = Path(folder.name) / 'output.epub'

    def write(self, path, art=None, media="image/jpeg"):
        with ZipFile(path, 'w') as archive:
            archive.writestr('mimetype', 'application/epub+zip')
            archive.writestr('META-INF/container.xml', '<container><rootfile full-path="content.opf"/></container>')
            meta = '<meta name="cover" content="art"/>' if art else ''
            item = f'<item id="art" href="cover.jpg" media-type="{media}"/>' if art else ''
            archive.writestr('content.opf', f'<package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata>{meta}</metadata><manifest>{item}</manifest></package>')
            archive.writestr('OEBPS/file0001.xhtml', '<html xmlns="http://www.w3.org/1999/xhtml"><body><span id="keep"><p>Text</p></span></body></html>')
            if art:
                archive.writestr('cover.jpg', art)

    def test_convert_legacy_anchor_without_duplicate_ids(self):
        data = (b'<html xmlns="http://www.w3.org/1999/xhtml"><body><p>'
                b'<a name="__Link_10">First</a><a href="#__Link_10">Back</a>'
                b'<a name="__Link_10" id="local">Second</a></p></body></html>')
        normalized = normalize_chapter(data)
        self.assertIn(b'<a id="__Link_10">First</a>', normalized)
        self.assertIn(b'<a href="#__Link_10">Back</a>', normalized)
        self.assertIn(b'<a id="local">Second</a>', normalized)
        self.assertEqual(normalize_chapter(normalized), normalized)

    def test_figure_and_audio_link_keep_their_contents(self):
        data = (b'<html xmlns="http://www.w3.org/1999/xhtml"><body><p><figure class="image">'
                b'<img src="pic.png"/><figcaption><flaudio href="https://example.org/song.mp3">Title</flaudio>'
                b'</figcaption></figure></p></body></html>')
        normalized = normalize_chapter(data)
        self.assertIn(b'<div><div class="image"><img src="pic.png" alt=""/>', normalized)
        self.assertIn(b'<div><a href="https://example.org/song.mp3">Title</a></div>', normalized)

    def test_group_inline_runs_at_body_boundaries(self):
        data = (b'<html xmlns="http://www.w3.org/1999/xhtml"><body><br/>Text <em>here</em>'
                b'<p>Body</p><br/></body></html>')
        normalized = normalize_chapter(data)
        self.assertIn(b'<div><br/>Text <em>here</em></div><p>Body</p><div><br/></div>', normalized)
        self.assertEqual(normalize_chapter(normalized), normalized)

    def test_restore_and_normalize(self):
        self.write(self.old, b'saved')
        self.write(self.new)
        for _ in range(2):
            prepare_update(self.old, self.new)
            self.assertEqual(saved_cover(self.new), ('image/jpeg', b'saved'))
            with ZipFile(self.new) as archive:
                self.assertEqual(archive.namelist().count('bo-cover.jpg'), 1)
                self.assertIn(b'<div id="keep"><p>Text</p></div>', archive.read('OEBPS/file0001.xhtml'))

    def test_existing_cover(self):
        self.write(self.old, b'saved')
        self.write(self.new, b'new')
        prepare_update(self.old, self.new)
        self.assertEqual(saved_cover(self.new), ('image/jpeg', b'saved'))

    def test_new_cover_when_no_art_is_saved(self):
        self.write(self.old)
        self.write(self.new, b'new')
        prepare_update(self.old, self.new)
        self.assertEqual(saved_cover(self.new), ('image/jpeg', b'new'))

    def test_conflicting_format_leaves_both_files_intact(self):
        self.write(self.old, b'saved')
        self.write(self.new, b'new', 'image/png')
        with self.assertRaises(EpubPolicyError):
            prepare_update(self.old, self.new)
        self.assertEqual(saved_cover(self.old), ('image/jpeg', b'saved'))
        self.assertEqual(saved_cover(self.new), ('image/png', b'new'))
