import { computed, ref } from 'vue'
import { useDisplaySettings } from './useDisplaySettings'

const key = 'bookorbit:cover-visibility'
const override = ref<boolean | null>(null)
let owner: number | undefined

export function setCoverSessionUser(id?: number) {
  owner = id
  override.value = null
  try {
    const saved = sessionStorage.getItem(key)
    if (id !== undefined && saved === id + ':hidden') override.value = true
    else if (id !== undefined && saved === id + ':visible') override.value = false
    else sessionStorage.removeItem(key)
  } catch {
    // Storage may be disabled. Keep the override in memory.
  }
}

export function useSessionCoverVisibility() {
  const { hideSensitiveCovers: preference } = useDisplaySettings()
  const hideSensitiveCovers = computed(() => override.value ?? preference?.value ?? false)
  const overridden = computed(() => hideSensitiveCovers.value !== Boolean(preference?.value))

  function toggle() {
    override.value = overridden.value ? null : !hideSensitiveCovers.value
    try {
      if (override.value === null || owner === undefined) sessionStorage.removeItem(key)
      else sessionStorage.setItem(key, owner + (override.value ? ':hidden' : ':visible'))
    } catch {
      // The in-memory choice still applies to every mounted browser.
    }
  }

  return { hideSensitiveCovers, overridden, toggle }
}
