export type SidebarVersionUi = {
  currentLabel: string
  currentHref: string | null
  /** Shows the external release arrow beside the current version. */
  showUpdate: boolean
  updateVersionLabel: string
  updateHref: string
}

const GITHUB_RELEASES_BASE = 'https://github.com/bookorbit/bookorbit/releases'
const FORK_COMMITS = 'https://github.com/CamilleHbp/bookorbit/commit'
const GITHUB_COMMIT_BASE = 'https://github.com/bookorbit/bookorbit/commit'

function isVersionTag(value: string): boolean {
  return /^v\d+\.\d+\.\d+$/.test(value)
}

function extractSha(value: string): string | null {
  const match = value.match(/^(?:sha-)?([0-9a-f]{7,40})$/i)
  return match ? (match[1] ?? null) : null
}

function normalizeVersionLabel(value: string): string {
  const normalized = value.trim()
  if (!normalized) return ''
  const sha = extractSha(normalized)
  if (sha) return `sha-${sha.slice(0, 12)}`
  return normalized
}

export function buildSidebarVersionUi(version: string, updateAvailable: boolean | null, latestVersion: string | null): SidebarVersionUi {
  const currentRaw = version.trim()
  const latestRaw = (latestVersion ?? '').trim()
  const currentIsTag = isVersionTag(currentRaw)
  const currentSha = extractSha(currentRaw)
  const currentLabelBase = normalizeVersionLabel(currentRaw)
  const fork = /^sha-[a-f0-9]{8}$/.test(currentRaw)
  const forkUpdate = fork && /^sha-[a-f0-9]{8}$/.test(latestRaw)
  const commitBase = fork ? FORK_COMMITS : GITHUB_COMMIT_BASE
  const showUpdate = Boolean(updateAvailable && latestRaw && currentLabelBase && (currentIsTag || forkUpdate))

  return {
    currentLabel: currentLabelBase,
    currentHref: currentIsTag ? `${GITHUB_RELEASES_BASE}/tag/${currentRaw}` : currentSha ? `${commitBase}/${currentSha}` : null,
    showUpdate,
    updateVersionLabel: normalizeVersionLabel(latestRaw),
    updateHref: forkUpdate
      ? FORK_COMMITS + '/' + latestRaw.slice(4)
      : isVersionTag(latestRaw)
        ? `${GITHUB_RELEASES_BASE}/tag/${latestRaw}`
        : `${GITHUB_RELEASES_BASE}/latest`,
  }
}
