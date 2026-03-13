import type { App, Plugin } from 'vue'
import { inject, type InjectionKey } from 'vue'
import { init as browserInit, track, page, type MonologBrowserConfig } from '@monolog/browser'

export type { MonologBrowserConfig }

const DEFAULT_SCROLL_DEPTH_MARKS = [25, 50, 75, 90]
const DEFAULT_PAGE_ENGAGED_SECONDS = 30
const FILE_EXT_REG = /\.(pdf|zip|docx?|xlsx?|csv|doc|xls)(\?|$)/i

/** Granular autotracking options */
export interface AutoTrackOptions {
  pageView?: boolean
  formSubmit?: boolean
  buttonClick?: boolean
  linkClick?: boolean
  inputChange?: boolean
  fileDownload?: boolean
  outboundClick?: boolean
  /** Scroll depth: true = [25,50,75,90], or array of percent marks */
  scrollDepth?: boolean | number[]
  /** Time on page: true = 30s, or seconds before firing page_engaged */
  pageEngaged?: boolean | number
}

export interface MonologVueOptions extends MonologBrowserConfig {
  router?: { onAfterEach: (fn: (to: { fullPath: string }) => void) => void }
  /**
   * Enable global autotracking. Set to true for all, or pass an object to enable per type.
   * Events: page_view, button_click, link_click, form_submit, input_change, file_download,
   * outbound_click, scroll_depth, page_engaged. All events include context (page_url, page_title,
   * device_type, screen_width, referrer). Use data-track="event_name" and data-* for custom
   * events; use data-no-track to skip.
   */
  autoTrack?: boolean | AutoTrackOptions
}

const MonologKey: InjectionKey<{ track: typeof track; page: typeof page }> = Symbol('monolog')

let installedOptions: MonologVueOptions | null = null
let autotrackAttached = false

function getAutoTrackOpts (): Required<AutoTrackOptions> | null {
  const at = installedOptions?.autoTrack
  if (at === true) {
    return {
      pageView: true,
      formSubmit: true,
      buttonClick: true,
      linkClick: true,
      inputChange: true,
      fileDownload: true,
      outboundClick: true,
      scrollDepth: true,
      pageEngaged: true,
    }
  }
  if (at && typeof at === 'object') {
    return {
      pageView: at.pageView !== false,
      formSubmit: at.formSubmit !== false,
      buttonClick: at.buttonClick !== false,
      linkClick: at.linkClick !== false,
      inputChange: at.inputChange !== false,
      fileDownload: at.fileDownload !== false,
      outboundClick: at.outboundClick !== false,
      scrollDepth: at.scrollDepth === false ? false : at.scrollDepth === true ? true : Array.isArray(at.scrollDepth) ? at.scrollDepth : true,
      pageEngaged: at.pageEngaged === false ? false : at.pageEngaged === true ? true : typeof at.pageEngaged === 'number' ? at.pageEngaged : true,
    }
  }
  return null
}

/** Context metadata attached to every auto-tracked event */
function getPageContext (): Record<string, unknown> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return {}
  const w = window
  const ref = document.referrer || ''
  let referrerDomain = ''
  try {
    if (ref) referrerDomain = new URL(ref).hostname
  } catch {
    referrerDomain = ref.slice(0, 80)
  }
  let deviceType = 'desktop'
  const ua = (navigator.userAgent || '').toLowerCase()
  if (/mobile|android|iphone|ipod|webos|blackberry|iemobile/i.test(ua)) deviceType = 'mobile'
  else if (/tablet|ipad|playbook|silk/i.test(ua)) deviceType = 'tablet'
  return {
    page_url: w.location.href,
    page_title: document.title || undefined,
    device_type: deviceType,
    screen_width: w.screen?.width,
    referrer: referrerDomain || undefined,
  }
}

function hasNoTrack (el: HTMLElement | null): boolean {
  return !!el?.closest?.('[data-no-track]')
}

/** Get data-track event name and data-* attributes (except data-no-track, data-track) */
function getDataTrackProps (el: HTMLElement): { event?: string; props: Record<string, unknown> } {
  const event = el.getAttribute?.('data-track')?.trim()
  const props: Record<string, unknown> = {}
  if (!el.attributes) return { event: event || undefined, props }
  for (const a of Array.from(el.attributes)) {
    if (a.name.startsWith('data-') && a.name !== 'data-no-track' && a.name !== 'data-track') {
      const key = a.name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      props[key] = a.value
    }
  }
  return { event: event || undefined, props }
}

/** Simple selector for element (id, or tag.class, or tag:nth-child) */
function buildSelector (el: HTMLElement): string | undefined {
  if (el.id && /^[a-zA-Z][\w-]*$/.test(el.id)) return `#${el.id}`
  const tag = el.tagName?.toLowerCase()
  const cls = el.className && typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(c => c && !/^\d+$/.test(c))[0] : null
  if (tag && cls) return `${tag}.${cls}`
  const parent = el.parentElement
  if (!parent || !tag) return undefined
  const siblings = Array.from(parent.children).filter(c => (c as HTMLElement).tagName?.toLowerCase() === tag)
  const idx = siblings.indexOf(el)
  if (idx >= 0 && siblings.length > 1) return `${tag}:nth-of-type(${idx + 1})`
  return tag || undefined
}

function elementIndex (el: HTMLElement): number | undefined {
  const parent = el.parentElement
  if (!parent) return undefined
  const tag = el.tagName?.toLowerCase()
  const siblings = Array.from(parent.children).filter(c => (c as HTMLElement).tagName?.toLowerCase() === tag)
  const idx = siblings.indexOf(el)
  return idx >= 0 ? idx : undefined
}

function autoTrack (eventName: string, props: Record<string, unknown>, el?: HTMLElement | null) {
  const context = getPageContext()
  let merged = { ...context, ...props }
  if (el) {
    const selector = buildSelector(el)
    const idx = elementIndex(el)
    if (selector) merged = { ...merged, element_selector: selector }
    if (idx !== undefined) merged = { ...merged, element_index: idx }
    const { event: dataEvent, props: dataProps } = getDataTrackProps(el)
    if (dataEvent) {
      track(dataEvent, { ...merged, ...dataProps })
      return
    }
  }
  track(eventName, merged)
}

function onFormSubmit (e: Event) {
  const form = e.target as HTMLFormElement
  if (!form?.tagName || form.tagName !== 'FORM') return
  if (hasNoTrack(form)) return
  autoTrack('form_submit', {
    form_id: form.id || undefined,
    form_name: form.name || undefined,
    form_action: form.action || undefined,
  }, form)
}

let inputChangeTimeout: ReturnType<typeof setTimeout> | null = null
const INPUT_DEBOUNCE_MS = 400

function onInputChange (e: Event) {
  const el = e.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  if (!el) return
  const tag = el.tagName?.toLowerCase()
  if (tag !== 'input' && tag !== 'select' && tag !== 'textarea') return
  if (hasNoTrack(el as HTMLElement)) return
  if (inputChangeTimeout) clearTimeout(inputChangeTimeout)
  inputChangeTimeout = setTimeout(() => {
    inputChangeTimeout = null
    const name = (el as HTMLInputElement).name || (el as HTMLInputElement).id || undefined
    const type = (el as HTMLInputElement).type || (tag === 'select' ? 'select-one' : tag === 'textarea' ? 'textarea' : undefined)
    autoTrack('input_change', { input_name: name, input_type: type }, el as HTMLElement)
  }, INPUT_DEBOUNCE_MS)
}

function isExternal (href: string): boolean {
  if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) return false
  try {
    const url = new URL(href, typeof window !== 'undefined' ? window.location.origin : undefined)
    return typeof window !== 'undefined' && url.origin !== window.location.origin
  } catch {
    return false
  }
}

function getFileExtension (href: string): string | undefined {
  try {
    const pathname = new URL(href, typeof window !== 'undefined' ? window.location.origin : undefined).pathname
    const m = pathname.match(/\.([a-z0-9]+)(\?|$)/i)
    return m ? m[1].toLowerCase() : undefined
  } catch {
    return undefined
  }
}

function onClick (e: Event) {
  const target = e.target as HTMLElement
  if (!target) return
  if (hasNoTrack(target)) return

  const link = target.tagName === 'A' ? (target as HTMLAnchorElement) : target.closest?.('a')
  const button = target.tagName === 'BUTTON' ? target : target.closest?.('button')

  if (link?.href) {
    const opts = getAutoTrackOpts()
    if (!opts?.linkClick && !opts?.fileDownload && !opts?.outboundClick) return
    const href = link.getAttribute('href') ?? link.href ?? ''
    const text = (link.textContent || '').trim().slice(0, 200)
    const external = isExternal(href)
    const ext = getFileExtension(href)
    const isDownload = opts?.fileDownload && ext && FILE_EXT_REG.test(href)

    if (isDownload && opts.fileDownload) {
      autoTrack('file_download', { file_url: href, file_type: ext }, link)
    }
    if (opts?.linkClick) {
      autoTrack('link_click', { href, text: text || undefined, is_external: external }, link)
    }
    if (external && opts?.outboundClick) {
      autoTrack('outbound_click', { url: href }, link)
    }
    return
  }

  if (button && getAutoTrackOpts()?.buttonClick) {
    const text = (button.textContent || '').trim().slice(0, 100)
    autoTrack('button_click', {
      button_id: button.id || undefined,
      button_name: (button as HTMLButtonElement).name || undefined,
      button_text: text || undefined,
    }, button)
  }
}

let scrollDepthFired: Set<number> = new Set()
let scrollDepthRaf: number | null = null

function onScroll () {
  const opts = getAutoTrackOpts()
  if (!opts?.scrollDepth) return
  const marks = opts.scrollDepth === true ? DEFAULT_SCROLL_DEPTH_MARKS : Array.isArray(opts.scrollDepth) ? opts.scrollDepth : []
  if (!marks.length) return
  if (scrollDepthRaf) cancelAnimationFrame(scrollDepthRaf)
  scrollDepthRaf = requestAnimationFrame(() => {
    scrollDepthRaf = null
    if (typeof document === 'undefined' || typeof window === 'undefined') return
    const doc = document.documentElement
    const scrollTop = window.scrollY ?? doc.scrollTop
    const scrollHeight = (doc.scrollHeight - doc.clientHeight) || 1
    const percent = Math.round((scrollTop / scrollHeight) * 100)
    for (const p of marks) {
      if (percent >= p && !scrollDepthFired.has(p)) {
        scrollDepthFired.add(p)
        autoTrack('scroll_depth', { percent: p })
      }
    }
  })
}

let pageEngagedFired = false
let pageEngagedTimer: ReturnType<typeof setTimeout> | null = null

function schedulePageEngaged () {
  const opts = getAutoTrackOpts()
  if (!opts?.pageEngaged || pageEngagedFired) return
  const seconds = opts.pageEngaged === true ? DEFAULT_PAGE_ENGAGED_SECONDS : typeof opts.pageEngaged === 'number' ? opts.pageEngaged : DEFAULT_PAGE_ENGAGED_SECONDS
  if (pageEngagedTimer) clearTimeout(pageEngagedTimer)
  pageEngagedTimer = setTimeout(() => {
    pageEngagedTimer = null
    if (!pageEngagedFired) {
      pageEngagedFired = true
      autoTrack('page_engaged', { engaged_time: seconds })
    }
  }, seconds * 1000)
}

function resetPageLevelTracking () {
  scrollDepthFired = new Set()
  pageEngagedFired = false
  if (pageEngagedTimer) {
    clearTimeout(pageEngagedTimer)
    pageEngagedTimer = null
  }
  schedulePageEngaged()
}

function setupSpaNavigation () {
  if (typeof window === 'undefined' || typeof history === 'undefined') return
  const origPush = history.pushState
  const origReplace = history.replaceState
  const emit = () => {
    if (!installedOptions?.router) {
      resetPageLevelTracking()
      page({ url: window.location.href })
    }
  }
  history.pushState = function (...args) {
    origPush.apply(this, args)
    emit()
  }
  history.replaceState = function (...args) {
    origReplace.apply(this, args)
    emit()
  }
  window.addEventListener('popstate', emit)
}

function attachAutoTrack () {
  if (typeof document === 'undefined' || autotrackAttached) return
  const opts = getAutoTrackOpts()
  if (!opts) return
  autotrackAttached = true

  if (opts.formSubmit) document.addEventListener('submit', onFormSubmit, true)
  if (opts.inputChange) {
    document.addEventListener('change', onInputChange, true)
    document.addEventListener('input', onInputChange, true)
  }
  if (opts.buttonClick || opts.linkClick || opts.fileDownload || opts.outboundClick) {
    document.addEventListener('click', onClick, true)
  }
  if (opts.scrollDepth) {
    scrollDepthFired = new Set()
    window.addEventListener('scroll', onScroll, { passive: true })
  }
  if (opts.pageEngaged) schedulePageEngaged()

  if (opts.pageView && !installedOptions?.router) {
    page({ url: window.location.href })
  }

  setupSpaNavigation()
}

export const MonologVue: Plugin = {
  install (app: App, options: MonologVueOptions) {
    if (!options?.writeKey) return
    installedOptions = options
    browserInit({ writeKey: options.writeKey, host: options.host, version: options.version })
    const api = { track, page }
    app.provide(MonologKey, api)
    if (options.router) {
      options.router.onAfterEach((to) => {
        resetPageLevelTracking()
        page({ url: typeof window !== 'undefined' ? window.location.origin + to.fullPath : undefined })
      })
    }
    if (options.autoTrack) {
      app.mixin({
        mounted () {
          attachAutoTrack()
        },
      })
    }
  },
}

export function useMonolog (): { track: typeof track; page: typeof page } {
  const api = inject(MonologKey)
  if (!api) return { track, page }
  return api
}

export { track, page }
export default MonologVue
