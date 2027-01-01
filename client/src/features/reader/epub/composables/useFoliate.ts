import { onUnmounted, ref } from 'vue'
import { api, getAccessToken } from '@/lib/api'
import { i18n } from '@/i18n'
import { useFoliateAnnotations } from './useFoliateAnnotations'
import { getSelectionAnchor, useFoliateSelection, type SelectionDetail } from './useFoliateSelection'
import { useFoliateInput } from './useFoliateInput'
import { ensureMediaOverlayActiveClass } from '../../media-overlay/lib/media-overlay-highlight'
import { scalePublisherFontSizes } from '../lib/publisher-font-sizes'
import { fixPublisherUnitlessLengths } from '../lib/publisher-unitless-lengths'
import { markBookAlignment } from '../lib/book-alignment'
import type { EpubBookInfo, EpubReaderSettings, EpubReadingRevision, CanonicalReadingState, ReadingAnchor } from '@bookorbit/types'
import { loadRevisionBook } from './reader-revision-book'
import { captureAnnotationAnchor, captureNativeAnchor, restoreNativeAnchor, type AnchorView } from './reader-native-anchor'
import { createAnnotationProjector } from './reader-annotation-projection'
import { readingCopyIdentity, readingDeviceIdentity } from '../../shared/composables/reading-event-identity'

export interface RelocateDetail {
  reason?: string
  readingAnchor?: ReadingAnchor | null
  readingLibraryId?: number
  readingResetGeneration?: number
  restoration?: boolean
  restoring?: boolean
  cfi?: string | null
  /** What the page shows; null in a fixed layout, whose pages are shown whole. */
  range?: Range | null
  fraction?: number
  index?: number
  source?: string | null
  koboLocationType?: string | null
  koboLocationValue?: string | null
  contentSourceProgressPercent?: number | null
  koreaderProgress?: string | null
  total?: number
  tocItem?: { label?: string; href?: string }
  section?: { current: number; total: number }
  location?: { current: number; next: number; total: number }
  time?: { section: number; total: number }
}

export interface FoliateRenderer {
  heads?: HTMLElement[]
  feet?: HTMLElement[]
  setStyles?: (css: string) => void
  setAttribute: (name: string, value: string) => void
  removeAttribute: (name: string) => void
  getContents?: () => { index: number; doc?: Document }[]
}

export interface FoliateLocationContext {
  chapterTitle: string | null
  fraction: number | null
}

export interface EpubOpenOptions {
  onPositionRecovery?: (quality: 'relocated' | 'approximate' | 'unresolved') => void
  trackReading?: boolean
  restoreCanonical?: boolean
  fixedLayoutSpread?: EpubReaderSettings['fixedLayoutSpread']
}

type FoliateFetchFile = ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) & {
  toString: () => string
  [Symbol.toPrimitive]: () => string
}

function isResolvedNavigation(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && typeof (value as { index?: unknown }).index === 'number')
}

function isFixedLayoutBook(book: unknown): boolean {
  return Boolean(book && typeof book === 'object' && (book as { rendition?: { layout?: unknown } }).rendition?.layout === 'pre-paginated')
}

function applyEpubOpenOptions(book: unknown, options: EpubOpenOptions | undefined) {
  if (!book || typeof book !== 'object') return
  if (options?.fixedLayoutSpread !== 'none') return
  if (!isFixedLayoutBook(book)) return

  const epubBook = book as { rendition?: Record<string, unknown> }
  epubBook.rendition = {
    ...epubBook.rendition,
    spread: 'none',
  }
}

function makeFoliateFetchFile(): FoliateFetchFile {
  const fetchFile = ((input: RequestInfo | URL, init?: RequestInit) => api(input, init)) as FoliateFetchFile
  const currentToken = () => getAccessToken() ?? ''
  fetchFile.toString = currentToken
  fetchFile[Symbol.toPrimitive] = currentToken
  return fetchFile
}

export interface FoliateMediaOverlay extends EventTarget {
  start: (index?: number, filter?: (item: { text: string }, i: number, items: { text: string }[]) => boolean) => Promise<boolean>
  pause: () => void
  resume: () => void
  stop: () => void
  next: () => void
  prev: () => void
  setRate: (rate: number) => void
  setVolume: (volume: number) => void
}

export interface FoliateOpenOptions extends EpubOpenOptions {
  cfi?: string | null
  fallbackFraction?: number
  mediaOverlayFragment?: string | null
  mediaOverlaySectionIndex?: number | null
}

export function useFoliate(
  container: () => HTMLElement | null,
  onRelocate?: (detail: RelocateDetail) => void,
  onApplyStyles?: (renderer: FoliateRenderer) => void,
  onMiddleTap?: () => void,
  onChapterLoad?: (doc: Document, viewEl: HTMLElement) => void,
  canNavigate?: () => boolean,
) {
  const loading = ref(false)
  const error = ref<string | null>(null)
  const fraction = ref(0)
  const viewRef = ref<unknown>(null)
  const bookLanguage = ref<string>('en')
  const isFixedLayout = ref(false)
  const hasMediaOverlay = ref(false)
  let installedRevision: EpubReadingRevision | null = null
  let deliberateNavigation = false

  let onAnnotationClick: ((cfi: string, getAnchor: SelectionDetail['getAnchor']) => void) | null = null

  function setAnnotationClickHandler(fn: (cfi: string, getAnchor: SelectionDetail['getAnchor']) => void) {
    onAnnotationClick = fn
  }

  const annotations = useFoliateAnnotations()
  const selection = useFoliateSelection(() => viewRef.value)
  const input = useFoliateInput(
    () => viewRef.value,
    onMiddleTap,
    selection.handleSelectionEnd,
    selection.handleSelectionChange,
    canNavigate,
    selection.handleInteractionStart,
    selection.handleInteractionEnd,
  )

  async function loadScript() {
    if (customElements.get('foliate-view')) return
    const src = import.meta.env.DEV ? `/assets/foliate/view.js?v=${Date.now()}` : '/assets/foliate/view.js'
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement('script')
      script.type = 'module'
      script.src = src
      script.onload = () => setTimeout(resolve, 100)
      script.onerror = () => reject(new Error('Failed to load foliate/view.js'))
      document.head.appendChild(script)
    })
    await customElements.whenDefined('foliate-view')
  }

  async function open(
    bookId: number,
    fileId: number,
    format: string,
    optionsOrCfi: FoliateOpenOptions | string | null = {},
    fallbackFraction?: number,
    epubOptions?: EpubOpenOptions,
  ) {
    const options: FoliateOpenOptions =
      typeof optionsOrCfi === 'object' && optionsOrCfi !== null ? optionsOrCfi : { ...epubOptions, cfi: optionsOrCfi, fallbackFraction }
    const el = container()
    if (!el) return

    loading.value = true
    error.value = null
    isFixedLayout.value = false
    hasMediaOverlay.value = false

    let loadTimeoutId: ReturnType<typeof setTimeout> | undefined
    let initialNavigationPending = true
    let reading: { revision: EpubReadingRevision; state: CanonicalReadingState } | null = null

    try {
      await loadScript()

      const view = document.createElement('foliate-view') as HTMLElement & {
        renderer: FoliateRenderer
        open: (file: File) => Promise<void>
        goTo: (target: string | number) => Promise<unknown>
        goToFraction?: (f: number) => void | Promise<void>
        book?: { toc?: unknown[]; media?: { activeClass?: string } }
        getSectionFractions?: () => number[]
        prev?: () => void
        next?: () => void
        destroy?: () => void
        getCFI?: (index: number, range: Range) => string | null
        addAnnotation?: (ann: { value: string }) => void
        deleteAnnotation?: (ann: { value: string }) => void
        search?: (opts: { query: string }) => AsyncIterable<unknown>
        clearSearch?: () => void
        mediaOverlay?: FoliateMediaOverlay | null
        startMediaOverlay?: () => unknown
      }
      view.style.cssText = 'width:100%;height:100%;display:block;'
      closeView()
      el.innerHTML = ''
      el.appendChild(view)
      viewRef.value = view

      // Safety timeout: if the 'load' event never fires (e.g. service worker or
      // iframe restrictions on iOS), clear the loading state with a helpful message
      // so the UI doesn't get stuck forever.

      view.addEventListener('load', (e: Event) => {
        const detail = (e as CustomEvent).detail
        clearTimeout(loadTimeoutId)
        if (!initialNavigationPending) {
          loading.value = false
        }
        // The paginator's internal #view reference is updated in a microtask after the
        // 'load' event fires. Deferring to a macrotask ensures setStyles targets the
        // new chapter document, not the previous one.
        setTimeout(() => {
          if (onApplyStyles) onApplyStyles(view.renderer)
        }, 0)
        annotations.reAddAll(view)
        if (detail?.doc) {
          if (!isFixedLayout.value) markBookAlignment(detail.doc as Document)
          input.attachIframeClicks(detail.doc)
          onChapterLoad?.(detail.doc as Document, view as HTMLElement)
        }
      })

      view.addEventListener('draw-annotation', (e: Event) => {
        annotations.handleDrawAnnotationEvent(e as CustomEvent)
      })

      view.addEventListener('show-annotation', (e: Event) => {
        const detail = (e as CustomEvent).detail
        if (!detail?.value || !onAnnotationClick) return

        input.suppressNextTapNavigation()

        const range = detail.range as Range | undefined
        onAnnotationClick(detail.value as string, () => getSelectionAnchor(range))
      })

      view.addEventListener('relocate', (e: Event) => {
        const detail = (e as CustomEvent).detail
        fraction.value = detail?.fraction ?? 0
        if (import.meta.env.DEV) {
          console.info('[foliate.relocate]', {
            source: detail?.source ?? null,
            koboLocationType: detail?.koboLocationType ?? null,
            koboLocationValue: detail?.koboLocationValue ?? null,
            contentSourceProgressPercent: detail?.contentSourceProgressPercent ?? null,
            koreaderProgress: detail?.koreaderProgress ?? null,
            fraction: detail?.fraction ?? null,
            cfi: detail?.cfi ?? null,
          })
        }
        const restoration =
          initialNavigationPending || (!deliberateNavigation && detail.reason && !['page', 'scroll', 'snap'].includes(detail.reason))
        deliberateNavigation = false
        const readingAnchor =
          reading && !restoration && options?.trackReading !== false ? captureNativeAnchor(view as unknown as AnchorView, reading.revision) : null
        onRelocate?.({
          ...detail,
          restoring: initialNavigationPending,
          restoration: Boolean(restoration),
          readingAnchor,
          readingLibraryId: reading?.revision.libraryId,
          readingResetGeneration: reading?.state.resetGeneration,
        })
      })

      view.addEventListener('error', (e: Event) => {
        const detail = (e as CustomEvent).detail
        console.error('[foliate] error event', detail)
        clearTimeout(loadTimeoutId)
        error.value = detail?.message ?? 'Reader error'
        loading.value = false
      })

      loadTimeoutId = setTimeout(() => {
        if (loading.value) {
          error.value = i18n.global.t('reader.bookLoadTimeout')
          loading.value = false
        }
      }, 30_000)

      let shouldRestoreByFraction = false

      if (format === 'epub') {
        const makeRevisionBook = (window as unknown as { makeRevisionBook?: (file: File) => Promise<unknown> }).makeRevisionBook
        if (makeRevisionBook) {
          const loaded = await loadRevisionBook(bookId, fileId, options?.trackReading !== false)
          reading = loaded
          installedRevision = loaded.revision
          const book = await makeRevisionBook(loaded.file)
          const rawLang = (book as { metadata?: { language?: unknown } }).metadata?.language
          bookLanguage.value = typeof rawLang === 'string' && rawLang ? (rawLang.split('-')[0] ?? 'en').toLowerCase() : 'en'
          ensureMediaOverlayActiveClass(book)
          applyEpubOpenOptions(book, options)
          shouldRestoreByFraction = isFixedLayoutBook(book)
          isFixedLayout.value = shouldRestoreByFraction
          fixPublisherUnitlessLengths(book)
          if (!shouldRestoreByFraction) scalePublisherFontSizes(book)
          await view.open(book as never)
        } else {
          const infoRes = await api(`/api/v1/epub/${bookId}/info?fileId=${fileId}`)
          if (!infoRes.ok) throw new Error(`Failed to fetch EPUB info: ${infoRes.status}`)
          const bookInfo = await infoRes.json()
          const rawLang = (bookInfo as EpubBookInfo)?.metadata?.language
          bookLanguage.value = typeof rawLang === 'string' && rawLang ? (rawLang.split('-')[0] ?? 'en').toLowerCase() : 'en'
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const makeStreamingBook = (window as any).makeStreamingBook as
            | ((
                id: number,
                base: string,
                info: unknown,
                fetchFile: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
                bookType: null,
                fileId: number,
              ) => Promise<unknown>)
            | undefined
          if (!makeStreamingBook) throw new Error('makeStreamingBook not available')
          const book = await makeStreamingBook(bookId, '/api/v1/epub', bookInfo, makeFoliateFetchFile(), null, fileId)
          ensureMediaOverlayActiveClass(book)
          applyEpubOpenOptions(book, options)
          shouldRestoreByFraction = isFixedLayoutBook(book)
          isFixedLayout.value = shouldRestoreByFraction
          fixPublisherUnitlessLengths(book)
          if (!shouldRestoreByFraction) scalePublisherFontSizes(book)
          await view.open(book as never)
        }
      } else {
        const mimeType = format === 'pdf' ? 'application/pdf' : 'application/zip'
        const ext = format === 'pdf' ? 'pdf' : format === 'cbz' ? 'cbz' : format
        const res = await api(`/api/v1/books/files/${fileId}/serve`)
        if (!res.ok) throw new Error(`Failed to fetch book file: ${res.status}`)
        const blob = await res.blob()
        const file = new File([blob], `book-file-${fileId}.${ext}`, { type: mimeType })
        await view.open(file)
      }
      hasMediaOverlay.value = !!view.mediaOverlay
      if (onApplyStyles) onApplyStyles(view.renderer)
      const navigateTo = async (target: string | number | null | undefined) => {
        if (target === null || target === undefined) return false
        try {
          const result = await view.goTo(target)
          return isResolvedNavigation(result)
        } catch {
          return false
        }
      }

      let didNavigate = false
      if (reading?.state.anchor && options?.restoreCanonical !== false) {
        const acknowledgement = await restoreNativeAnchor(view as unknown as AnchorView, reading.state.anchor, reading.revision)
        didNavigate = acknowledgement !== null
        if (!acknowledgement) options?.onPositionRecovery?.('unresolved')
        else if (acknowledgement.quality !== 'exact') options?.onPositionRecovery?.(acknowledgement.quality)
        if (acknowledgement) {
          const deviceId = await readingDeviceIdentity()
          await api(`/api/v1/libraries/${reading.revision.libraryId}/files/${fileId}/reading-events/acknowledgements`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deviceId, copyId: readingCopyIdentity(), acknowledgement }),
          })
        }
      }
      if (!didNavigate && options.cfi && !shouldRestoreByFraction) {
        didNavigate = await navigateTo(options.cfi)
      }
      if (!didNavigate && options.fallbackFraction !== undefined && options.fallbackFraction > 0) {
        if (typeof view.goToFraction === 'function') {
          try {
            await view.goToFraction(options.fallbackFraction)
            didNavigate = true
          } catch {
            didNavigate = false
          }
        }
      }
      if (!didNavigate && options.fallbackFraction === 0) {
        didNavigate = await navigateTo(0)
      }
      if (!didNavigate && options.mediaOverlayFragment) {
        didNavigate = await navigateTo(options.mediaOverlayFragment)
      }
      if (!didNavigate && options.mediaOverlaySectionIndex !== null && options.mediaOverlaySectionIndex !== undefined) {
        didNavigate = await navigateTo(options.mediaOverlaySectionIndex)
      }
      if (!didNavigate) {
        await view.goTo(0).catch(() => {})
      }
      initialNavigationPending = false
      loading.value = false
    } catch (e) {
      console.error('[useFoliate]', e)
      clearTimeout(loadTimeoutId)
      error.value = e instanceof Error && e.message ? e.message : i18n.global.t('reader.failedToLoadBook')
      loading.value = false
    }
  }

  function closeView() {
    installedRevision = null
    const view = getViewEl()
    if (view?.close) view.close()
    else view?.destroy?.()
  }

  function getViewEl() {
    return viewRef.value as
      | (ReturnType<typeof document.createElement> & {
          prev?: () => void
          next?: () => void
          goTo?: (t: string | number) => Promise<unknown>
          goToFraction?: (f: number) => void | Promise<void>
          getSectionFractions?: () => number[]
          resolveNavigation?: (target: string | number) => { index?: number } | Promise<{ index?: number }>
          getTOCItemOf?: (target: string | number) => Promise<{ label?: string } | null>
          book?: { toc?: unknown[]; media?: { activeClass?: string } }
          renderer?: FoliateRenderer
          destroy?: () => void
          mediaOverlay?: FoliateMediaOverlay | null
          startMediaOverlay?: () => unknown
          close?: () => void
          lastLocation?: { range?: Range | null }
          resolveCFI?: (cfi: string) => { index: number; anchor: (doc: Document) => Range | null } | undefined
        })
      | null
  }

  /** Whether the place a CFI points at is on the page now. */
  function isShowing(cfi: string): boolean {
    const view = getViewEl()
    const page = view?.lastLocation?.range
    if (!page) return false
    try {
      const target = view?.resolveCFI?.(cfi)
      const content = view?.renderer?.getContents?.().find(({ index }) => index === target?.index)
      const place = content?.doc && target?.anchor(content.doc)
      return !!place && page.comparePoint(place.startContainer, place.startOffset) === 0
    } catch {
      return false
    }
  }

  async function getLocationContext(target: string): Promise<FoliateLocationContext> {
    const view = getViewEl()
    if (!view) return { chapterTitle: null, fraction: null }

    let chapterTitle: string | null = null
    let fraction: number | null = null

    try {
      const tocItem = await view.getTOCItemOf?.(target)
      const label = tocItem?.label
      chapterTitle = typeof label === 'string' && label.trim() ? label.trim() : null
    } catch {
      chapterTitle = null
    }

    try {
      const resolved = await Promise.resolve(view.resolveNavigation?.(target))
      const index = resolved?.index
      if (typeof index === 'number') {
        const fractions = view.getSectionFractions?.() ?? []
        const sectionFraction = fractions[index]
        if (typeof sectionFraction === 'number' && Number.isFinite(sectionFraction)) {
          fraction = Math.max(0, Math.min(1, sectionFraction))
        }
      }
    } catch {
      fraction = null
    }

    return { chapterTitle, fraction }
  }

  onUnmounted(() => {
    input.cleanup()
    closeView()
    viewRef.value = null
  })

  return {
    loading,
    error,
    fraction,
    bookLanguage,
    isFixedLayout,
    hasMediaOverlay,
    getMediaOverlay: (): FoliateMediaOverlay | null => getViewEl()?.mediaOverlay ?? null,
    startMediaOverlay: (): unknown => getViewEl()?.startMediaOverlay?.(),
    getMediaActiveClass: (): string | null => getViewEl()?.book?.media?.activeClass ?? null,
    view: viewRef,
    annotationProjector: () => {
      const view = getViewEl()
      return view && installedRevision ? createAnnotationProjector(view as unknown as AnchorView, installedRevision) : null
    },
    captureAnnotationAnchor: (cfi: string, text: string) => {
      const view = getViewEl()
      return view && installedRevision ? captureAnnotationAnchor(view as unknown as AnchorView, installedRevision, cfi, text) : null
    },
    open,
    prev: () => getViewEl()?.prev?.(),
    next: () => getViewEl()?.next?.(),
    goTo: (t: string | number) => {
      deliberateNavigation = true
      return getViewEl()?.goTo?.(t)
    },
    goToFraction: (f: number) => {
      deliberateNavigation = true
      return getViewEl()?.goToFraction?.(f)
    },
    goToSection: (i: number) => {
      deliberateNavigation = true
      return getViewEl()?.goTo?.(i)
    },
    getSectionFractions: (): number[] => getViewEl()?.getSectionFractions?.() ?? [],
    getChapters: (): unknown[] => getViewEl()?.book?.toc ?? [],
    getRenderer: (): FoliateRenderer | null => getViewEl()?.renderer ?? null,
    isShowing,
    getLocationContext: (target: string): Promise<FoliateLocationContext> => getLocationContext(target),
    addAnnotation: (cfi: string, color = '#FACC15', style = 'highlight', text?: string) =>
      annotations.addAnnotation(viewRef.value, cfi, color, style, text),
    pendingAnnotationCount: annotations.pendingAnnotationCount,
    addAnnotations: (anns: { cfi: string; color: string; style: string; text?: string }[]) => annotations.addAnnotations(viewRef.value, anns),
    deleteAnnotation: (cfi: string) => annotations.deleteAnnotation(viewRef.value, cfi),
    redrawAnnotation: (cfi: string, color: string, style: string) => annotations.redrawAnnotation(viewRef.value, cfi, color, style),
    setTextSelectedHandler: selection.setHandler,
    setSelectionInteractionStartHandler: selection.setInteractionStartHandler,
    setAnnotationClickHandler,
    setKeyInterceptor: input.setKeyInterceptor,
  }
}
