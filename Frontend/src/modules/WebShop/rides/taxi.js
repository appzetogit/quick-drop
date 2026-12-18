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
 */
export const vehiclesFor = (types, kind, goodsType = null) => {
  const wanted = kind === "parcel" ? ["delivery", "both"] : ["taxi", "both"]
  const allowed = goodsType?.goods_types_for
    ? String(goodsType.goods_types_for).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
    : null
  return (types || []).filter(
    (v) => isActive(v) && wanted.includes(String(v.transport_type || "").toLowerCase()) && (!allowed || allowed.includes(String(v.name || "").toLowerCase())),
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
