import { normalizeSearch } from './field-listbox'

export function tagFilterOptions(names: string[], query: string) {
  const options = new Set<string>()
  const needle = normalizeSearch(query.trim())
  for (const name of names) {
    for (let i = name.indexOf('.'); i !== -1; i = name.indexOf('.', i + 1)) {
      const parent = name.slice(0, i)
      if (parent && normalizeSearch(parent).includes(needle)) options.add(parent)
    }
    options.add(name)
  }
  return [...options]
}
