import { expect, it } from 'vitest'

import { tagFilterOptions } from '../sort-filter/tag-filter-options'

it('offers each parent once even when only nested tags exist', () => {
  expect(tagFilterOptions(['web-serial.sf.space', 'web-serial.sf', 'web-serial.other'], '')).toEqual([
    'web-serial',
    'web-serial.sf',
    'web-serial.sf.space',
    'web-serial.other',
  ])
})

it('omits parents that do not match the search', () => {
  expect(tagFilterOptions(['web-serial.sf.space'], 'SF')).toEqual(['web-serial.sf', 'web-serial.sf.space'])
})
