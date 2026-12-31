import { afterEach, expect, it } from 'vitest'
import { getDisplayPreferencesSnapshot, useDisplaySettings } from '../useDisplaySettings'
import { setCoverSessionUser, useSessionCoverVisibility } from '../useSessionCoverVisibility'
import { useCoverVersions } from '@/features/book/composables/useCoverVersions'

const { hideSensitiveCovers } = useDisplaySettings()
const original = hideSensitiveCovers.value
afterEach(() => {
  setCoverSessionUser()
  hideSensitiveCovers.value = original
})

it.each([true, false])('keeps the saved preference %s across toggles and reloads', (saved) => {
  hideSensitiveCovers.value = saved
  setCoverSessionUser(42)
  const { toggle, overridden } = useSessionCoverVisibility()
  const { coverUrl } = useCoverVersions()
  toggle()
  expect(overridden.value).toBe(true)
  expect(coverUrl(1).includes('hideSensitive=true')).toBe(!saved)
  expect(getDisplayPreferencesSnapshot().hideSensitiveCovers).toBe(saved)
  setCoverSessionUser(42)
  expect(overridden.value).toBe(true)
  toggle()
  expect(overridden.value).toBe(false)
  expect(coverUrl(1).includes('hideSensitive=true')).toBe(saved)
  toggle()
  setCoverSessionUser(7)
  expect(overridden.value).toBe(false)
  toggle()
  setCoverSessionUser()
  setCoverSessionUser(7)
  expect(overridden.value).toBe(false)
})
