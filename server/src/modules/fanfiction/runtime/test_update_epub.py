import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from epub_policy import EpubPolicyError
from update_epub import prepare_update, saved_cover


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
