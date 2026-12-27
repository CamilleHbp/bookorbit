"""Preserve local artwork and repair block nesting in generated EPUB 2 chapters."""
import os
import posixpath
import re
import tempfile
from pathlib import Path
from urllib.parse import unquote
from xml.dom import minidom
from zipfile import ZipFile, ZIP_DEFLATED

from epub_policy import EpubPolicyError, LIBRARY_EPUB_LIMIT, validate_epub
from publisher_edition import package

BLOCKS = set('div p ul ol dl blockquote table pre hr address h1 h2 h3 h4 h5 h6'.split())
INLINE = {'p': '', 'span': '', 'b': 'font-weight:bold', 'strong': 'font-weight:bold',
          'em': 'font-style:italic', 'i': 'font-style:italic', 'cite': 'font-style:italic'}


def nodes(doc, name):
    return doc.getElementsByTagNameNS('*', name)


def cover(doc):
    ids = {m.getAttribute('content') for m in nodes(doc, 'meta') if m.getAttribute('name') == 'cover'}
    return next((e for e in nodes(doc, 'item') if e.getAttribute('id') in ids
                 or 'cover-image' in e.getAttribute('properties').split()), None)


def saved_cover(previous):
    with ZipFile(previous) as archive:
        path, doc = package(archive)
        item = cover(doc)
        if item is None:
            return None
        name = posixpath.normpath(posixpath.join(posixpath.dirname(path), unquote(item.getAttribute('href'))))
        media = item.getAttribute('media-type')
        if media not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif') or archive.getinfo(name).file_size > 16 * 1024 * 1024:
            raise EpubPolicyError('Cannot preserve the saved cover')
        return media, archive.read(name)


def attach_cover(doc, media):
    manifest = nodes(doc, 'manifest')[0]
    metadata = nodes(doc, 'metadata')[0]
    if any(n.getAttribute('id') == 'bo-cover' for n in nodes(doc, '*')):
        raise EpubPolicyError('Cover identifier already in use')
    name = 'bo-cover.' + media.split('/')[1].replace('jpeg', 'jpg')
    item = doc.createElementNS(manifest.namespaceURI, 'item')
    item.setAttribute('id', 'bo-cover')
    item.setAttribute('href', name)
    item.setAttribute('media-type', media)
    manifest.appendChild(item)
    if doc.documentElement.getAttribute('version').startswith('3'):
        item.setAttribute('properties', 'cover-image')
    else:
        meta = doc.createElementNS(metadata.namespaceURI, 'meta')
        meta.setAttribute('name', 'cover')
        meta.setAttribute('content', 'bo-cover')
        metadata.appendChild(meta)
    return name


def normalize_chapter(data):
    if b'<!DOCTYPE' in data or b'<!ENTITY' in data:
        return data
    # Some generated image captions include a pair of literal quotation
    # marks inside a double-quoted XML attribute. Limit recovery to that form.
    data = re.sub(rb'(<img\s+alt=)""([^"<>]+)""(?=\s|/?>)', rb'\1"&quot;\2&quot;"', data)
    with minidom.parseString(data) as doc:
        return doc.toxml(encoding='utf-8') if normalize_document(doc) else data


def normalize_document(doc):
    ids = {e.getAttribute('id') for e in nodes(doc, '*') if e.hasAttribute('id')}
    changed = False
    # Numeric Fiction.live paragraph IDs are invalid XML names in EPUB 2.
    # Keep the first fragment target stable and avoid existing author IDs.
    fragments = {}
    for paragraph in nodes(doc, 'p'):
        value = paragraph.getAttribute('id')
        if not re.fullmatch(r'[0-9]+', value):
            continue
        target = 'bo-p-' + value
        while target in ids:
            target += '_'
        ids.add(target)
        fragments.setdefault('#' + value, '#' + target)
        paragraph.setAttribute('id', target)
        changed = True
    if fragments:
        for link in nodes(doc, 'a'):
            href = link.getAttribute('href')
            if href in fragments:
                link.setAttribute('href', fragments[href])
    markers = [e for e in nodes(doc, '*') if e.getAttribute('id') == 'addImageContentEditableTarget']
    for marker in markers[1:]:
        marker.removeAttribute('id')
        changed = True
    for e in reversed(nodes(doc, '*')):
        tag = e.localName
        if e.namespaceURI != 'http://www.w3.org/1999/xhtml':
            continue
        if tag in ('body', 'blockquote'):
            # EPUB 2 requires inline runs at these boundaries to be inside a block.
            group = None
            for node in list(e.childNodes):
                if node.localName in BLOCKS or node.localName in ('ins', 'del', 'noscript', 'script', 'svg'):
                    group = None
                elif node.nodeType == node.ELEMENT_NODE or (node.nodeType == node.TEXT_NODE and (group or node.data.strip())):
                    if group is None:
                        group = doc.createElementNS(e.namespaceURI, 'div')
                        e.insertBefore(group, node)
                    group.appendChild(node)
                    changed = True
        if tag in ('strike', 's', 'u'):
            decoration = 'underline' if tag == 'u' else 'line-through'
            tag = 'span'
            doc.renameNode(e, e.namespaceURI, tag)
            e.setAttribute('style', f'text-decoration:{decoration};' + e.getAttribute('style'))
            changed = True
        if tag in ('spoiler', 'achievement', 'dominate'):
            tag = 'span'
            doc.renameNode(e, e.namespaceURI, tag)
            changed = True
        if tag in ('legend', 'fieldset', 'figure', 'figcaption', 'section', 'article', 'aside'):
            doc.renameNode(e, e.namespaceURI, 'div')
            changed = True
        if tag == 'flaudio':
            if e.getAttribute('href').startswith('https://') and not nodes(e, 'a'):
                doc.renameNode(e, e.namespaceURI, 'a')
            else:
                e.removeAttribute('href')
                doc.renameNode(e, e.namespaceURI, 'span')
            changed = True
        if tag == 'span' and e.hasAttribute('href'):
            e.removeAttribute('href')
            changed = True
        if tag == 'a' and e.hasAttribute('name'):
            # EPUB 2 uses XML IDs for legacy HTML fragment targets.
            name = e.getAttribute('name')
            if not e.hasAttribute('id') and name not in ids and re.fullmatch(r'[A-Za-z_][\w.-]*', name):
                e.setAttribute('id', name)
                ids.add(name)
            e.removeAttribute('name')
            changed = True
        if tag == 'button' and 'spoilerButton' in e.getAttribute('class').split():
            # Royal Road's reveal control is inert in EPUB 2. Keep the spoiler body.
            e.parentNode.removeChild(e)
            changed = True
            continue
        if tag in INLINE and any(getattr(c, 'localName', None) in BLOCKS for c in e.childNodes):
            doc.renameNode(e, e.namespaceURI, 'div')
            if INLINE[tag]:
                e.setAttribute('style', INLINE[tag] + ';' + e.getAttribute('style'))
            changed = True
        if tag == 'img' and e.getAttribute('src').startswith('failedtoload '):
            url = e.getAttribute('src')[13:].split(',newfile,')[0].strip()
            ancestor = e.parentNode
            while ancestor and ancestor.localName != 'a':
                ancestor = ancestor.parentNode
            link = not ancestor and re.fullmatch(r'https://[A-Za-z0-9.-]+/[^\s<>"]+', url)
            replacement = doc.createElementNS(e.namespaceURI, 'a' if link else 'span')
            if link:
                replacement.setAttribute('href', url)
            if e.hasAttribute('id'):
                replacement.setAttribute('id', e.getAttribute('id'))
            replacement.appendChild(doc.createTextNode(e.getAttribute('alt') or '[Image]'))
            e.parentNode.replaceChild(replacement, e)
            changed = True
            continue
        if tag == 'img' and not e.hasAttribute('alt'):
            e.setAttribute('alt', '')
            changed = True
    return changed



def prepare_update(previous, output):
    validate_epub(output, LIBRARY_EPUB_LIMIT)
    with tempfile.TemporaryDirectory(dir=Path(output).parent) as directory:
        staged = Path(directory) / 'checked.epub'
        with ZipFile(output) as src, ZipFile(staged, 'w', compression=ZIP_DEFLATED) as dst:
            path, doc = package(src)
            previous_art = saved_cover(previous) if previous is not None else None
            incoming = cover(doc)
            art = previous_art if incoming is None else None
            replace_path = None
            if previous_art and incoming is not None:
                if incoming.getAttribute('media-type') != previous_art[0]:
                    raise EpubPolicyError('Website cover format conflicts with saved artwork')
                replace_path = posixpath.normpath(posixpath.join(posixpath.dirname(path), unquote(incoming.getAttribute('href'))))
            dst.writestr('mimetype', b'application/epub+zip', compress_type=0)
            if art:
                name = posixpath.join(posixpath.dirname(path), attach_cover(doc, art[0]))
                if name in src.namelist():
                    raise EpubPolicyError('Cover path already in use')
                dst.writestr(name, art[1])
            for entry in src.infolist():
                if entry.filename == 'mimetype':
                    continue
                data = src.read(entry)
                if entry.filename == replace_path:
                    data = previous_art[1]
                elif entry.filename == path and art:
                    data = doc.toxml(encoding='utf-8')
                elif doc.documentElement.getAttribute('version').startswith('2') and re.fullmatch(r'OEBPS/file\d+\.xhtml', entry.filename):
                    if b'bookorbit:chapter-lock' not in data:
                        data = normalize_chapter(data)
                dst.writestr(entry.filename, data)
        validate_epub(staged, LIBRARY_EPUB_LIMIT)
        if previous_art and saved_cover(staged) != previous_art:
            raise EpubPolicyError('Saved artwork changed during update')
        os.replace(staged, output)
