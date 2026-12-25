import { expect, it } from 'vitest'
import { leafLabels } from './leaf-labels'

it('keeps the most specific labels without changing stored names or sibling order', () => {
  const genres = ['Science Fiction', 'Fantasy', 'science-fiction.space-opera', 'fantasy.LitRPG', 'fantasy.dark', 'Adventure']
  expect(leafLabels(genres, 'genre')).toEqual(genres.slice(2))
  expect(genres).toHaveLength(6)
  expect(leafLabels(['pov.third-person', 'pov.third-person.limited', 'theme.war', 'theme.warfare'], 'tag')).toEqual([
    'pov.third-person.limited',
    'theme.war',
    'theme.warfare',
  ])
})
