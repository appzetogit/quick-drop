import { useEffect, useMemo, useState } from "react"
import { apiBase } from "../../WebShop/lib/api"
import { SERVICE_TARGETS, withDefaults } from "./defaults"

const CACHE_KEY = "qd_home_v1"
const MAX_WAIT_MS = 2500
export const PREVIEW_MESSAGE = "qd-home-preview"
export const PREVIEW_READY = "qd-home-ready"

/** A public read from the API. */
export const getSite = async (path) => {
  const res = await fetch(`${apiBase()}${path}`, { credentials: "omit" })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json())?.data
}
const readCache = () => {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY)) || null
  } catch {
    return null
  }
}

/** True inside the admin editor's preview frame, never for a visitor. */
export const isPreview = () =>
  typeof window !== "undefined" && window.parent !== window && new URLSearchParams(window.location.search).has("preview")

/**
 * The page's content, the services an admin has switched off, and the video.
 *
 * A returning visitor sees the page they saw last time at once, refreshed for
 * their next visit's first paint; a new one waits for the real text rather than
 * watching it change. If the server is slow, the built-in page shows.
 */
export function useHome() {
  const [cached] = useState(readCache)
  const [state, setState] = useState(cached || { content: null, off: [], video: "" })
  const [ready, setReady] = useState(Boolean(cached))
  const [preview, setPreview] = useState(null)

  useEffect(() => {
    let alive = true
    const timer = setTimeout(() => alive && setReady(true), MAX_WAIT_MS)
    Promise.allSettled([
      getSite("/platform/website-home"),
      getSite("/platform/app-services"),
      getSite("/taxi/common/landing-page/settings"),
    ]).then(([home, services, landing]) => {
      if (!alive) return
      const last = readCache() || {}
      const next = {
        content: home.status === "fulfilled" ? home.value?.content || null : last.content || null,
        off: services.status === "fulfilled"
          ? (services.value?.services || []).filter((s) => s.visible === false).map((s) => s.key)
          : last.off || [],
        video: landing.status === "fulfilled" ? landing.value?.demo_video?.url || "" : last.video || "",
      }
      setState(next)
      setReady(true)
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify(next))
      } catch {
        /* private mode: the page just loads fresh each time */
      }
    })
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [])

  // The admin editor's live preview: same site only.
  useEffect(() => {
    if (!isPreview()) return undefined
    const onMessage = (e) => {
      if (e.origin === window.location.origin && e.source === window.parent && e.data?.type === PREVIEW_MESSAGE) setPreview(e.data.content)
    }
    window.addEventListener("message", onMessage)
    window.parent.postMessage({ type: PREVIEW_READY }, window.location.origin)
    return () => window.removeEventListener("message", onMessage)
  }, [])

  const content = withDefaults(preview || state.content)
  return { ready, content, video: state.video, services: visibleServices(content, state.off) }
}

/** What to show: on in the editor, and not switched off in App Services. */
export function visibleServices(content, off = []) {
  return (content.services.items || [])
    .filter((s) => s.visible !== false && SERVICE_TARGETS[s.key] && !off.includes(SERVICE_TARGETS[s.key].switch))
    .map((s) => ({ ...s, href: SERVICE_TARGETS[s.key].href }))
}

/** The admin's name, logo, contact and links, for pages other than the home page. */
export function useSiteContent() {
  const [saved, setSaved] = useState(() => readCache()?.content || null)
  useEffect(() => {
    let alive = true
    getSite("/platform/website-home").then((d) => alive && setSaved(d?.content || null)).catch(() => {})
    return () => { alive = false }
  }, [])
  return useMemo(() => withDefaults(saved), [saved])
}
