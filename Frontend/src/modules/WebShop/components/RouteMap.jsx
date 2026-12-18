import { useEffect, useRef, useState } from "react"
import { loadGoogleMaps } from "../lib/geo"
import { Spinner } from "./ui"

const pin = (google, color) => ({
  path: google.maps.SymbolPath.CIRCLE,
  scale: 8,
  fillColor: color,
  fillOpacity: 1,
  strokeColor: "#ffffff",
  strokeWeight: 3,
})

/**
 * Pickup, drop and (live) driver on one map, with the driving route between
 * pickup and drop when Directions is available (a straight line otherwise).
 */
export default function RouteMap({ pickup, drop, driver, center, className = "h-80" }) {
  const div = useRef(null)
  const map = useRef(null)
  const marks = useRef({})
  const route = useRef(null)
  const [state, setState] = useState("loading")

  useEffect(() => {
    let alive = true
    loadGoogleMaps()
      .then((google) => {
        if (!alive || !div.current) return
        map.current = new google.maps.Map(div.current, {
          center: pickup || center || { lat: 22.97, lng: 78.65 },
          zoom: pickup || center ? 13 : 5,
          disableDefaultUI: true,
          zoomControl: true,
          clickableIcons: false,
        })
        setState("ready")
      })
      .catch(() => alive && setState("error"))
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Markers. Keyed on coordinates, not objects, so a re-render with the same
  // points doesn't re-fit the map over a customer who has zoomed in.
  const key = (p) => (p ? `${(+p.lat).toFixed(5)},${(+p.lng).toFixed(5)}` : "")
  const fitKey = `${key(pickup)}|${key(drop)}|${driver ? "d" : ""}`
  useEffect(() => {
    if (state !== "ready") return
    const google = window.google
    const set = (key, pos, icon, title) => {
      if (!pos) {
        marks.current[key]?.setMap(null)
        delete marks.current[key]
        return
      }
      if (!marks.current[key]) marks.current[key] = new google.maps.Marker({ map: map.current, icon, title })
      marks.current[key].setPosition(pos)
    }
    set("pickup", pickup, pin(google, "#10B981"), "Pickup")
    set("drop", drop, pin(google, "#EF4444"), "Drop")
    set("driver", driver, { path: "M -6 -10 L 6 -10 L 6 10 L -6 10 Z", fillColor: "#111827", fillOpacity: 1, strokeColor: "#fff", strokeWeight: 2, scale: 1 }, "Driver")
  }, [state, key(pickup), key(drop), key(driver)]) // eslint-disable-line react-hooks/exhaustive-deps

  // Fit the view when the set of points changes (not on every driver move).
  useEffect(() => {
    if (state !== "ready") return
    const google = window.google
    const bounds = new google.maps.LatLngBounds()
    ;[pickup, drop, driver].filter(Boolean).forEach((p) => bounds.extend(p))
    if (!bounds.isEmpty()) {
      if ([pickup, drop, driver].filter(Boolean).length > 1) map.current.fitBounds(bounds, 60)
      else map.current.setCenter(bounds.getCenter())
    }
  }, [state, fitKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (state !== "ready") return
    const google = window.google
    route.current?.setMap(null)
    route.current = null
    if (!pickup || !drop) return
    let cancelled = false
    new google.maps.DirectionsService()
      .route({ origin: pickup, destination: drop, travelMode: google.maps.TravelMode.DRIVING })
      .then((res) => {
        if (cancelled) return
        const path = res.routes?.[0]?.overview_path
        route.current = new google.maps.Polyline({ map: map.current, path, strokeColor: "#111827", strokeOpacity: 0.85, strokeWeight: 4 })
      })
      .catch(() => {
        if (cancelled) return
        route.current = new google.maps.Polyline({ map: map.current, path: [pickup, drop], strokeColor: "#111827", strokeOpacity: 0.5, strokeWeight: 3, geodesic: true })
      })
    return () => {
      cancelled = true
    }
  }, [state, pickup?.lat, pickup?.lng, drop?.lat, drop?.lng]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={`relative overflow-hidden rounded-[22px] border border-slate-200 bg-slate-100 dark:border-slate-800 dark:bg-slate-800 ${className}`}>
      <div ref={div} className="h-full w-full" />
      {state === "loading" && <div className="absolute inset-0 flex items-center justify-center"><Spinner /></div>}
      {state === "error" && <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-slate-500">The map couldn't load. Your booking still works.</div>}
    </div>
  )
}
