"""Apply the account's approved vocabulary before writing EPUB subjects."""
import unicodedata
import re


def key(value):
    return ' '.join(unicodedata.normalize('NFC', value).split()).lower()


ORIGINAL_WORK = {'original work', 'original works', 'original fiction', 'original-work', 'original-fiction'}


BROAD = {'m/m', 'f/f', 'f/m', 'm/f', 'male/male', 'female/female',
         'female/male', 'male/female', 'gen', 'multi', 'other'}


FORUM_SOURCES = {'forums.spacebattles.com', 'forums.sufficientvelocity.com', 'forum.questionablequesting.com'}
UPDATE_LABEL = re.compile(r'last update(?: year/month)?: [0-9]{4}/[0-9]{2}(?:/[0-9]{2})?')


def generated_update_label(source, label):
    return (source.removeprefix('www.') in FORUM_SOURCES and label['field'] in ('tags', 'genres')
            and UPDATE_LABEL.fullmatch(key(label['value'])) is not None)


def resolve(source, labels, rules):
    general, specific, shared = {}, {}, {}
    for rule in rules:
        index = (rule['field'], key(rule['value']))
        if rule['field'] in ('tags', 'genres'):
            if rule['source'] is None or index[1] not in shared:
                shared[index[1]] = rule
        elif rule['source'] is None:
            general[index] = rule
        elif rule['source'] == source:
            specific[index] = rule
    blocked = {key(item['value']) for item in labels if item['field'] == 'characters'
               or (item['field'] == 'relationships' and key(item['value']) not in BROAD)}
    targets, pending, categories = {}, set(), {'fandoms': [], 'characters': [], 'relationships': [], 'warnings': [], 'rating': ''}
    for item in labels:
        field, value = item['field'], key(item['value'])
        if not value:
            continue
        rule = shared.get(value) if field in ('tags', 'genres') else specific.get((field, value), general.get((field, value)))
        if field == 'characters' or (field == 'relationships' and value not in BROAD) or (field in ('tags', 'genres') and value in blocked):
            if rule is not None and not rule.get('unresolved'):
                for target in rule['targets']:
                    if target['field'] == 'tags' and target['name'].startswith('fandom.'):
                        targets[('tags', target['name'])] = target
                        if target['name'] not in categories['fandoms']:
                            categories['fandoms'].append(target['name'])
            continue
        if (rule is None or rule.get('unresolved')) and field == 'fandoms' and value in ORIGINAL_WORK:
            continue
        if rule is None or rule.get('unresolved'):
            pending.add((field, value))
            continue
        for target in rule['targets']:
            targets[(target['field'], target['name'])] = target
            if field in ('fandoms', 'relationships', 'warnings') and target['name'] not in categories[field]:
                categories[field].append(target['name'])
            if field == 'rating':
                categories['rating'] = target['name']
    return {'tags': [t['name'] for t in targets.values() if t['field'] == 'tags'],
            'genres': [t['name'] for t in targets.values() if t['field'] == 'genres'],
            'categories': categories, 'pendingLabelCount': len(pending)}


def install(story, source, policy):
    original = story.getSubjectTags
    def snapshot():
        labels = [{'field': 'tags', 'value': value} for value in original()]
        for field, name in [('genres', 'genre'), ('fandoms', 'category'), ('characters', 'characters'), ('relationships', 'ships'), ('warnings', 'warnings')]:
            labels.extend({'field': field, 'value': value} for value in story.getList(name))
        rating = story.getMetadata('rating')
        if rating:
            labels.append({'field': 'rating', 'value': rating})
        # Forum adapters generate a new date label on each update. Story dates
        # already have dedicated metadata and must not create recurring tag reviews.
        labels = [label for label in labels if not generated_update_label(source, label)]
        # The preview contract only carries versions of configured rulebooks.
        version = {'labelMappingVersion': policy['version']} if policy['version'] > 0 else {}
        return {**resolve(source, labels, policy['rules']), 'rawLabels': labels, **version}
    def subjects(*args, **kwargs):
        resolved = snapshot()
        return list(dict.fromkeys(resolved['tags'] + resolved['genres']))
    story.getSubjectTags = subjects
    story.bookorbit_matched_labels = snapshot


def matched_preview(story, preview):
    snapshot = getattr(story, 'bookorbit_matched_labels', None)
    return {**preview, **snapshot()} if snapshot else preview
