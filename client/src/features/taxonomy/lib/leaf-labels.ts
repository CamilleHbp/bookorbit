export function leafLabels(names: readonly string[], kind: 'genre' | 'tag') {
  const paths = kind === 'genre' ? names.map((name) => name.toLowerCase().replaceAll(' ', '-')) : names
  const parents = new Set<string>()
  for (const path of paths) {
    for (let dot = path.indexOf('.'); dot >= 0; dot = path.indexOf('.', dot + 1)) parents.add(path.slice(0, dot))
  }
  return names.filter((_, index) => !parents.has(paths[index]!))
}
