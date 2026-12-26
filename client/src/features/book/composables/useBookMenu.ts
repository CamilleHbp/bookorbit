import { ref } from 'vue'

export function useBookMenu(selectionMode: () => boolean) {
  const menuOpen = ref(false)

  function handleContextMenu(event: MouseEvent) {
    if (selectionMode() || event.defaultPrevented) return
    const target = event.target
    if (target instanceof Element && target.closest('a[href], input, textarea, [contenteditable="true"]')) return
    event.preventDefault()
    menuOpen.value = true
  }

  return { menuOpen, handleContextMenu }
}
