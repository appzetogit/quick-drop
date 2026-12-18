import { API_BASE_URL } from "@food/api/config"

/**
 * The web shop's own API client.
 *
 * The shared axios instance guesses which panel a request belongs to from its URL
 * (admin, restaurant, delivery, user) and picks a token accordingly. The shop
 * calls public restaurant endpoints such as /food/restaurant/restaurants, which
 * that guess files under "restaurant" -- so this client always sends the
 * customer's token, and nothing else.
 *
 * Customer sessions (set by the shared /login page, setUnifiedAuthData):
 *   user_accessToken / user_refreshToken  Food, Daily needs, Medical, Services
 *   userToken                             Rides and Parcel (taxi)
 */

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message)
    this.status = status
    this.body = body
  }
}

const read = (key) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const write = (key, value) => {
  try {
    if (value) localStorage.setItem(key, value)
  } catch {
    // Private mode: the session simply does not persist.
  }
}

export const getUserToken = () => read("user_accessToken") || read("accessToken")
export const getTaxiToken = () => read("userToken") || getUserToken()
export const isSignedIn = () => Boolean(getUserToken())

let refreshing = null
async function refreshUserToken() {
  const refreshToken = read("user_refreshToken") || read("refreshToken")
  if (!refreshToken) return null
  if (!refreshing) {
    refreshing = fetch(`${apiBase()}/food/auth/refresh-token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const data = json?.data || json || {}
        if (!data.accessToken) return null
        write("user_accessToken", data.accessToken)
        write("user_refreshToken", data.refreshToken)
        return data.accessToken
      })
      .catch(() => null)
      .finally(() => {
        setTimeout(() => {
          refreshing = null
        }, 0)
      })
  }
  return refreshing
}

/** The API root: the build's VITE_API_BASE_URL, else this site's own /api/v1. */
export const apiBase = () => API_BASE_URL || `${window.location.origin}/api/v1`

const buildUrl = (path, query) => {
  const url = new URL(`${apiBase()}${path}`)
  for (const [k, v] of Object.entries(query || {})) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v))
  }
  return url.toString()
}

/**
 * @param {string} path   e.g. /food/orders
 * @param {object} [opts]
 * @param {string} [opts.method]
 * @param {object} [opts.query]
 * @param {any}    [opts.body]
 * @param {boolean} [opts.auth]     send the customer token (default true when signed in)
 * @param {"user"|"taxi"} [opts.session]
 * @param {string} [opts.idempotencyKey]
 * @returns {Promise<any>} the response's `data` field (or the whole body)
 */
export async function api(path, { method = "GET", query, body, auth = true, session = "user", idempotencyKey, signal } = {}) {
  const send = async (token) => {
    const headers = { Accept: "application/json" }
    if (body !== undefined) headers["Content-Type"] = "application/json"
    if (token) headers.Authorization = `Bearer ${token}`
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey
    return fetch(buildUrl(path, query), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
  }
  const token = auth ? (session === "taxi" ? getTaxiToken() : getUserToken()) : null
  let res = await send(token)
  if (res.status === 401 && token && session === "user") {
    const fresh = await refreshUserToken()
    if (fresh) res = await send(fresh)
  }
  let json = null
  try {
    json = await res.json()
  } catch {
    json = null
  }
  if (!res.ok || json?.success === false) {
    const message = json?.message || json?.error || `Request failed (${res.status})`
    throw new ApiError(message, res.status, json)
  }
  return json && "data" in json ? json.data : json
}

/** A message fit to show a customer. */
export const errorText = (err, fallback = "Something went wrong. Please try again.") => {
  if (!err) return fallback
  if (err.name === "AbortError") return ""
  if (err instanceof TypeError) return "You appear to be offline. Check your connection."
  return err.message || fallback
}

/**
 * Upload one file (multipart field "file") with the customer's token; resolves
 * the stored file's URL. Used for prescriptions (image or PDF).
 */
export async function apiUpload(path, file) {
  const form = new FormData()
  form.append("file", file)
  const send = (token) =>
    fetch(`${apiBase()}${path}`, { method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form })
  let res = await send(getUserToken())
  if (res.status === 401) {
    const fresh = await refreshUserToken()
    if (fresh) res = await send(fresh)
  }
  let json = null
  try {
    json = await res.json()
  } catch {
    json = null
  }
  if (!res.ok || json?.success === false) throw new ApiError(json?.message || `Upload failed (${res.status})`, res.status, json)
  const url = json?.data?.url || json?.url
  if (!url) throw new ApiError("Upload failed. Please try again.", res.status, json)
  return url
}
