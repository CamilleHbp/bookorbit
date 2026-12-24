import configparser
import io
from pathlib import Path
from urllib.parse import urlsplit

from chapter_dates import chapter_edit_date, page_identity
from safe_transport import BrowserVerification, ConfigurationError, PolicyError, validate_url

SAFE_OPTIONS = frozenset('''
use_flaresolverr_proxy username password is_adult user_agent include_images include_titlepage include_tocpage
include_subject_tags extratags extra_valid_entries extra_titlepage_entries titlepage_entries
replace_metadata add_to_replace_metadata add_to_extra_valid_entries add_to_extra_titlepage_entries
add_to_extratags add_to_include_subject_tags keep_summary_html keep_html_attrs keep_empty_tags
remove_tags replace_tags_with_spans remove_class_chapter strip_chapter_numbers add_chapter_numbers
chapter_title_strip_pattern chapter_title_def_pattern chapter_title_add_pattern
mark_new_chapters output_css sort_ships sort_ships_splits collect_series
always_login adult_view authors_are_multi author include_author_notes
dedup_img_files include_appendices legend_spoilers show_spoiler_tags show_timestamps show_nsfw_cover_images
'''.split())

MASK = '********'


def merge_configuration(previous, incoming=None, edits=None, redact=False):
    old = configparser.ConfigParser(interpolation=None, strict=True)
    old.read_string(validate_ini(previous))
    parser = configparser.ConfigParser(interpolation=None, strict=True)
    parser.read_string(validate_ini(previous if incoming is None else incoming))
    for section in parser.sections():
        for option in ('username', 'password'):
            if parser.get(section, option, fallback=None) == MASK:
                parser.set(section, option, old.get(section, option, fallback=''))
    if edits is not None:
        if not isinstance(edits, dict) or set(edits) - {'section', 'username', 'password', 'isAdult'}:
            raise ConfigurationError('Invalid structured configuration edit')
        section = edits.get('section', 'defaults')
        if not isinstance(section, str) or not section or len(section) > 255 or any(c in section for c in '\r\n[]'):
            raise ConfigurationError('Invalid configuration section')
        if not parser.has_section(section):
            parser.add_section(section)
        for field, option in [('username', 'username'), ('password', 'password'), ('isAdult', 'is_adult')]:
            if field not in edits or field == 'password' and edits[field] == MASK:
                continue
            value = edits[field]
            if field == 'isAdult':
                if not isinstance(value, bool):
                    raise ConfigurationError('Invalid adult-content preference')
                value = 'true' if value else 'false'
            if not isinstance(value, str) or len(value) > 4096 or '\n' in value or '\r' in value:
                raise ConfigurationError('Invalid configuration value')
            parser.set(section, option, value)
    if redact:
        for section in parser.sections():
            for option in ('username', 'password'):
                if parser.get(section, option, fallback=''):
                    parser.set(section, option, MASK)
    output = io.StringIO()
    parser.write(output)
    return validate_ini(output.getvalue())


def validate_ini(text):
    if not isinstance(text, str) or len(text.encode('utf-8')) > 65536:
        raise ConfigurationError('Configuration limit exceeded')
    parser = configparser.ConfigParser(interpolation=None, strict=True)
    try:
        parser.read_string(text)
    except configparser.Error as error:
        raise ConfigurationError('Invalid configuration syntax') from error
    if parser.defaults() or len(parser.sections()) > 100:
        raise ConfigurationError('Use explicit configuration sections')
    for section in parser.sections():
        if len(section) > 4096:
            raise ConfigurationError('Invalid configuration section')
        for option, value in parser.items(section, raw=True):
            if option not in SAFE_OPTIONS or len(value) > 16384:
                raise ConfigurationError('Unsupported advanced configuration option: ' + option)
            if option == 'use_flaresolverr_proxy' and value.lower() not in ('true', 'false'):
                raise ConfigurationError('use_flaresolverr_proxy must be true or false')
    return text


class StoriesOnlineMembershipExpired(ConfigurationError):
    code = 'storiesonline_membership_expired'


class StoriesOnlinePreview(ConfigurationError):
    code = 'access_denied'


def check_storiesonline_notice(url, content):
    if urlsplit(url).hostname not in ('storiesonline.net', 'www.storiesonline.net'):
        return
    if b'Membership Expired' not in content[:8192] and b'/doc/Premier_Services_Details' not in content:
        return
    from bs4 import BeautifulSoup
    page = BeautifulSoup(content, 'html.parser')
    if (page.title and page.title.get_text(strip=True).casefold() == 'storiesonline: membership expired!'
            and any(h.get_text(' ', strip=True).casefold() == 'your paid premier membership has expired'
                    for h in page.find_all('h3'))):
        raise StoriesOnlineMembershipExpired('StoriesOnline requires a membership decision')
    for notice in page.select('article h4.end#theend, article div.notice'):
        message = ' '.join(notice.stripped_strings).casefold()
        message = ' '.join(message.split())
        if (message in ('rest of this story requires a premier membership', 'for the rest of this story you need a premier membership')
                and notice.select_one('a[href$="/doc/Premier_Services_Details"]')):
            raise StoriesOnlinePreview('StoriesOnline returned a partial story')



def make_configuration(url, ini, transport):
    import fanficfare
    from fanficfare import adapters, exceptions
    from fanficfare.configurable import Configuration
    from fanficfare.fetchers.base_fetcher import Fetcher, FetcherResponse
    from fanficfare.fetchers import SleepDecorator

    royalroad = validate_url(url)[1].removeprefix('www.') in ('royalroad.com', 'royalroadl.com')

    class ControlledFetcher(Fetcher):
        def get_cookiejar(self, filename=None, mozilla=False):
            if filename:
                raise PolicyError('Cookie files are disabled', code='configuration_blocked')
            transport.cookies.autosave = False
            return transport.cookies

        def set_cookiejar(self, cookiejar):
            raise PolicyError('Cookie storage must use the website connection', code='configuration_blocked')

        def request(self, method, url, headers=None, parameters=None):
            if royalroad and method == 'POST' and validate_url(url)[1] != 'www.royalroad.com':
                raise PolicyError('Unexpected Royal Road form destination', code='configuration_blocked')
            status, content, redirected = transport.request(method, url, parameters, headers)
            if status >= 400:
                raise exceptions.HTTPErrorFFF(url, status, 'Source request failed', content)
            if royalroad and validate_url(redirected)[1].removeprefix('www.') == 'royalroad.com':
                if b'id="anubis_challenge"' in content or b"<title>Making sure you're not a bot" in content:
                    raise BrowserVerification('Royal Road requires browser verification')
                requested_path = urlsplit(url).path.lower()
                final_path = urlsplit(redirected).path.lower()
                if (method == 'POST' and requested_path == final_path == '/account/login' and
                        b'cf-turnstile-response' in content and b'g-recaptcha-response' in content):
                    raise BrowserVerification('Royal Road returned a sign-in form that requires browser verification')
                if requested_path.startswith('/fiction/') and final_path == '/account/login':
                    raise exceptions.FailedToLogin(url, 'Royal Road requires a signed-in session for this story')
            watched = configuration.chapter_date_url
            if watched and method == 'GET' and page_identity(watched) == page_identity(url):
                configuration.chapter_modified_at = chapter_edit_date(content, watched, redirected)
            check_storiesonline_notice(redirected, content)
            return FetcherResponse(content, redirected)

    class ControlledConfiguration(Configuration):
        chapter_date_url = None
        chapter_modified_at = None

        def get_config(self, sections, key, default=''):
            if key in ('username', 'password'):
                # Credentials are literal input, not INI templates or booleans.
                for section in sections:
                    try:
                        return self.get(section, key, raw=True)
                    except (configparser.NoOptionError, configparser.NoSectionError):
                        pass
                return default
            return super().get_config(sections, key, default)

        def get_fetcher(self, make_new=False):
            if self.fetcher is None:
                self.fetcher = ControlledFetcher(self.getConfig, self.getConfigList)
                if royalroad:
                    self.sleeper = SleepDecorator()
                    self.sleeper.decorate_fetcher(self.fetcher)
            return self.fetcher

        def _read_file_opener(self, _filename):
            raise PolicyError('Configuration file references are disabled', code='configuration_blocked')

        def set_sleep_override(self, _value):
            return None

    configuration = ControlledConfiguration(adapters.getConfigSectionsFor(url), 'epub')
    with (Path(fanficfare.__file__).parent / 'defaults.ini').open(encoding='utf-8') as defaults:
        configuration.read_file(defaults)
    configuration.read_file(io.StringIO('[defaults]\ninclude_images: true\n[fiction.live]\ndedup_img_files: true\ninclude_appendices: true\nlegend_spoilers: true\nshow_nsfw_cover_images: true\n'))
    if hasattr(transport, 'enable_for') and validate_url(url)[1].removeprefix('www.') == 'scribblehub.com':
        configuration.read_file(io.StringIO('[defaults]\nuse_flaresolverr_proxy: auto\n'))
    configuration.read_file(io.StringIO(validate_ini(ini)))
    if not configuration.has_section('overrides'):
        configuration.add_section('overrides')
    overrides = {
        'force_https': 'true', 'use_browser_cache': 'false', 'use_basic_cache': 'false',
        'use_nsapa_proxy': 'false', 'use_cloudscraper': 'false',
        'zip_output': 'false', 'make_directories': 'false', 'continue_on_chapter_error': 'false',
        'do_update_hook': 'false', 'pre_process_cmd': '', 'post_process_cmd': '',
        'output_filename': 'output.epub', 'always_overwrite': 'true',
        'no_image_processing': 'false', 'no_image_processing_regexp': '',
        'image_max_size': '1600, 1600', 'convert_images_to': 'webp',
    }
    for key, value in overrides.items():
        configuration.set('overrides', key, value)
    configuration.reset_cached_config()
    return configuration
