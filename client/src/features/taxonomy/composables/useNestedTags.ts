import { ref, watch } from 'vue'
import { storage } from '@/services/storage'

const key = 'bookorbit:showNestedTags'
const showNestedTags = ref(storage.get<boolean>(key, false) === true)
watch(showNestedTags, (value) => storage.set(key, value))

export function useNestedTags() {
  return { showNestedTags }
}
