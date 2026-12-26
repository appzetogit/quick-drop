/*
 * Ride and parcel rules, free of React so they can be tested. Field names follow
 * the taxi API (src/modules/taxi): points go over the wire as [lng, lat].
 */

export const toLngLat = (p) => (p ? [Number(p.lng), Number(p.lat)] : null)

/** A { lat, lng } from a GeoJSON-ish point or a [lng, lat] pair, or null. */
export const toPoint = (v) => {
  const c = Array.isArray(v) ? v : v?.coordinates
  if (!Array.isArray(c) || c.length < 2) return null
  const lng = Number(c[0])
  const lat = Number(c[1])
  return Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) ? { lat, lng } : null
}

const isActive = (v) => v?.active !== false && v?.active !== 0 && v?.status !== 0 && v?.status !== false

/**
 * Vehicles for a ride ("taxi" or "both") or a parcel ("delivery" or "both").
 * For a parcel with a goods type chosen, only vehicles that goods type allows.
 * `modules` are the admin's app modules (Bike Taxi, Car Taxi, ...): a vehicle
 * assigned to modules is offered only while one of them, for this kind of trip,
 * is switched on. A vehicle in no module is always offered, as in the app.
 */
export const vehiclesFor = (types, kind, goodsType = null, modules = null) => {
  const on = modules?.length
    ? modules.filter((m) => isActive(m) && [kind === "parcel" ? "delivery" : "taxi", "both"].includes(String(m.transport_type || "").toLowerCase())).map((m) => String(m._id || m.id))
    : null
  const inModule = (v) => !on || !v.app_modules?.length || v.app_modules.some((id) => on.includes(String(id?._id || id)))
  const wanted = kind === "parcel" ? ["delivery", "both"] : ["taxi", "both"]
  const allowed = goodsType?.goods_types_for
    ? String(goodsType.goods_types_for).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
    : null
  return (types || []).filter(
    (v) => isActive(v) && inModule(v) && wanted.includes(String(v.transport_type || "").toLowerCase()) && (!allowed || allowed.includes(String(v.name || "").toLowerCase())),
  )
}

export const activeGoodsTypes = (list) => (list || []).filter((g) => isActive(g))
export const activeSlots = (goods) => (goods?.weight_slots || []).filter((w) => w.active !== false)

/** Where a ride is, for the screen: searching, driver (coming), trip, completed, cancelled. */
export const phaseOf = (ride) => {
  const s = String(ride?.status || "")
  const live = String(ride?.liveStatus || "")
  if (s === "cancelled" || live === "cancelled") return "cancelled"
  if (s === "completed" || live === "completed") return "completed"
  if (s === "ongoing" || live === "started" || live === "arrived") return "trip"
  if (s === "accepted" || live === "accepted" || live === "arriving") return "driver"
  return "searching"
}

export const isLive = (ride) => ["searching", "driver", "trip"].includes(phaseOf(ride))

/** A ride paid online that still needs paying once it is completed. */
export const needsOnlinePayment = (ride) =>
  phaseOf(ride) === "completed" &&
  String(ride?.paymentMethod || "") === "online" &&
  !["paid", "captured", "completed"].includes(String(ride?.driverPaymentCollection?.status || "").toLowerCase()) &&
  !ride?.feedback?.rating

/** The customer can still rate the trip. */
export const canRate = (ride) => phaseOf(ride) === "completed" && !ride?.feedback?.rating

/** "Raise fare" is offered while searching on rides priced by the customer's increments. */
export const canBoost = (ride) =>
  phaseOf(ride) === "searching" && ride?.pricingNegotiationMode === "user_increment_only" && Number(ride?.bidStepAmount) > 0

export const rideId = (createResponse) =>
  String(createResponse?.rideId || createResponse?.realtime?.rideId || createResponse?.ride?._id || createResponse?.ride?.id || createResponse?._id || "")

export const CANCEL_REASONS = ["Driver is taking too long", "Changed my plans", "Booked by mistake", "Found another ride"]

const inRing = (lng, lat, ring) => {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

const metresBetween = (a, b) => {
  const r = (d) => (d * Math.PI) / 180
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2
  return 6371000 * 2 * Math.asin(Math.sqrt(h))
}

/** The active taxi zone a point is in (polygon, GeoJSON or circle), or null. */
export const findTaxiZone = (zones, point) => {
  if (!point) return null
  const { lat, lng } = point
  for (const z of zones || []) {
    if (z.active === false || String(z.status || "active").toLowerCase() !== "active") continue
    if (z.geometry?.coordinates) {
      const polys = z.geometry.type === "Polygon" ? [z.geometry.coordinates] : z.geometry.coordinates
      if (polys.some((poly) => inRing(lng, lat, Array.isArray(poly[0]?.[0]) ? poly[0] : poly))) return z
    } else if (String(z.boundary_mode) === "circle" && Number(z.circle_radius_meters) > 0 && z.circle_center) {
      if (metresBetween(point, { lat: Number(z.circle_center.lat), lng: Number(z.circle_center.lng) }) <= Number(z.circle_radius_meters)) return z
    } else if (Array.isArray(z.coordinates) && z.coordinates.length > 2) {
      if (inRing(lng, lat, z.coordinates.map((p) => [Number(p.lng), Number(p.lat)]))) return z
    }
  }
  return null
}

export const serviceLocationOf = (zone) => {
  const v = zone?.service_location_id ?? zone?.service_location
  return v ? String(v?._id || v?.id || v) : ""
}

/** "YYYY-MM-DDTHH:mm" in local time, for a datetime-local input. */
export const toLocalInput = (d) => {
  const p = (n) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

/** Like the app: a ride can be booked from 1 hour to 7 days ahead. */
export const scheduleBounds = (now = new Date()) => ({
  min: toLocalInput(new Date(now.getTime() + 60 * 60 * 1000)),
  max: toLocalInput(new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)),
})

export const scheduleError = (value, now = new Date()) => {
  if (!value) return "Choose a pickup date and time."
  const { min, max } = scheduleBounds(now)
  if (value < min) return "Book at least 1 hour ahead."
  if (value > max) return "You can book up to 7 days ahead."
  return ""
}

export const isScheduledLater = (ride, now = Date.now()) => Boolean(ride?.scheduledAt) && new Date(ride.scheduledAt).getTime() > now
