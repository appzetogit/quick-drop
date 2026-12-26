import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useOutletContext } from "react-router-dom"
import { Camera, X } from "lucide-react"
import { api, errorText } from "../lib/api"
import { rupees } from "../lib/format"
import { useLocationStore } from "../lib/stores"
import { storedUser, useSession, useSignIn } from "../lib/session"
import { Button, Card, Spinner, cx } from "../components/ui"
import PlaceInput from "../components/PlaceInput"
import RouteMap from "../components/RouteMap"
import RideTracker from "./RideTracker"
import FareBill, { quoteLines } from "./FareBill"
import { PayChoice, RecentTrips, VehicleList, useCurrentTrip, useQuotes, useTaxiZone } from "./RidesHome"
import { activeGoodsTypes, activeSlots, rideId, toLngLat } from "./taxi"

const field = "h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[var(--ws-accent)] dark:border-slate-600 dark:bg-slate-900"
const MAX_PHOTOS = 2

const readDataUrl = (file) =>
  new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(r.result)
    r.onerror = () => reject(new Error("Couldn't read that photo."))
    r.readAsDataURL(file)
  })

export default function ParcelHome() {
  const { services } = useOutletContext()
  const { signedIn } = useSession()
  const signIn = useSignIn()
  const here = useLocationStore()
  const trip = useCurrentTrip(signedIn, "/taxi/deliveries/active/me")
  const me = storedUser() || {}
  const [pickup, setPickup] = useState(null)
  const [drop, setDrop] = useState(null)
  const [goods, setGoods] = useState([])
  const [goodsId, setGoodsId] = useState("")
  const [slotId, setSlotId] = useState("")
  const [description, setDescription] = useState("")
  const [sender, setSender] = useState({ name: me.name || "", phone: String(me.phone || "").replace(/\D/g, "").slice(-10) })
  const [receiver, setReceiver] = useState({ name: "", phone: "" })
  const [paidBy, setPaidBy] = useState("sender")
  const [pay, setPay] = useState("cash")
  const [photos, setPhotos] = useState([])
  const [photoBusy, setPhotoBusy] = useState(false)
  const [vehicleId, setVehicleId] = useState("")
  const [booking, setBooking] = useState(false)
  const [error, setError] = useState("")
  const photoInput = useRef(null)
  const near = here.lat != null ? { lat: here.lat, lng: here.lng } : null

  useEffect(() => {
    // Not wrapped in `data`: { success, results, paginator }.
    api("/taxi/users/goods-types", { auth: false })
      .then((d) => setGoods(activeGoodsTypes(d?.results || [])))
      .catch(() => setGoods([]))
  }, [])

  const goodsType = goods.find((g) => String(g._id) === goodsId) || null
  const slots = activeSlots(goodsType)
  useEffect(() => setSlotId(""), [goodsId])

  const { serviceLocationId } = useTaxiZone(pickup)
  const extra = useMemo(() => ({ goodsType, goodsTypeId: goodsId || undefined, weightSlotId: slotId || undefined, serviceLocationId: serviceLocationId || undefined }), [goodsType, goodsId, slotId, serviceLocationId])
  const { vehicles, quotes, loading, error: quoteError } = useQuotes({ pickup, drop, kind: "parcel", extra })

  useEffect(() => {
    if (vehicleId && !(quotes[vehicleId]?.fare)) setVehicleId("")
  }, [quotes, vehicleId])

  const addPhoto = async (file) => {
    if (!file) return
    setError("")
    if (!/^image\//.test(file.type)) return setError("Add a photo (JPG or PNG).")
    if (file.size > 8 * 1024 * 1024) return setError("That photo is too large. Use one under 8 MB.")
    setPhotoBusy(true)
    try {
      const dataUrl = await readDataUrl(file)
      const d = await api("/taxi/users/parcel-photo", { method: "POST", body: { dataUrl }, auth: false })
      if (!d?.secureUrl) throw new Error("Photo upload failed.")
      setPhotos((p) => [...p, d.secureUrl].slice(0, MAX_PHOTOS))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setPhotoBusy(false)
      if (photoInput.current) photoInput.current.value = ""
    }
  }

  const book = async () => {
    setError("")
    if (!signedIn) return signIn()
    if (!pickup || !drop) return setError("Choose the pickup and drop addresses.")
    if (!goodsId) return setError("Choose what you're sending.")
    if (slots.length && !slotId) return setError("Choose the parcel's weight.")
    if (!/^\d{10}$/.test(sender.phone) || !sender.name.trim()) return setError("Enter the sender's name and 10-digit phone.")
    if (!/^\d{10}$/.test(receiver.phone) || !receiver.name.trim()) return setError("Enter the receiver's name and 10-digit phone.")
    if (!vehicleId) return setError("Choose a vehicle.")
    setBooking(true)
    try {
      const slot = slots.find((s) => String(s.id || s._id) === slotId)
      const d = await api("/taxi/deliveries", {
        method: "POST",
        body: {
          pickup: toLngLat(pickup),
          drop: toLngLat(drop),
          pickupAddress: pickup.address,
          dropAddress: drop.address,
          vehicleTypeId: vehicleId,
          paymentMethod: pay,
          paidBy,
          parcel: {
            category: goodsType?.name || goodsType?.goods_type_name || "",
            goodsTypeId: goodsId,
            ...(slot ? { weightSlotId: slotId, weight: slot.label } : {}),
            description: description.trim(),
            photos,
            senderName: sender.name.trim(),
            senderMobile: sender.phone,
            receiverName: receiver.name.trim(),
            receiverMobile: receiver.phone,
          },
        },
      })
      const id = rideId(d)
      if (!id) throw new Error("Booked, but the delivery couldn't be opened. Check your recent deliveries.")
      trip.open(id)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBooking(false)
    }
  }

  if (trip.current) return <RideTracker id={trip.current} parcel onDone={trip.close} />

  const notHere = services?.taxi && (services.taxi.inZone === false || services.taxi.visible === false)

  return (
    <div className="space-y-8">
      <div className="grid gap-6 lg:grid-cols-[440px_1fr]">
        <Card className="space-y-5 p-5 sm:p-6">
          <h1 className="text-2xl font-bold tracking-tight">Send a parcel</h1>
          {notHere && <p role="status" className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{services.taxi.disabledMessage || "Parcel delivery isn't available at your location yet."}</p>}
          <PlaceInput label="Pickup from" value={pickup} onChange={setPickup} placeholder="Where should we collect it?" allowCurrent near={near} testId="parcel-pickup" />
          <PlaceInput label="Deliver to" value={drop} onChange={setDrop} placeholder="Where is it going?" dot="bg-red-500" near={pickup || near} testId="parcel-drop" />

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm font-semibold">What is it?
              <select value={goodsId} onChange={(e) => setGoodsId(e.target.value)} className={cx(field, "mt-1 font-normal")} aria-label="Goods type">
                <option value="">Choose…</option>
                {goods.map((g) => <option key={g._id} value={String(g._id)}>{g.name || g.goods_type_name}</option>)}
              </select>
            </label>
            <label className="text-sm font-semibold">Weight
              <select value={slotId} onChange={(e) => setSlotId(e.target.value)} disabled={!slots.length} className={cx(field, "mt-1 font-normal")} aria-label="Weight">
                <option value="">{goodsId ? "Choose…" : "Pick a type first"}</option>
                {slots.map((s) => <option key={s.id || s._id} value={String(s.id || s._id)}>{s.label}{Number(s.price) > 0 ? ` (+${rupees(s.price)})` : ""}</option>)}
              </select>
            </label>
          </div>
          <label className="block text-sm font-semibold">Details for the rider (optional)
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="e.g. fragile, handle with care" className={cx(field, "mt-1 font-normal")} />
          </label>

          <div>
            <p className="mb-2 text-sm font-semibold">Photos (optional, up to {MAX_PHOTOS})</p>
            <div className="flex flex-wrap gap-2">
              {photos.map((url) => (
                <span key={url} className="relative">
                  <img src={url} alt="Parcel" className="h-16 w-16 rounded-xl object-cover" />
                  <button type="button" onClick={() => setPhotos((p) => p.filter((x) => x !== url))} className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-900 p-0.5 text-white" aria-label="Remove photo"><X className="h-3 w-3" /></button>
                </span>
              ))}
              {photos.length < MAX_PHOTOS && (
                <button type="button" onClick={() => photoInput.current?.click()} className="flex h-16 w-16 items-center justify-center rounded-xl border-2 border-dashed border-slate-300 text-slate-400 hover:border-[var(--ws-accent)]" aria-label="Add a photo">
                  {photoBusy ? <Spinner /> : <Camera className="h-5 w-5" />}
                </button>
              )}
              <input ref={photoInput} type="file" accept="image/*" className="hidden" onChange={(e) => addPhoto(e.target.files?.[0])} aria-label="Parcel photo" />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {[["Sender", sender, setSender], ["Receiver", receiver, setReceiver]].map(([who, v, set]) => (
              <fieldset key={who} className="space-y-2">
                <legend className="mb-1 text-sm font-semibold">{who}</legend>
                <input value={v.name} onChange={(e) => set((x) => ({ ...x, name: e.target.value }))} placeholder="Name" aria-label={`${who} name`} className={field} />
                <input value={v.phone} onChange={(e) => set((x) => ({ ...x, phone: e.target.value.replace(/\D/g, "").slice(0, 10) }))} placeholder="10-digit phone" inputMode="numeric" aria-label={`${who} phone`} className={field} />
              </fieldset>
            ))}
          </div>

          {pickup && drop && (
            <div>
              <h2 className="mb-2 text-sm font-semibold">Choose a vehicle</h2>
              <VehicleList vehicles={vehicles} quotes={quotes} loading={loading} error={quoteError} value={vehicleId} onChange={setVehicleId} />
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <h2 className="mb-2 text-sm font-semibold">Who pays?</h2>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Who pays">
                {[["sender", "Sender"], ["receiver", "Receiver"]].map(([k, l]) => (
                  <button key={k} type="button" role="radio" aria-checked={paidBy === k} onClick={() => setPaidBy(k)} className={cx("rounded-xl border px-3 py-2.5 text-sm font-semibold", paidBy === k ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]" : "border-slate-300 text-slate-600 dark:border-slate-600 dark:text-slate-300")}>{l}</button>
                ))}
              </div>
            </div>
            <div>
              <h2 className="mb-2 text-sm font-semibold">Pay with</h2>
              <PayChoice value={pay} onChange={setPay} />
            </div>
          </div>

          {vehicleId && quotes[vehicleId]?.fare && <FareBill lines={quoteLines(quotes[vehicleId].fare)} total={quotes[vehicleId].fare.total} />}

          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <Button size="lg" className="w-full" onClick={book} loading={booking} disabled={!trip.checked || notHere} data-testid="book-parcel">
            {!signedIn ? "Sign in to send" : vehicleId && quotes[vehicleId]?.fare ? `Send parcel · ${rupees(quotes[vehicleId].fare.total)}` : "Send parcel"}
          </Button>
          <p className="text-center text-xs text-slate-500">Need a ride instead? <Link to="/order/rides" className="font-semibold underline">Book a ride</Link></p>
        </Card>
        <RouteMap pickup={pickup} drop={drop} center={near} className="h-[360px] lg:h-auto lg:min-h-[640px]" />
      </div>
      {signedIn && <RecentTrips category="parcels" parcel onOpen={trip.open} />}
    </div>
  )
}
