"""Append chapters to the installed EPUB without rebuilding its existing content."""

import hashlib
import os
import posixpath
import re
import tempfile
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
from xml.parsers.expat import ExpatError
from zipfile import ZipFile, ZIP_DEFLATED

from chapter_locks import chapter_metadata, chapters
from epub_policy import LIBRARY_EPUB_LIMIT, validate_epub
from publisher_edition import RASTER_IMAGES, parse
from safe_transport import PolicyError
from update_epub import nodes, normalize_document

EPUB_NS = 'http://www.idpf.org/2007/ops'
DEPENDENCIES = re.compile(r'url\s*\(|@import|\\', re.I)


class UnsupportedAppend(Exception):
    pass


def join_href(base, href):
    return posixpath.normpath(posixpath.join(posixpath.dirname(base), unquote(href)))


def relative_href(source, target):
    return quote(posixpath.relpath(target, posixpath.dirname(source) or '.'), safe='/')


def child(parent, name, attributes=None, text=None):
    doc = parent.ownerDocument
    qualified = f'{parent.prefix}:{name}' if parent.prefix else name
    element = doc.createElementNS(parent.namespaceURI, qualified)
    for key, value in (attributes or {}).items():
        element.setAttribute(key, value)
    if text is not None:
        element.appendChild(doc.createTextNode(text))
    parent.appendChild(element)
    return element


def extend_navigation(archive, opf_path, manifest, spine, additions, before_path=None, tail_count=0):
    updated = {}
    ncx = manifest.get(spine.getAttribute('toc'))
    if ncx is not None:
        path = join_href(opf_path, ncx.getAttribute('href'))
        doc = parse(archive.read(path))
        nav_map, = nodes(doc, 'navMap')
        points = nodes(doc, 'navPoint')
        orders = [n.getAttribute('playOrder') for n in nodes(doc, '*') if n.hasAttribute('playOrder')]
        if len(orders) != len(points) and orders:
            raise UnsupportedAppend()
        anchor = None
        position = max(map(int, orders), default=0)
        if before_path:
            anchor, = [point for point in points if any(
                join_href(path, urlsplit(link.getAttribute('src')).path) == before_path
                for link in nodes(point, 'content'))]
            if anchor.parentNode != nav_map:
                raise UnsupportedAppend()
            if orders:
                # Older FanFicFare files can start at zero. Preserve the order
                # while numbering the merged navigation from one.
                first = int(orders[0])
                if list(map(int, orders)) != list(range(first, first + len(points))):
                    raise UnsupportedAppend()
                position = points.index(anchor)
                for index, point in enumerate(points):
                    offset = len(additions) - tail_count if index >= position else 0
                    point.setAttribute('playOrder', str(index + 1 + offset))
        for offset, (identifier, chapter, title) in enumerate(additions, 1):
            if anchor and offset > len(additions) - tail_count:
                anchor = None
                position = len(points)
            attrs = {'id': identifier}
            if orders:
                attrs['playOrder'] = str(position + offset)
            point = child(nav_map, 'navPoint', attrs)
            if anchor:
                nav_map.insertBefore(point, anchor)
            child(child(point, 'navLabel'), 'text', text=title)
            child(point, 'content', {'src': relative_href(path, chapter)})
        updated[path] = doc.toxml(encoding='utf-8')
    nav_items = [item for item in manifest.values() if 'nav' in item.getAttribute('properties').split()]
    if before_path and (nav_items or 'toc_page' in manifest):
        raise UnsupportedAppend()
    for item in nav_items:
        path = join_href(opf_path, item.getAttribute('href'))
        doc = parse(archive.read(path))
        toc, = [nav for nav in nodes(doc, 'nav') if 'toc' in nav.getAttributeNS(EPUB_NS, 'type').split()]
        listing, = [n for n in toc.childNodes if getattr(n, 'localName', None) == 'ol']
        for _, chapter, title in additions:
            child(child(listing, 'li'), 'a', {'href': relative_href(path, chapter)}, title)
        updated[path] = doc.toxml(encoding='utf-8')
    if not updated:
        raise UnsupportedAppend()
    if 'toc_page' in manifest:
        path = join_href(opf_path, manifest['toc_page'].getAttribute('href'))
        if path not in updated:
            doc = parse(archive.read(path))
            body, = nodes(doc, 'body')
            # FanFicFare's inline TOC groups its chapter links in one container.
            links = [node for node in nodes(body, 'a') if node.hasAttribute('href')]
            parents = {node.parentNode for node in links}
            if len(parents) != 1:
                raise UnsupportedAppend()
            parent, = parents
            for _, chapter, title in additions:
                child(parent, 'a', {'href': relative_href(path, chapter)}, title)
                child(parent, 'br')
            updated[path] = doc.toxml(encoding='utf-8')
    return updated


def source_identity(url):
    royal_road = re.match(r'^https?://(?:www\.)?royalroadl?\.com/fiction(?:/\d+/[^/?#]+)?/chapter/(\d+)(?:[/?#]|$)', url, re.I)
    if royal_road:
        return 'https://www.royalroad.com/fiction/chapter/' + royal_road[1]
    return re.sub(r'^(https://fiction\.live/api/anonkun/chapters/[\w-]+/\d+)/\d+/?$', r'\1/', url)


def append_chapters(previous, output, normalize=source_identity, reusable=None, replacements=()):
    """Return 'unchanged', 'appended', or None when a replacement needs review."""
    try:
        with tempfile.TemporaryDirectory(dir=Path(output).parent) as directory:
            staged = Path(directory) / 'appended.epub'
            result = stage_append(previous, output, staged, normalize, reusable, set(replacements))
            if result == 'appended':
                validate_epub(staged, LIBRARY_EPUB_LIMIT)
                os.replace(staged, output)
            return result
    except (UnsupportedAppend, PolicyError, ExpatError, KeyError, ValueError):
        return None


def appendix_count(archive, entries):
    # Split only trailing, explicitly labelled auxiliary sections. The caller
    # keeps saved posts even if a source stops listing them.
    count = 0
    for (url, _), (path, _, _) in reversed(entries.items()):
        match = re.fullmatch(r'https://fiction\.live/api/anonkun/chapters/[\w-]+/(\d{1,16})/(\d{1,16})/?', url)
        if match and int(match[2]) == int(match[1]) + 1:
            prefixes = ('Appendix:',)
        elif re.fullmatch(r'https://fiction\.live/api/anonkun/route/[\w-]+/chapters/?', url):
            prefixes = ('Route:',)
        elif re.fullmatch(r'https://(?:forum\.questionablequesting\.com|forums\.spacebattles\.com|forums\.sufficientvelocity\.com)/posts/\d+/?', url):
            prefixes = ('Extras - ', 'Index - ', 'Moderation - ', 'Staff Post - ', 'Media - ', 'Informational - ', 'Apocrypha - ')
        else:
            break
        if not chapter_metadata(archive.read(path)).get('chaptertitle', '').startswith(prefixes):
            break
        count += 1
    return count


def stage_append(previous, output, staged, normalize, reusable, replacements):
    with ZipFile(previous) as saved, ZipFile(output) as incoming:
        if {'META-INF/encryption.xml', 'META-INF/signatures.xml'} & saved.NameToInfo.keys():
            return None
        opf_path, opf, old_chapters = chapters(saved, metadata_only=True)
        other_path, other_opf, new_chapters = chapters(incoming, metadata_only=True)
        before = [normalize(url) for url, _ in old_chapters]
        after = [normalize(url) for url, _ in new_chapters]
        old_paths = [record[0] for record in old_chapters.values()]
        new_paths = [record[0] for record in new_chapters.values()]
        old_by_identity = dict(zip(before, old_paths))
        mapped = {path: old_by_identity[identity] for identity, path in zip(after, new_paths) if identity in old_by_identity}
        if len(old_by_identity) != len(before) or len(set(after)) != len(after):
            return None
        suffix = appendix_count(saved, old_chapters)
        incoming_suffix = appendix_count(incoming, new_chapters)
        tail = []
        if suffix:
            # Append new supplemental posts after the existing supplements,
            # separately from story chapters inserted before them.
            existing = set(before[-suffix:])
            boundary = len(after) - incoming_suffix
            extra = after[boundary:]
            # Retain saved supplemental content. Reject moves across sections.
            if existing.intersection(after[:boundary]) or set(before[:-suffix]).intersection(extra):
                return None
            tail = [key for key in extra if key not in existing]
            before, after = before[:-suffix], after[:boundary]
        # Match by unique source identity, retaining the installed reading order.
        # A reordered listing can only contribute a strictly new suffix. Never
        # interpret a gap among existing chapters as an append.
        shared = set(before).intersection(after)
        if not shared or (reusable is not None and not shared <= reusable):
            return None
        new_start = len(shared)
        if set(after[:new_start]) != shared:
            return None
        if new_start == len(after) and not replacements and not tail:
            return 'unchanged'
        if opf.documentElement.getAttribute('version').split('.')[0] != other_opf.documentElement.getAttribute('version').split('.')[0]:
            return None
        manifest, = nodes(opf, 'manifest')
        spine, = nodes(opf, 'spine')
        old_items = {node.getAttribute('id'): node for node in nodes(manifest, 'item')}
        new_items = {join_href(other_path, node.getAttribute('href')): node for node in nodes(other_opf, 'item')}
        added_paths = new_paths[new_start:len(after)]
        before_path = old_paths[-suffix] if suffix and added_paths else None
        if tail:
            by_identity = dict(zip(extra, new_paths[-incoming_suffix:]))
            added_paths.extend(by_identity[key] for key in tail)
            after.extend(tail)
        if not replacements <= mapped.keys():
            raise UnsupportedAppend()
        additions = []
        prefix = posixpath.join(posixpath.dirname(opf_path), 'bookorbit-updates')
        for number, (identity, source) in enumerate(zip(after[new_start:], added_paths), len(old_paths) + 1):
            identifier = 'bo-update-' + hashlib.sha256(identity.encode()).hexdigest()
            # FanFicFare discovers installed chapters by their numbered filenames.
            target = posixpath.join(prefix, f'file{number:04d}.xhtml')
            title = chapter_metadata(incoming.read(source)).get('chaptertitle', '').strip()
            if not title or identifier in old_items or target in saved.NameToInfo:
                raise UnsupportedAppend()
            mapped[source] = target
            additions.append((identifier, target, title))

        last_path = before_path or old_paths[-1]
        last_id, = [identifier for identifier, item in old_items.items()
                    if join_href(opf_path, item.getAttribute('href')) == last_path]
        last_ref, = [node for node in nodes(spine, 'itemref') if node.getAttribute('idref') == last_id]
        next_ref = last_ref if before_path else last_ref.nextSibling
        if before_path and tail:
            end_id, = [key for key, item in old_items.items() if join_href(opf_path, item.getAttribute('href')) == old_paths[-1]]
            end_ref, = [node for node in nodes(spine, 'itemref') if node.getAttribute('idref') == end_id]
            end = end_ref.nextSibling
        for index, (identifier, path, _) in enumerate(additions):
            if before_path and index == len(additions) - len(tail):
                next_ref = end
            child(manifest, 'item', {'id': identifier, 'href': relative_href(opf_path, path), 'media-type': 'application/xhtml+xml'})
            spine.insertBefore(child(spine, 'itemref', {'idref': identifier}), next_ref)

        assets = {}
        saved_images = {join_href(opf_path, item.getAttribute('href')): item.getAttribute('media-type')
                        for item in old_items.values() if item.getAttribute('media-type') in RASTER_IMAGES}

        def asset(path):
            # A resumed chapter may reference a shared FanFicFare illustration
            # that is declared only in the installed edition.
            if (path in saved_images and path in saved.NameToInfo and path not in new_items
                    and path not in incoming.NameToInfo
                    and re.fullmatch(r'(?:OEBPS/)?images/ffdl-[0-9a-fA-F-]{36}\.\w+', posixpath.relpath(path, posixpath.dirname(opf_path) or '.'))):
                mapped[path] = path
                return path
            kind = new_items[path].getAttribute('media-type')
            if kind not in RASTER_IMAGES | {'text/css'}:
                raise UnsupportedAppend()
            data = incoming.read(path)
            if saved_images.get(path) == kind and path in saved.NameToInfo and saved.read(path) == data:
                mapped[path] = path
                return path
            if kind == 'text/css' and DEPENDENCIES.search(data.decode('utf-8-sig')):
                raise UnsupportedAppend()
            identifier = 'bo-asset-' + hashlib.sha256(kind.encode() + b'\0' + data).hexdigest()
            target = posixpath.join(prefix, identifier + '.' + kind.split('/')[1])
            if identifier in old_items:
                item = old_items[identifier]
                if join_href(opf_path, item.getAttribute('href')) != target or saved.read(target) != data:
                    raise UnsupportedAppend()
            elif target not in assets:
                if target in saved.NameToInfo:
                    raise UnsupportedAppend()
                child(manifest, 'item', {'id': identifier, 'href': relative_href(opf_path, target), 'media-type': kind})
                assets[target] = data
            mapped[path] = target
            return target

        for source in added_paths + sorted(replacements):
            target = mapped[source]
            doc = parse(incoming.read(source))
            if opf.documentElement.getAttribute('version').startswith('2'):
                normalize_document(doc)
            for node in nodes(doc, '*'):
                if (node.localName in ('base', 'script') or node.hasAttribute('xml:base') or node.hasAttribute('srcset') or
                        DEPENDENCIES.search(node.getAttribute('style')) or
                        node.localName == 'style' and DEPENDENCIES.search(''.join(n.data for n in node.childNodes if hasattr(n, 'data')))):
                    raise UnsupportedAppend()
                for attr in ('src', 'href', 'poster', 'data', 'xlink:href'):
                    if not node.hasAttribute(attr):
                        continue
                    link = urlsplit(node.getAttribute(attr))
                    if not link.path or link.scheme or link.netloc:
                        continue
                    path = join_href(source, link.path)
                    destination = mapped.get(path) or asset(path)
                    suffix = ('?' + link.query if link.query else '') + ('#' + link.fragment if link.fragment else '')
                    node.setAttribute(attr, relative_href(target, destination) + suffix)
            assets[target] = doc.toxml(encoding='utf-8')

        updated = extend_navigation(saved, opf_path, old_items, spine, additions, before_path, len(tail)) if additions else {}
        for source in replacements:
            target = mapped[source]
            updated[target] = assets.pop(target)
        updated[opf_path] = opf.toxml(encoding='utf-8')
        with ZipFile(staged, 'w', compression=ZIP_DEFLATED) as result:
            result.writestr('mimetype', b'application/epub+zip', compress_type=0)
            for entry in saved.infolist():
                if entry.filename != 'mimetype':
                    result.writestr(entry, updated[entry.filename] if entry.filename in updated else saved.read(entry))
            for path, data in assets.items():
                result.writestr(path, data)
        return 'appended'
