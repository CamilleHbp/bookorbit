"""Complete editions published by Michael J. Cropo on his own website."""
import hashlib
import posixpath
from urllib.parse import unquote
import re
from pathlib import Path
from zipfile import ZipFile

from xml.dom import minidom
from epub_policy import validate_epub, LIBRARY_EPUB_LIMIT
from safe_transport import PolicyError

RASTER_IMAGES = {'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'}
SITE = 'aspartanswarchronicles.com'
ROOT = 'https://' + SITE + '/files/books/'
EDITIONS = {
    ROOT + '1/1-Time_of_Eden_and_Elves_Michael_J_Cropo.epub': 'Time of Eden and Elves',
    ROOT + '3/3-Discovery_Michael_J_Cropo.epub': 'Discovery',
    ROOT + '5/5-Wolves_and_Dragons_of_the_Blood_Revelations_Michael_J_Cropo.epub': 'Wolves and Dragons of the Blood: Revelations',
}
DC = 'http://purl.org/dc/elements/1.1/'
OPF = 'http://www.idpf.org/2007/opf'
STAMP = 'bookorbit:publisher-sha256'


def parse(data):
    if len(data) > 2 * 1024 * 1024:
        raise PolicyError('Publisher metadata exceeds its size limit', code='publisher_edition_changed')
    text = data.decode('utf-8-sig')
    if '<!DOCTYPE' in text or '<!ENTITY' in text or '\0' in text:
        raise PolicyError('Unexpected XML declaration', code='invalid_epub')
    return minidom.parseString(text)


def package(archive):
    container = parse(archive.read('META-INF/container.xml'))
    path = container.getElementsByTagNameNS('*', 'rootfile')[0].getAttribute('full-path')
    return path, parse(archive.read(path))


def value(node):
    return ''.join(c.data for c in node.childNodes if c.nodeType in (c.TEXT_NODE, c.CDATA_SECTION_NODE)).strip()


# Publisher files already have their own layout. Only redirect ordinary local
# image references, and retain the original edition if any use is ambiguous.
IMAGE_SRC = re.compile(rb'(\ssrc\s*=\s*)(["\x27])([a-zA-Z0-9_./-]+)\2')


def redirect_images(data, path, aliases):
    def replace(match):
        source = match[3].decode()
        target = aliases.get(posixpath.normpath(posixpath.join(posixpath.dirname(path), source)))
        if not target:
            return match[0]
        relative = posixpath.relpath(target, posixpath.dirname(path) or '.')
        return match[1] + match[2] + relative.encode() + match[2]

    return IMAGE_SRC.sub(replace, data)


def shared_images(archive, name, doc):
    if any(n.endswith(('.js', 'signatures.xml', 'encryption.xml')) for n in archive.namelist()):
        return {}
    paths = {}
    aliases = {}
    removed = set()
    protected = {node.getAttribute('content') for node in doc.getElementsByTagNameNS(OPF, 'meta')}
    for node in doc.getElementsByTagName('*'):
        for attr in ('idref', 'fallback', 'refines', 'media-overlay'):
            if node.hasAttribute(attr):
                protected.add(node.getAttribute(attr).lstrip('#'))
    seen = set()
    for item in doc.getElementsByTagNameNS(OPF, 'item'):
        kind = item.getAttribute('media-type')
        href = item.getAttribute('href')
        if kind not in RASTER_IMAGES or not re.fullmatch(r'[a-zA-Z0-9_./-]+', href):
            continue
        path = posixpath.normpath(posixpath.join(posixpath.dirname(name), href))
        if path in seen:
            return {}
        seen.add(path)
        if path not in archive.NameToInfo:
            continue
        key = (kind, hashlib.sha256(archive.read(path)).digest())
        target = paths.setdefault(key, path)
        if target != path and item.getAttribute('id') not in protected and set(item.attributes.keys()) == {'id', 'href', 'media-type'}:
            aliases[path] = target
            removed.add(item)
    if not aliases:
        return {}
    filenames = {posixpath.basename(path).encode() for path in aliases}
    for node in doc.getElementsByTagName('*'):
        if node not in removed and any(posixpath.basename(node.getAttribute(a)).encode() in filenames for a in ('href', 'src')):
            return {}
    for path in archive.namelist():
        if path == name or not path.lower().endswith(('.html', '.xhtml', '.htm', '.css', '.svg', '.xml', '.ncx', '.smil', '.opf')):
            continue
        data = archive.read(path)
        if re.search(rb'<(?:script|base)\b|xml:base|\[\s*src\b', data, re.I):
            return {}
        if path.lower().endswith(('.html', '.xhtml', '.htm')):
            data = redirect_images(data, path, aliases)
        if filenames.intersection(re.findall(rb'[\w.-]+', unquote(data.decode('utf-8', 'replace')).encode())):
            return {}
    for item in removed:
        item.parentNode.removeChild(item)
    return aliases



def edition(request, transport):
    url = request['url']
    operation = request['operation']
    if operation not in ('preview', 'download', 'update', 'refresh'):
        raise PolicyError('Unsupported publisher operation', code='runtime_unavailable')
    status, data, final = transport.request('GET', url)
    if status != 200 or final != url:
        raise PolicyError('Publisher did not return the requested edition', code='publisher_edition_changed')
    digest = hashlib.sha256(data).hexdigest()
    path = Path('publisher.epub')
    path.write_bytes(data)
    validate_epub(path)
    with ZipFile(path) as archive:
        name, doc = package(archive)
        title = value(doc.getElementsByTagNameNS(DC, 'title')[0])
        authors = [value(n) for n in doc.getElementsByTagNameNS(DC, 'creator')]
        if title.casefold() != EDITIONS[url].casefold() or 'Michael J. Cropo' not in authors:
            raise PolicyError('The publisher returned a different book', code='publisher_edition_changed')
        # The EPUB spine also contains front matter and splits long chapters.
        # The publisher numbers the story chapters in a separate public index.
        from bs4 import BeautifulSoup
        number = url.split('/')[-2]
        index_url = f'https://{SITE}/files/chapters/{number}/index.html'
        status, index, final = transport.request('GET', index_url)
        if status != 200 or final != index_url:
            raise PolicyError('Publisher chapter list is unavailable', code='publisher_edition_changed')
        numbers = [int(value) for link in BeautifulSoup(index, 'html.parser').select('a[href$=".doc"]')
                   for value in re.findall(r'Chapter (\d+)', link.get_text(strip=True), re.I)]
        numbers = sorted(set(numbers))
        if not numbers or numbers != list(range(1, len(numbers) + 1)):
            raise PolicyError('Publisher chapter list is incomplete', code='publisher_edition_changed')
        count = len(numbers) + (number == '3')  # Discovery begins with an unnumbered prologue.

        preview = dict(canonicalUrl=url, site=SITE, title=title, authors=authors, description='', chapterCount=count,
                       wordCount=None, status='', tags=[], rawLabels=[])
        version = (request.get('tagMatching') or {}).get('version')
        if version:
            preview['labelMappingVersion'] = version
        if operation == 'preview':
            return preview
        if operation in ('update', 'refresh'):
            validate_epub('input.epub', LIBRARY_EPUB_LIMIT)
            with ZipFile('input.epub') as saved:
                _, previous = package(saved)
                if url not in [value(n) for n in previous.getElementsByTagNameNS(DC, 'source')]:
                    return {'reviewRequired': 'identity_mismatch', 'preview': preview}
                if any(n.getAttribute('name') == STAMP and n.getAttribute('content') == digest
                       for n in previous.getElementsByTagNameNS(OPF, 'meta')):
                    return {'preview': preview, 'output': 'input.epub', 'unchangedEdition': True}
        metadata = doc.getElementsByTagNameNS(OPF, 'metadata')[0]
        source = doc.createElementNS(DC, 'dc:source')
        source.setAttribute('xmlns:dc', DC)
        source.appendChild(doc.createTextNode(url))
        metadata.appendChild(source)
        stamp = doc.createElementNS(OPF, 'meta')
        stamp.setAttribute('xmlns', OPF)
        stamp.setAttribute('name', STAMP)
        stamp.setAttribute('content', digest)
        metadata.appendChild(stamp)
        aliases = shared_images(archive, name, doc)
        with ZipFile('output.epub', 'w') as out:
            for item in archive.infolist():
                if item.filename in aliases:
                    continue
                payload = doc.toxml(encoding='utf-8') if item.filename == name else archive.read(item)
                if aliases and item.filename.lower().endswith(('.html', '.xhtml', '.htm')):
                    payload = redirect_images(payload, item.filename, aliases)
                out.writestr(item, payload)
        validate_epub('output.epub')
    return {'preview': preview, 'output': 'output.epub'}
