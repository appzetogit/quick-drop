import { useEffect, useId, useRef, useState } from "react"
import { Crosshair, MapPin, X } from "lucide-react"
import { getBrowserPosition, loadGoogleMaps, reverseGeocode } from "../lib/geo"
import { Spinner, cx } from "./ui"

/**
 * Address search with Google suggestions (India), plus "use my location".
 * Calls onChange({ lat, lng, address }) when a place is chosen, or null when
 * cleared. Typing alone never changes the value: a place must be picked.
 */
export default function PlaceInput({ label, value, onChange, placeholder, dot = "bg-emerald-500", near, allowCurrent = false, testId }) {
  const id = useId()
  const [text, setText] = useState(value?.address || "")
  const [items, setItems] = useState([])
  const [open, setOpen] = useState(false)
  const [hi, setHi] = useState(-1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const svc = useRef(null)
  const geocoder = useRef(null)
  const timer = useRef(null)

  useEffect(() => setText(value?.address || ""), [value?.address])

  const ensure = async () => {
    if (svc.current) return true
    try {
      const google = await loadGoogleMaps()
      svc.current = new google.maps.places.AutocompleteService()
      geocoder.current = new google.maps.Geocoder()
      return true
    } catch {
      setError("Address search is unavailable right now.")
      return false
    }
  }

  const search = (q) => {
    setText(q)
    setError("")
    clearTimeout(timer.current)
    if (q.trim().length < 3) {
      setItems([])
      return
    }
    timer.current = setTimeout(async () => {
      if (!(await ensure())) return
      const google = window.google
      svc.current.getPlacePredictions(
        {
          input: q,
          componentRestrictions: { country: "in" },
          ...(near ? { locationBias: new google.maps.Circle({ center: near, radius: 30000 }) } : {}),
        },
        (res) => {
          setItems(res || [])
          setHi(-1)
          setOpen(true)
        },
      )
    }, 250)
  }

  const pick = async (p) => {
    setOpen(false)
    setBusy(true)
    try {
      await ensure()
      const { results } = await geocoder.current.geocode({ placeId: p.place_id })
      const loc = results?.[0]?.geometry?.location
      if (!loc) throw new Error("Couldn't find that place on the map.")
      const address = p.description
      setText(address)
      onChange({ lat: loc.lat(), lng: loc.lng(), address })
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  const useMine = async () => {
    setBusy(true)
    setError("")
    try {
      const { lat, lng } = await getBrowserPosition()
      const place = await reverseGeocode(lat, lng)
      const address = place?.formatted || "Current location"
      setText(address)
      onChange({ lat, lng, address })
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="relative">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</label>
      <div className="relative">
        <span className={cx("absolute left-3 top-1/2 h-2.5 w-2.5 -translate-y-1/2 rounded-full", dot)} aria-hidden />
        <input
          id={id}
          value={text}
          onChange={(e) => search(e.target.value)}
          onFocus={() => items.length && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (!items.length) return
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault()
              setOpen(true)
              setHi((h) => (e.key === "ArrowDown" ? Math.min(h + 1, items.length - 1) : Math.max(h - 1, 0)))
            } else if (e.key === "Enter" && open) {
              e.preventDefault()
              pick(items[Math.max(hi, 0)])
            } else if (e.key === "Escape") {
              setOpen(false)
            }
          }}
          aria-activedescendant={open && hi >= 0 ? `${id}-opt-${hi}` : undefined}
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          className="h-12 w-full rounded-xl border border-slate-300 bg-white pl-8 pr-20 text-sm outline-none focus:border-[var(--ws-accent)] focus:ring-2 focus:ring-[var(--ws-accent-soft)] dark:border-slate-600 dark:bg-slate-900"
          data-testid={testId}
        />
        <span className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-1">
          {busy && <Spinner className="h-4 w-4" />}
          {allowCurrent && !busy && (
            <button type="button" onClick={useMine} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Use my current location" title="Use my current location">
              <Crosshair className="h-4 w-4" />
            </button>
          )}
          {text && !busy && (
            <button type="button" onClick={() => { setText(""); setItems([]); onChange(null) }} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label={`Clear ${label}`}>
              <X className="h-4 w-4" />
            </button>
          )}
        </span>
      </div>
      {open && items.length > 0 && (
        <ul id={`${id}-list`} role="listbox" className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          {items.map((p, i) => (
            <li key={p.place_id} id={`${id}-opt-${i}`} role="option" aria-selected={i === hi}>
              <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)} className={cx("flex w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800", i === hi && "bg-slate-100 dark:bg-slate-800")}>
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <span>
                  <span className="block font-medium">{p.structured_formatting?.main_text || p.description}</span>
                  <span className="block text-xs text-slate-500">{p.structured_formatting?.secondary_text}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  )
}
