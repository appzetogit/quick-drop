import { useEffect, useRef, useState } from "react"
import { Crosshair } from "lucide-react"
import { Button, Spinner, cx } from "./ui"
import { api, errorText } from "../lib/api"
import { getBrowserPosition, loadGoogleMaps, reverseGeocode } from "../lib/geo"
import { useLocationStore } from "../lib/stores"

const LABELS = ["Home", "Office", "Other"]
const field = "h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-[var(--ws-accent)] focus:ring-2 focus:ring-[var(--ws-accent-soft)] dark:border-slate-600 dark:bg-slate-900 dark:text-white"

/**
 * New delivery address: a draggable pin plus the app's fields. Saved the way the
 * app saves it -- building and street form the street line, the area goes in
 * additionalDetails -- so riders see the whole address.
 */
export default function AddressForm({ onSaved, onCancel }) {
  const here = useLocationStore()
  const mapDiv = useRef(null)
  const mapRef = useRef(null)
  const markerRef = useRef(null)
  const [point, setPoint] = useState(here.lat ? { lat: here.lat, lng: here.lng } : null)
  const [mapState, setMapState] = useState("loading")
  const [form, setForm] = useState({ label: "Home", building: "", street: "", area: "", city: "", state: "", zipCode: "", phone: "" })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const fillFrom = async (p) => {
    const place = await reverseGeocode(p.lat, p.lng)
    if (!place) return
    setForm((f) => ({
      ...f,
      street: f.street || place.street || "",
      area: f.area || place.area || "",
      city: place.city || f.city,
      state: place.state || f.state,
      zipCode: place.zipCode || f.zipCode,
    }))
  }

  useEffect(() => {
    let cancelled = false
    loadGoogleMaps()
      .then((google) => {
        if (cancelled || !mapDiv.current) return
        const center = point || { lat: 22.97, lng: 78.65 }
        const map = new google.maps.Map(mapDiv.current, {
          center,
          zoom: point ? 17 : 5,
          disableDefaultUI: true,
          zoomControl: true,
          clickableIcons: false,
        })
        const marker = new google.maps.Marker({ position: center, map, draggable: true })
        const move = (latLng) => {
          const p = { lat: latLng.lat(), lng: latLng.lng() }
          marker.setPosition(latLng)
          setPoint(p)
          fillFrom(p)
        }
        marker.addListener("dragend", (e) => move(e.latLng))
        map.addListener("click", (e) => move(e.latLng))
        mapRef.current = map
        markerRef.current = marker
        setMapState("ready")
        if (point) fillFrom(point)
      })
      .catch(() => !cancelled && setMapState("error"))
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const locate = async () => {
    setError("")
    try {
      const p = await getBrowserPosition()
      setPoint(p)
      if (mapRef.current) {
        mapRef.current.setCenter(p)
        mapRef.current.setZoom(17)
        markerRef.current?.setPosition(p)
      }
      fillFrom(p)
    } catch (e) {
      setError(e.message)
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }))

  const save = async (e) => {
    e.preventDefault()
    setError("")
    if (!point) return setError("Drop the pin on your location first.")
    const street = [form.building.trim(), form.street.trim()].filter(Boolean).join(", ")
    if (!street && !form.area.trim()) return setError("Enter your building, street or area.")
    if (!form.city.trim() || !form.state.trim()) return setError("City and state are needed.")
    setSaving(true)
    try {
      const d = await api("/food/user/addresses", {
        method: "POST",
        body: {
          label: form.label,
          street: (street || form.area.trim()).slice(0, 200),
          additionalDetails: street ? form.area.trim().slice(0, 500) : "",
          city: form.city.trim(),
          state: form.state.trim(),
          zipCode: form.zipCode.trim(),
          phone: form.phone.trim(),
          latitude: point.lat,
          longitude: point.lng,
        },
      })
      onSaved?.(d?.address || d)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="space-y-4">
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
        <div ref={mapDiv} className="h-56 w-full bg-slate-100 dark:bg-slate-800" />
        {mapState === "loading" && <div className="absolute inset-0 flex items-center justify-center"><Spinner /></div>}
        {mapState === "error" && (
          <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-slate-500">
            The map could not load. Use “Locate me” to set the pin.
          </div>
        )}
        <button type="button" onClick={locate} className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-md hover:bg-slate-50">
          <Crosshair className="h-4 w-4" /> Locate me
        </button>
      </div>
      <p className="text-xs text-slate-500">Drag the pin or click the map to the exact door.</p>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="sm:col-span-2 text-sm font-medium text-slate-700 dark:text-slate-200">Building / Floor / Flat
          <input className={cx(field, "mt-1")} value={form.building} onChange={set("building")} placeholder="Flat 12, 2nd floor" />
        </label>
        <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Street / Landmark
          <input className={cx(field, "mt-1")} value={form.street} onChange={set("street")} />
        </label>
        <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Area / Locality
          <input className={cx(field, "mt-1")} value={form.area} onChange={set("area")} />
        </label>
        <label className="text-sm font-medium text-slate-700 dark:text-slate-200">City
          <input className={cx(field, "mt-1")} value={form.city} onChange={set("city")} required />
        </label>
        <label className="text-sm font-medium text-slate-700 dark:text-slate-200">State
          <input className={cx(field, "mt-1")} value={form.state} onChange={set("state")} required />
        </label>
        <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Pincode
          <input className={cx(field, "mt-1")} value={form.zipCode} onChange={set("zipCode")} inputMode="numeric" />
        </label>
        <label className="text-sm font-medium text-slate-700 dark:text-slate-200">Phone for the rider (optional)
          <input className={cx(field, "mt-1")} value={form.phone} onChange={set("phone")} inputMode="tel" />
        </label>
      </div>

      <div className="flex gap-2" role="radiogroup" aria-label="Save as">
        {LABELS.map((l) => (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={form.label === l}
            onClick={() => setForm((f) => ({ ...f, label: l }))}
            className={cx("rounded-full border px-4 py-1.5 text-sm font-semibold", form.label === l ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]" : "border-slate-300 text-slate-600 dark:border-slate-600 dark:text-slate-300")}
          >
            {l}
          </button>
        ))}
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}

      <div className="flex justify-end gap-2">
        {onCancel && <Button type="button" variant="ghost" onClick={onCancel}>Back</Button>}
        <Button type="submit" loading={saving}>Save address</Button>
      </div>
    </form>
  )
}
