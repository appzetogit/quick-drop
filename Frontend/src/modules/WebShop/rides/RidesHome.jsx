import { useEffect, useMemo, useState } from "react"
import { Link, useOutletContext, useSearchParams } from "react-router-dom"
import { Banknote, Clock, CreditCard, Users } from "lucide-react"
import { api, errorText } from "../lib/api"
import { dateTime, rupees } from "../lib/format"
import { useLocationStore } from "../lib/stores"
import { useSession, useSignIn } from "../lib/session"
import { Badge, Button, Card, Skeleton, cx } from "../components/ui"
import PlaceInput from "../components/PlaceInput"
import RouteMap from "../components/RouteMap"
import RideTracker from "./RideTracker"
import PromoBox from "./PromoBox"
import FareBill, { quoteLines } from "./FareBill"
import { findTaxiZone, isScheduledLater, phaseOf, rideId, scheduleBounds, scheduleError, serviceLocationOf, toLngLat, vehiclesFor } from "./taxi"

/** The taxi zone (and its service location) the pickup falls in. */
export function useTaxiZone(pickup) {
  const [zones, setZones] = useState([])
  useEffect(() => {
    api("/taxi/admin/zones", { auth: false })
      .then((d) => setZones(d?.results || (Array.isArray(d) ? d : [])))
      .catch(() => setZones([]))
  }, [])
  const zone = useMemo(() => findTaxiZone(zones, pickup), [zones, pickup?.lat, pickup?.lng]) // eslint-disable-line react-hooks/exhaustive-deps
  return { zone, serviceLocationId: serviceLocationOf(zone), loaded: zones.length > 0 }
}

/** Vehicles for a kind of trip, priced by the server for this pickup and drop. */
export function useQuotes({ pickup, drop, kind, extra = {} }) {
  const [{ types, modules }, setCatalogue] = useState({ types: [], modules: null })
  const [state, setState] = useState({ loading: false, error: "", quotes: {} })
  const extraKey = JSON.stringify(extra)

  useEffect(() => {
    if (!pickup) return
    let stale = false
    Promise.all([
      api("/taxi/users/vehicle-types", { query: { lat: pickup.lat, lng: pickup.lng }, auth: false }).then((d) => d?.results || []).catch(() => []),
      // Which ride modules are switched on. Unknown: every vehicle stays.
      api("/taxi/users/app-modules", { query: { per_page: 50 }, auth: false }).then((d) => d?.results || null).catch(() => null),
    ]).then(([t, m]) => !stale && setCatalogue({ types: t, modules: m }))
    return () => {
      stale = true
    }
  }, [pickup?.lat, pickup?.lng]) // eslint-disable-line react-hooks/exhaustive-deps

  const vehicles = useMemo(() => vehiclesFor(types, kind, extra.goodsType || null, modules), [types, modules, kind, extraKey]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!pickup || !drop || !vehicles.length) {
      setState({ loading: false, error: "", quotes: {} })
      return undefined
    }
    let alive = true
    setState((s) => ({ ...s, loading: true, error: "" }))
    api("/taxi/rides/quote", {
      method: "POST",
      auth: false,
      body: {
        pickup: toLngLat(pickup),
        drop: toLngLat(drop),
        vehicleTypeIds: vehicles.map((v) => String(v.id || v._id)),
        transport_type: kind === "parcel" ? "delivery" : "taxi",
        ...(extra.goodsTypeId ? { goodsTypeId: extra.goodsTypeId } : {}),
        ...(extra.weightSlotId ? { weightSlotId: extra.weightSlotId } : {}),
        ...(extra.serviceLocationId ? { service_location_id: extra.serviceLocationId } : {}),
      },
    })
      .then((d) => alive && setState({ loading: false, error: "", quotes: Object.fromEntries((d?.quotes || []).map((q) => [String(q.vehicleTypeId), q])) }))
      .catch((e) => alive && setState({ loading: false, error: errorText(e), quotes: {} }))
    return () => {
      alive = false
    }
  }, [pickup?.lat, pickup?.lng, drop?.lat, drop?.lng, vehicles, kind, extraKey]) // eslint-disable-line react-hooks/exhaustive-deps

  return { vehicles, ...state }
}

export function VehicleList({ vehicles, quotes, loading, error, value, onChange }) {
  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>
  if (!vehicles.length) return <p className="text-sm text-slate-500">No vehicles are available here yet.</p>
  return (
    <div className="space-y-2" role="radiogroup" aria-label="Vehicle">
      {vehicles.map((v) => {
        const id = String(v.id || v._id)
        const q = quotes[id]
        const ok = q?.available !== false && q?.fare
        const on = value === id
        return (
          <label key={id} className={cx("flex items-center gap-3 rounded-2xl border p-3 transition", ok ? "cursor-pointer hover:border-slate-300" : "cursor-not-allowed opacity-50", on ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 dark:border-slate-700")} data-testid="vehicle-option">
            <input type="radio" name="vehicle" className="sr-only" checked={on} disabled={!ok} onChange={() => onChange(id)} aria-label={v.name} />
            {v.image ? <img src={v.image} alt="" className="h-12 w-16 object-contain" /> : <span className="h-12 w-16 rounded-xl bg-slate-100" />}
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{v.name}</span>
              <span className="flex items-center gap-3 whitespace-nowrap text-xs text-slate-500">
                {Number(v.capacity) > 0 && Number(v.capacity) < 10 && <span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" />{v.capacity}</span>}
                {q?.measuredDurationMinutes ? <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{Math.round(q.measuredDurationMinutes)} min</span> : null}
              </span>
              {v.short_description && <span className="block truncate text-xs text-slate-400">{v.short_description}</span>}
            </span>
            <span className="text-right">
              {loading && !q ? <Skeleton className="h-5 w-14" /> : ok ? (
                <>
                  <span className="block font-bold" data-testid="vehicle-fare">{rupees(q.fare.total)}</span>
                  {Number(q.fare.surgePercent) > 0 && <Badge tone="warn">Busy +{q.fare.surgePercent}%</Badge>}
                </>
              ) : <span className="text-xs text-slate-500">Unavailable</span>}
            </span>
          </label>
        )
      })}
    </div>
  )
}

export function PayChoice({ value, onChange }) {
  return (
    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Payment">
      {[["cash", "Cash", Banknote], ["online", "Pay online", CreditCard]].map(([key, label, Icon]) => (
        <button key={key} type="button" role="radio" aria-checked={value === key} onClick={() => onChange(key)} className={cx("flex items-center justify-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold", value === key ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]" : "border-slate-300 text-slate-600 dark:border-slate-600 dark:text-slate-300")}>
          <Icon className="h-4 w-4" /> {label}
        </button>
      ))}
    </div>
  )
}

export const PHASE_LABEL = { searching: "Finding driver", driver: "Driver coming", trip: "On trip", completed: "Completed", cancelled: "Cancelled" }
export const TONE = { searching: "warn", driver: "info", trip: "accent", completed: "good", cancelled: "bad" }

export function RecentTrips({ category, parcel, title, onOpen }) {
  const [list, setList] = useState(null)
  useEffect(() => {
    api("/taxi/rides", { query: { category, limit: 5 } }).then((d) => setList(d?.results || [])).catch(() => setList([]))
  }, [category])
  if (!list?.length) return null
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="mb-3 text-lg font-semibold">{title || `Your recent ${parcel ? "deliveries" : "rides"}`}</h2>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {list.map((r) => (
          <li key={r.rideId || r._id}>
            <button type="button" onClick={() => onOpen?.(String(r.rideId || r._id))} className="flex w-full items-center gap-3 rounded-xl py-3 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800" data-testid="trip-row">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.dropAddress || "Trip"}</span>
                <span className="block text-xs text-slate-500">{isScheduledLater(r) ? `Pickup ${dateTime(r.scheduledAt)}` : dateTime(r.createdAt)}</span>
              </span>
              <Badge tone={TONE[phaseOf(r)]}>{isScheduledLater(r) && phaseOf(r) === "searching" ? "Scheduled" : PHASE_LABEL[phaseOf(r)]}</Badge>
              <span className="w-16 text-right font-semibold">{rupees(r.fare)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Resume a live ride or parcel, or open one named in the URL (?ride=). */
export function useCurrentTrip(signedIn, activePath) {
  const [params, setParams] = useSearchParams()
  const [checked, setChecked] = useState(false)
  const current = params.get("ride") || ""
  useEffect(() => {
    if (!signedIn || current) {
      setChecked(true)
      return
    }
    api(activePath)
      .then((d) => {
        const id = d?.rideId || d?.ride?._id || d?._id
        if (id) setParams({ ride: String(id) }, { replace: true })
      })
      .catch(() => {})
      .finally(() => setChecked(true))
  }, [signedIn]) // eslint-disable-line react-hooks/exhaustive-deps
  return { current, checked, open: (id) => setParams({ ride: id }), close: () => setParams({}) }
}

export default function RidesHome() {
  const { services } = useOutletContext()
  const { signedIn } = useSession()
  const signIn = useSignIn()
  const here = useLocationStore()
  const trip = useCurrentTrip(signedIn, "/taxi/rides/active/me")
  const [pickup, setPickup] = useState(null)
  const [drop, setDrop] = useState(null)
  const [vehicleId, setVehicleId] = useState("")
  const [pay, setPay] = useState("cash")
  const [when, setWhen] = useState("now")
  const [at, setAt] = useState(() => scheduleBounds().min)
  const [promo, setPromo] = useState(null)
  const [booking, setBooking] = useState(false)
  const [error, setError] = useState("")
  const { serviceLocationId } = useTaxiZone(pickup)
  const quoteExtra = useMemo(() => ({ serviceLocationId: serviceLocationId || undefined }), [serviceLocationId])
  const { vehicles, quotes, loading, error: quoteError } = useQuotes({ pickup, drop, kind: "ride", extra: quoteExtra })
  const fare = vehicleId ? quotes[vehicleId]?.fare?.total : undefined
  const bounds = scheduleBounds()
  const near = here.lat != null ? { lat: here.lat, lng: here.lng } : null
  const notHere = services?.taxi && (services.taxi.inZone === false || services.taxi.visible === false)

  useEffect(() => {
    if (vehicleId && !(quotes[vehicleId]?.fare)) setVehicleId("")
  }, [quotes, vehicleId])

  const book = async () => {
    setError("")
    if (!signedIn) return signIn()
    if (!pickup || !drop) return setError("Choose where to be picked up and where you're going.")
    if (!vehicleId) return setError("Choose a vehicle.")
    if (when === "later") {
      const bad = scheduleError(at)
      if (bad) return setError(bad)
    }
    setBooking(true)
    try {
      const d = await api("/taxi/rides", {
        method: "POST",
        body: {
          pickup: toLngLat(pickup),
          drop: toLngLat(drop),
          pickupAddress: pickup.address,
          dropAddress: drop.address,
          vehicleTypeId: vehicleId,
          paymentMethod: pay,
          serviceType: "ride",
          transport_type: "taxi",
          ...(serviceLocationId ? { service_location_id: serviceLocationId } : {}),
          ...(promo && serviceLocationId ? { promo_code: promo.code } : {}),
          ...(when === "later" ? { scheduledAt: new Date(at).toISOString() } : {}),
        },
      })
      const id = rideId(d)
      if (!id) throw new Error("The ride was booked but couldn't be opened. Check your recent rides.")
      trip.open(id)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBooking(false)
    }
  }

  if (trip.current) return <RideTracker id={trip.current} onDone={trip.close} />

  return (
    <div className="space-y-8">
      <div className="grid gap-6 lg:grid-cols-[400px_1fr]">
        <Card className="space-y-5 p-5 sm:p-6">
          <h1 className="text-2xl font-bold tracking-tight">Book a ride</h1>
          {notHere && <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{services.taxi.disabledMessage || "Rides aren't available at your location yet."}</p>}
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="When">
            {[["now", "Ride now"], ["later", "Schedule"]].map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={when === k} onClick={() => setWhen(k)} className={cx("rounded-xl border px-3 py-2 text-sm font-semibold", when === k ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]" : "border-slate-300 text-slate-600 dark:border-slate-600 dark:text-slate-300")}>{l}</button>
            ))}
          </div>
          {when === "later" && (
            <label className="block text-sm font-semibold">Pickup date and time
              <input type="datetime-local" value={at} min={bounds.min} max={bounds.max} onChange={(e) => setAt(e.target.value)} aria-label="Pickup time" className="mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-normal outline-none focus:border-[var(--ws-accent)] dark:border-slate-600 dark:bg-slate-900" />
              <span className="mt-1 block text-xs font-normal text-slate-500">From 1 hour to 7 days ahead. A driver is matched before your pickup time.</span>
            </label>
          )}
          <PlaceInput label="Pickup" value={pickup} onChange={setPickup} placeholder="Where should we pick you up?" allowCurrent near={near} testId="ride-pickup" />
          <PlaceInput label="Drop" value={drop} onChange={setDrop} placeholder="Where are you going?" dot="bg-red-500" near={pickup || near} testId="ride-drop" />

          {pickup && drop && (
            <>
              <div>
                <h2 className="mb-2 text-sm font-semibold">Choose a ride</h2>
                <VehicleList vehicles={vehicles} quotes={quotes} loading={loading} error={quoteError} value={vehicleId} onChange={setVehicleId} />
                {vehicles.length > 0 && !quoteError && !vehicleId && <p className="mt-2 text-xs text-slate-500">Choose a ride to see its bill details.</p>}
              </div>
              <div>
                <h2 className="mb-2 text-sm font-semibold">Pay with</h2>
                <PayChoice value={pay} onChange={setPay} />
                {pay === "online" && <p className="mt-1 text-xs text-slate-500">You pay online, or from your wallet, when the trip ends.</p>}
              </div>
              {signedIn && fare > 0 && <PromoBox fare={fare} serviceLocationId={serviceLocationId} applied={promo} onApplied={setPromo} />}
              {fare > 0 && <FareBill lines={quoteLines(quotes[vehicleId].fare, promo)} total={promo ? promo.total : fare} />}
            </>
          )}

          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <Button size="lg" className="w-full" onClick={book} loading={booking} disabled={!trip.checked || notHere} data-testid="book-ride">
            {!signedIn ? "Sign in to book" : fare > 0 ? `${when === "later" ? "Schedule" : "Book"} · ${rupees(promo ? promo.total : fare)}` : when === "later" ? "Schedule ride" : "Book ride"}
          </Button>
          <p className="text-center text-xs text-slate-500">Sending a package instead? <Link to="/order/parcel" className="font-semibold underline">Send a parcel</Link></p>
        </Card>
        <RouteMap pickup={pickup} drop={drop} center={near} className="h-[360px] lg:h-auto lg:min-h-[560px]" />
      </div>
      {signedIn && <RecentTrips category="scheduled" title="Upcoming rides" onOpen={trip.open} />}
      {signedIn && <RecentTrips category="rides" onOpen={trip.open} />}
    </div>
  )
}
