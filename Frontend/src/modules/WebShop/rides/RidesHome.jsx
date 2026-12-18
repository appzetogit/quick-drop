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
import { phaseOf, rideId, toLngLat, vehiclesFor } from "./taxi"

/** Vehicles for a kind of trip, priced by the server for this pickup and drop. */
export function useQuotes({ pickup, drop, kind, extra = {} }) {
  const [types, setTypes] = useState([])
  const [state, setState] = useState({ loading: false, error: "", quotes: {} })
  const extraKey = JSON.stringify(extra)

  useEffect(() => {
    if (!pickup) return
    api("/taxi/users/vehicle-types", { query: { lat: pickup.lat, lng: pickup.lng }, auth: false })
      .then((d) => setTypes(d?.results || []))
      .catch(() => setTypes([]))
  }, [pickup?.lat, pickup?.lng]) // eslint-disable-line react-hooks/exhaustive-deps

  const vehicles = useMemo(() => vehiclesFor(types, kind, extra.goodsType || null), [types, kind, extraKey]) // eslint-disable-line react-hooks/exhaustive-deps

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

export function RecentTrips({ category, parcel }) {
  const [list, setList] = useState(null)
  useEffect(() => {
    api("/taxi/rides", { query: { category, limit: 5 } }).then((d) => setList(d?.results || [])).catch(() => setList([]))
  }, [category])
  if (!list?.length) return null
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="mb-3 text-lg font-semibold">Your recent {parcel ? "deliveries" : "rides"}</h2>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {list.map((r) => (
          <li key={r.rideId || r._id} className="flex items-center gap-3 py-3 text-sm">
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{r.dropAddress || "Trip"}</span>
              <span className="block text-xs text-slate-500">{dateTime(r.createdAt)}</span>
            </span>
            <Badge tone={phaseOf(r) === "completed" ? "good" : phaseOf(r) === "cancelled" ? "bad" : "accent"}>{phaseOf(r)}</Badge>
            <span className="w-16 text-right font-semibold">{rupees(r.fare)}</span>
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
  const [booking, setBooking] = useState(false)
  const [error, setError] = useState("")
  const { vehicles, quotes, loading, error: quoteError } = useQuotes({ pickup, drop, kind: "ride" })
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
    setBooking(true)
    try {
      const d = await api("/taxi/rides", {
        method: "POST",
        body: { pickup: toLngLat(pickup), drop: toLngLat(drop), pickupAddress: pickup.address, dropAddress: drop.address, vehicleTypeId: vehicleId, paymentMethod: pay, serviceType: "ride", transport_type: "taxi" },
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
          <PlaceInput label="Pickup" value={pickup} onChange={setPickup} placeholder="Where should we pick you up?" allowCurrent near={near} testId="ride-pickup" />
          <PlaceInput label="Drop" value={drop} onChange={setDrop} placeholder="Where are you going?" dot="bg-red-500" near={pickup || near} testId="ride-drop" />

          {pickup && drop && (
            <>
              <div>
                <h2 className="mb-2 text-sm font-semibold">Choose a ride</h2>
                <VehicleList vehicles={vehicles} quotes={quotes} loading={loading} error={quoteError} value={vehicleId} onChange={setVehicleId} />
              </div>
              <div>
                <h2 className="mb-2 text-sm font-semibold">Pay with</h2>
                <PayChoice value={pay} onChange={setPay} />
                {pay === "online" && <p className="mt-1 text-xs text-slate-500">You pay online, or from your wallet, when the trip ends.</p>}
              </div>
            </>
          )}

          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <Button size="lg" className="w-full" onClick={book} loading={booking} disabled={!trip.checked || notHere} data-testid="book-ride">
            {!signedIn ? "Sign in to book" : vehicleId && quotes[vehicleId]?.fare ? `Book · ${rupees(quotes[vehicleId].fare.total)}` : "Book ride"}
          </Button>
          <p className="text-center text-xs text-slate-500">Sending a package instead? <Link to="/order/parcel" className="font-semibold underline">Send a parcel</Link></p>
        </Card>
        <RouteMap pickup={pickup} drop={drop} center={near} className="h-[360px] lg:h-auto lg:min-h-[560px]" />
      </div>
      {signedIn && <RecentTrips category="rides" />}
    </div>
  )
}
