import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from append_epub import append_chapters, chapters, nodes, parse


class AppendEpubTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.old = Path(folder.name) / 'input.epub'
        self.new = Path(folder.name) / 'output.epub'

    def write(self, path, text, count, chapter_ids=None):
        manifest = '<item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="css.css" media-type="text/css"/>'
        spine = ''
        toc = ''
        with ZipFile(path, 'w') as archive:
            archive.writestr('mimetype', 'application/epub+zip')
            archive.writestr('META-INF/container.xml', '<container><rootfile full-path="package.opf"/></container>')
            archive.writestr('css.css', f'p {{ color: {text}; }}')
            for n, chapter_id in enumerate(chapter_ids or range(1, count + 1), 1):
                name = f'OPS/file{n:04d}.xhtml'
                manifest += f'<item id="c{n}" href="{name}" media-type="application/xhtml+xml"/>'
                spine += f'<itemref idref="c{n}"/>'
                toc += f'<navPoint id="c{n}" playOrder="{n}"><navLabel><text>Chapter {n}</text></navLabel><content src="{name}"/></navPoint>'
                backlink = '<a href="file0001.xhtml#repair">First</a>' if n > 1 else ''
                archive.writestr(name, f'<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter {n}</title>'
                                 f'<meta name="chapterurl" content="https://example.org/{chapter_id}"/><meta name="chaptertitle" content="Chapter {n}"/>'
                                 f'<link rel="stylesheet" href="../css.css"/></head><body><p id="repair">{text}</p>{backlink}</body></html>')
            archive.writestr('package.opf', f'<package xmlns="http://www.idpf.org/2007/opf" version="2.0"><metadata><meta name="local" content="{text}"/></metadata>'
                             f'<manifest>{manifest}</manifest><spine toc="toc">{spine}</spine></package>')
            archive.writestr('toc.ncx', f'<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap>{toc}</navMap></ncx>')

    def test_append_and_repeat_preserves_existing_markup_resources_and_links(self):
        self.write(self.old, 'green', 1)
        self.write(self.new, 'blue', 2)
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.old) as original, ZipFile(self.new) as archive:
            self.assertEqual(archive.read('OPS/file0001.xhtml'), original.read('OPS/file0001.xhtml'))
            self.assertEqual(archive.read('css.css'), original.read('css.css'))
            self.assertIn(b'content="green"', archive.read('package.opf'))
            self.assertIn(b'bookorbit-updates/file0002.xhtml', archive.read('toc.ncx'))
            self.assertIn(b'../OPS/file0001.xhtml#repair', archive.read('bookorbit-updates/file0002.xhtml'))
        self.new.replace(self.old)
        self.write(self.new, 'red', 3)
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.new) as archive:
            self.assertIn(b'blue', archive.read('bookorbit-updates/file0002.xhtml'))
            self.assertIn(b'red', archive.read('bookorbit-updates/file0003.xhtml'))

    def test_older_or_undated_difference_keeps_archive_and_approved_change_is_scoped(self):
        self.write(self.old, 'green', 2)
        self.write(self.new, 'blue', 2)
        self.assertEqual(append_chapters(self.old, self.new), 'unchanged')
        self.assertEqual(append_chapters(self.old, self.new, replacements=['OPS/file0001.xhtml']), 'appended')
        with ZipFile(self.new) as archive:
            self.assertIn(b'blue', archive.read('OPS/file0001.xhtml'))
            self.assertIn(b'green', archive.read('OPS/file0002.xhtml'))
            self.assertIn(b'green', archive.read('css.css'))

    def test_local_only_chapter_stays_in_place_when_the_website_has_a_smaller_catalogue(self):
        self.write(self.old, 'green', 3, [1, 25, 2])
        self.write(self.new, 'blue', 2, [1, 2])
        self.assertEqual(append_chapters(self.old, self.new), 'unchanged')
        self.write(self.new, 'blue', 3, [1, 2, 3])
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.old) as original, ZipFile(self.new) as archive:
            self.assertEqual(original.read('OPS/file0002.xhtml'), archive.read('OPS/file0002.xhtml'))
            self.assertIn(b'chapterurl" content="https://example.org/3"', archive.read('bookorbit-updates/file0004.xhtml'))

    def test_website_insertions_before_the_append_point_are_held(self):
        self.write(self.old, 'green', 2, [1, 3])
        self.write(self.new, 'blue', 3, [1, 2, 3])
        self.assertIsNone(append_chapters(self.old, self.new))

    def test_append_before_reordered_fiction_live_appendices_and_repeat(self):
        def edition(path, ids):
            self.write(path, 'green', len(ids), ids)
            with ZipFile(path) as archive:
                files = {name: archive.read(name) for name in archive.namelist()}
            with ZipFile(path, 'w') as archive:
                for name, data in files.items():
                    data = data.replace(b'https://example.org/', b'https://fiction.live/api/anonkun/chapters/story/')
                    if b'/story/1/2/' in data or b'/story/3/4/' in data or b'/story/5/6/' in data:
                        data = data.replace(b'content="Chapter', b'content="Appendix: Chapter')
                    archive.writestr(name, data)

        edition(self.old, ['10/20/', '1/2/', '3/4/'])
        edition(self.new, ['10/21/', '22/30/', '3/4/', '1/2/'])
        # A growing range without a reusable body must fall through to review.
        self.assertIsNone(append_chapters(self.old, self.new, reusable=set()))
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.old) as old, ZipFile(self.new) as new:
            paths = [record[0] for record in chapters(new)[2].values()]
            self.assertEqual(paths, ['OPS/file0001.xhtml', 'bookorbit-updates/file0004.xhtml', 'OPS/file0002.xhtml', 'OPS/file0003.xhtml'])
            doc = parse(new.read('toc.ncx'))
            self.assertEqual([x.getAttribute('src') for x in nodes(doc, 'content')], paths)
            self.assertEqual([x.getAttribute('playOrder') for x in nodes(doc, 'navPoint')], ['1', '2', '3', '4'])
            for path in paths[:1] + paths[2:]:
                self.assertEqual(new.read(path), old.read(path))
        self.new.replace(self.old)
        edition(self.new, ['10/21/', '22/30/', '3/4/', '1/2/'])
        self.assertEqual(append_chapters(self.old, self.new), 'unchanged')

        edition(self.new, ['10/21/', '22/30/', '31/42/', '3/4/', '1/2/', '5/6/'])
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.new) as new:
            paths = [record[0] for record in chapters(new)[2].values()]
            self.assertEqual([p[-10:] for p in paths], [f'{n:04d}.xhtml' for n in (1, 4, 5, 2, 3, 6)])
            doc = parse(new.read('toc.ncx'))
            self.assertEqual([x.getAttribute('src') for x in nodes(doc, 'content')], paths)
            self.assertEqual([x.getAttribute('playOrder') for x in nodes(doc, 'navPoint')], list('123456'))

        edition(self.new, ['10/21/', '22/30/', '31/42/', '3/4/'])
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.new) as new, ZipFile(self.old) as old:
            self.assertEqual(len(chapters(new)[2]), 5)
            self.assertEqual(new.read('OPS/file0002.xhtml'), old.read('OPS/file0002.xhtml'))

    def test_append_repairs_epub2_markup_and_retains_spoiler_text(self):
        self.write(self.old, 'green', 1)
        self.write(self.new, 'blue', 2)
        with ZipFile(self.new) as archive:
            files = {name: archive.read(name) for name in archive.namelist()}
        with ZipFile(self.new, 'w') as archive:
            for name, data in files.items():
                archive.writestr(name, data.replace(b'blue</p>', b'<button class="spoilerButton">Show</button><div>Reveal</div></p>'))
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.new) as archive:
            chapter = archive.read('bookorbit-updates/file0002.xhtml')
            self.assertNotIn(b'<button', chapter)
            self.assertIn(b'<div id="repair"><div>Reveal</div></div>', chapter)

    def test_reuse_installed_shared_image_but_hold_unknown_references(self):
        image = 'OEBPS/images/ffdl-b5f1e171-57c5-5821-a938-91e497b4ff51.webp'
        self.write(self.old, 'green', 1)
        self.write(self.new, 'blue', 2)
        for path in [self.old, self.new]:
            with ZipFile(path) as archive:
                files = {name: archive.read(name) for name in archive.namelist()}
            with ZipFile(path, 'w') as archive:
                for name, data in files.items():
                    if path == self.old and name == 'package.opf':
                        data = data.replace(b'</manifest>', f'<item id="art" href="{image}" media-type="image/webp"/></manifest>'.encode())
                    if name.endswith('file0002.xhtml'):
                        data = data.replace(b'blue</p>', f'blue<img alt="" src="../{image}"/></p>'.encode())
                    archive.writestr(name, data)
        self.assertIsNone(append_chapters(self.old, self.new))
        with ZipFile(self.old, 'a') as archive:
            archive.writestr(image, b'image bytes')
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.new) as archive:
            self.assertIn(('../' + image).encode(), archive.read('bookorbit-updates/file0002.xhtml'))
            self.assertEqual(archive.read(image), b'image bytes')

    def test_reordered_listing_keeps_local_order_and_adds_only_a_new_suffix(self):
        self.write(self.old, 'green', 3, [1, 3, 2])
        self.write(self.new, 'blue', 3, [1, 2, 3])
        self.assertEqual(append_chapters(self.old, self.new), 'unchanged')
        self.assertIsNone(append_chapters(self.old, self.new, reusable={'https://example.org/1'}))
        self.write(self.new, 'blue', 4, [1, 2, 3, 4])
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.old) as original, ZipFile(self.new) as archive:
            entries = chapters(archive)[2]
            self.assertEqual([url.split('/')[-1] for url, _ in entries], ['1', '3', '2', '4'])
            for path, _, _ in chapters(original)[2].values():
                self.assertEqual(archive.read(path), original.read(path))
        self.new.replace(self.old)
        self.write(self.new, 'red', 4, [1, 2, 3, 4])
        self.assertEqual(append_chapters(self.old, self.new), 'unchanged')

    def test_reorder_does_not_hide_duplicates_or_insertions(self):
        self.write(self.old, 'green', 3, [1, 3, 2])
        for ids in ([1, 2, 2, 3], [1, 2, 4, 3], [4, 5]):
            with self.subTest(ids=ids):
                self.write(self.new, 'blue', len(ids), ids)
                self.assertIsNone(append_chapters(self.old, self.new))

    def test_new_forum_chapter_precedes_existing_extras_and_moderation(self):
        for path, ids in [(self.old, [10, 11, 12]), (self.new, [10, 20, 11, 12])]:
            self.write(path, 'green', len(ids), ids)
            with ZipFile(path) as archive:
                files = {name: archive.read(name) for name in archive.namelist()}
            with ZipFile(path, 'w') as archive:
                for name, data in files.items():
                    if name == 'toc.ncx':
                        for n in range(1, len(ids) + 1):
                            data = data.replace(f'playOrder="{n}"'.encode(), f'playOrder="{n - 1}"'.encode())
                    data = data.replace(b'https://example.org/', b'https://forum.questionablequesting.com/posts/')
                    for identifier, label in [(b'11', b'Extras - '), (b'12', b'Moderation - ')]:
                        if b'/posts/' + identifier + b'"' in data:
                            data = data.replace(b'content="Chapter', b'content="' + label + b'Chapter')
                    archive.writestr(name, data)
        self.assertEqual(append_chapters(self.old, self.new), 'appended')
        with ZipFile(self.new) as archive:
            self.assertEqual([url.split('/')[-1] for url, _ in chapters(archive)[2]], ['10', '20', '11', '12'])
            self.assertIn(b'bookorbit-updates/file0004.xhtml', archive.read('toc.ncx'))

            points = nodes(parse(archive.read('toc.ncx')), 'navPoint')
            self.assertEqual([p.getAttribute('playOrder') for p in points], ['1', '2', '3', '4'])
