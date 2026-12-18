import { vi } from "vitest"

/**
 * A fake API for screen tests. Routes are "METHOD /path" (path after /api/v1,
 * query ignored) mapped to a reply object or a function (body, url) => reply.
 * A reply of { status, body } sets the HTTP status; anything else is sent as
 * { success: true, data: reply }. Every request is recorded in `calls`.
 */
export function fakeServer(routes) {
  const calls = []
  const fetchMock = vi.fn(async (input, init = {}) => {
    const url = new URL(String(input))
    const path = url.pathname.replace(/^\/api\/v1/, "")
    const method = (init.method || "GET").toUpperCase()
    const body = typeof init.body === "string" ? JSON.parse(init.body) : init.body
    calls.push({ method, path, body, query: Object.fromEntries(url.searchParams), headers: init.headers || {} })
    const key = `${method} ${path}`
    const handler = routes[key]
    if (handler === undefined) {
      return new Response(JSON.stringify({ success: false, message: `No fake for ${key}` }), { status: 404 })
    }
    const reply = typeof handler === "function" ? await handler(body, url) : handler
    if (reply && typeof reply === "object" && "status" in reply && "body" in reply) {
      return new Response(JSON.stringify(reply.body), { status: reply.status })
    }
    return new Response(JSON.stringify({ success: true, data: reply }), { status: 200 })
  })
  vi.stubGlobal("fetch", fetchMock)
  return { calls, fetchMock, find: (method, path) => calls.filter((c) => c.method === method && c.path === path) }
}

export const signIn = (user = { name: "Test Customer", phone: "9999999999" }) => {
  localStorage.setItem("user_accessToken", "test-token")
  localStorage.setItem("user_user", JSON.stringify(user))
}

export const setLocation = (over = {}) =>
  localStorage.setItem(
    "ws_location_v1",
    JSON.stringify({ state: { lat: 32.11, lng: 76.53, label: "Palampur", address: null, zoneId: "zone1", zoneName: "Palampur", ...over }, version: 0 }),
  )
