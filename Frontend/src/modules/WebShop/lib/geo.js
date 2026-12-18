import { Loader } from "@googlemaps/js-api-loader"
import { getGoogleMapsApiKey } from "@food/utils/googleMapsApiKey"
import { api } from "./api"

/** The browser's position. Rejects with a readable message. */
export function getBrowserPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("This browser cannot share your location. Pick an address instead."))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) =>
        reject(
          new Error(
            e.code === 1
              ? "Location permission is blocked. Allow it from the lock icon in the address bar, or pick an address."
              : "Couldn't find your location. Pick an address instead.",
          ),
        ),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 },
    )
  })
}

let loaderPromise = null
export function loadGoogleMaps() {
  if (!loaderPromise) {
    loaderPromise = getGoogleMapsApiKey().then((apiKey) => {
      if (!apiKey) throw new Error("Maps are not configured.")
      return new Loader({ apiKey, version: "weekly", libraries: ["places", "geocoding"] }).load()
    })
    loaderPromise.catch(() => {
      loaderPromise = null
    })
  }
  return loaderPromise
}

const part = (components, type) => components.find((c) => c.types.includes(type))?.long_name || ""

/**
 * Address parts for a point, in the shape the order API wants
 * (street, city, state, zipCode). Best effort: empty strings on failure.
 */
export async function reverseGeocode(lat, lng) {
  try {
    const google = await loadGoogleMaps()
    const geocoder = new google.maps.Geocoder()
    const { results } = await geocoder.geocode({ location: { lat, lng } })
    const best = results?.[0]
    if (!best) return null
    const c = best.address_components || []
    const street = [part(c, "street_number"), part(c, "route"), part(c, "sublocality_level_2"), part(c, "sublocality_level_1")]
      .filter(Boolean)
      .join(", ")
    return {
      formatted: best.formatted_address || "",
      street: street || part(c, "neighborhood") || part(c, "locality"),
      area: part(c, "sublocality_level_1") || part(c, "sublocality") || part(c, "neighborhood"),
      city: part(c, "locality") || part(c, "administrative_area_level_3") || part(c, "administrative_area_level_2"),
      state: part(c, "administrative_area_level_1"),
      zipCode: part(c, "postal_code"),
    }
  } catch {
    return null
  }
}

/** The food zone at a point: { zoneId, zoneName } or nulls when outside every zone. */
export async function detectZone(lat, lng) {
  try {
    const d = await api("/food/zones/detect", { query: { lat, lng }, auth: false })
    if (d?.status === "IN_SERVICE" && d.zoneId) return { zoneId: d.zoneId, zoneName: d.zone?.name || d.zone?.zoneName || "" }
  } catch {
    // Treated as "not in a zone"; the lists then say so.
  }
  return { zoneId: null, zoneName: "" }
}

/** Which services run at a point (the app's module tabs gate on this). */
export async function appServicesAt(lat, lng) {
  try {
    const d = await api("/platform/app-services", { query: { lat, lng }, auth: false })
    return Object.fromEntries((d?.services || []).map((s) => [s.key, s]))
  } catch {
    return {}
  }
}

/** A saved address as the order API expects it. */
export const toOrderAddress = (a) => {
  const coords = a?.location?.coordinates
  const lat = Number(a?.location?.latitude ?? a?.latitude ?? (Array.isArray(coords) ? coords[1] : NaN))
  const lng = Number(a?.location?.longitude ?? a?.longitude ?? (Array.isArray(coords) ? coords[0] : NaN))
  return {
    label: a?.label || "Other",
    street: a?.street || "",
    additionalDetails: a?.additionalDetails || "",
    city: a?.city || "",
    state: a?.state || "",
    zipCode: a?.zipCode || "",
    phone: a?.phone || "",
    ...(Number.isFinite(lat) && Number.isFinite(lng) ? { location: { type: "Point", coordinates: [lng, lat] } } : {}),
  }
}

export const addressLine = (a) =>
  [a?.street, a?.additionalDetails, a?.city, a?.state, a?.zipCode].map((v) => String(v || "").trim()).filter(Boolean).join(", ")

export const addressLatLng = (a) => {
  const coords = a?.location?.coordinates
  const lat = Number(a?.location?.latitude ?? a?.latitude ?? (Array.isArray(coords) ? coords[1] : NaN))
  const lng = Number(a?.location?.longitude ?? a?.longitude ?? (Array.isArray(coords) ? coords[0] : NaN))
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null
}
