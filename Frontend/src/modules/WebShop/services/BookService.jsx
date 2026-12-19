import { useEffect, useRef, useState } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { Plus, Wrench } from "lucide-react"
import { api, errorText } from "../lib/api"
import { rupees } from "../lib/format"
import { addressLatLng, addressLine } from "../lib/geo"
import { useLocationStore } from "../lib/stores"
import { useSession, useSignIn } from "../lib/session"
import { useSavedAddresses } from "../components/LocationDialog"
import AddressForm from "../components/AddressForm"
import { Button, Card, EmptyState, ErrorState, LinkButton, Modal, QtyStepper, Skeleton, cx } from "../components/ui"
import SchedulePicker from "./SchedulePicker"
import { billFor, isBookable, mediaUrl, scheduleBody, slotOpen, toServiceAddress } from "./sp"

const field = "w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[var(--ws-accent)] dark:border-slate-600 dark:bg-slate-900"
const choice = (on) => cx("flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3", on ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 bg-white hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900")

const PAY = [
  ["pay_at_home", "Pay after service", "Cash or online once the work is done"],
  ["razorpay", "Pay online", "UPI, card or net banking, once a professional accepts"],
]

/** Book one service: address, day and window, bill, payment choice. */
export default function BookService() {
  const [params] = useSearchParams()
  const brandId = params.get("b") || ""
  const serviceId = params.get("s") || ""
  const navigate = useNavigate()
  const { signedIn } = useSession()
  const signIn = useSignIn()
  const here = useLocationStore()
  const saved = useSavedAddresses(signedIn)
  const [state, setState] = useState({ loading: true, error: "", service: null, config: null })
  const [tries, setTries] = useState(0)
  const [penalty, setPenalty] = useState(0)
  const [quantity, setQuantity] = useState(1)
  const [addressId, setAddressId] = useState(here.address?._id || "")
  const [pincode, setPincode] = useState("")
  const [adding, setAdding] = useState(false)
  const [when, setWhen] = useState({ day: null, slot: null })
  const [note, setNote] = useState("")
  const [pay, setPay] = useState("pay_at_home")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const sending = useRef(false)

  useEffect(() => {
    let alive = true
    setState({ loading: true, error: "", service: null, config: null })
    Promise.all([
      api("/sp/public/services", { query: { brandId }, auth: false }),
      api("/sp/public/config", { auth: false }),
    ])
      .then(([s, c]) => alive && setState({
        loading: false,
        error: "",
        service: (s?.services || []).filter(isBookable).find((x) => x.id === serviceId) || null,
        config: c?.settings || {},
      }))
      .catch((e) => alive && setState({ loading: false, error: errorText(e), service: null, config: null }))
    return () => {
      alive = false
    }
  }, [brandId, serviceId, tries])

  // An unpaid cancellation fee is added to the next booking; show it up front.
  useEffect(() => {
    if (!signedIn) return
    api("/sp/users/profile").then((d) => setPenalty(Number((d?.user || d)?.wallet?.penalty) || 0)).catch(() => {})
  }, [signedIn])

  useEffect(() => {
    if (!saved.list.length || saved.list.some((a) => a._id === addressId)) return
    setAddressId((saved.list.find((a) => a.isDefault) || saved.list[0])._id)
  }, [saved.list, addressId])

  if (state.error) return <ErrorState text={state.error} onRetry={() => setTries((n) => n + 1)} />
  if (state.loading) return <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_360px]"><Skeleton className="h-96" /><Skeleton className="h-64" /></div>
  const { service, config } = state
  if (!service) return <EmptyState icon={Wrench} title="This service isn't available any more" action={<LinkButton to="/order/services">See other services</LinkButton>} />

  const bill = billFor(service, quantity, { visiting: config.visitedCharges, penalty })
  const address = saved.list.find((a) => a._id === addressId) || null
  const askPincode = address && !/^\d{6}$/.test(String(address.zipCode || "").trim())
  const payOptions = PAY.filter(([key]) => key !== "razorpay" || config.isOnlinePaymentEnabled !== false)
  const icon = mediaUrl(service.icon || service.brandIcon)

  const book = async () => {
    setError("")
    if (!signedIn) return signIn()
    if (!address) return setError("Choose the address for the visit.")
    if (!addressLatLng(address)) return setError("This address has no map pin. Add it again with the pin on the map.")
    if (askPincode && !/^\d{6}$/.test(pincode.trim())) return setError("Enter the 6-digit pincode for this address.")
    const to = toServiceAddress(address, askPincode ? pincode : "")
    if (!to.addressLine1 || !to.city || !to.state) return setError("This address is missing its street, city or state. Please add it again.")
    if (!when.day || !when.slot) return setError("Pick a day and an arrival window.")
    if (!slotOpen(when.day, when.slot)) return setError("That arrival window has started. Pick a later one.")
    if (sending.current) return undefined
    sending.current = true
    setBusy(true)
    try {
      const d = await api("/sp/users/bookings", {
        method: "POST",
        body: {
          serviceId: service.id,
          amount: bill.total,
          basePrice: bill.items,
          discount: 0,
          tax: bill.tax,
          visitingCharges: bill.visitingCharges,
          bookedItems: [{
            serviceId: service.id,
            brandName: service.brandName || "",
            brandIcon: service.brandIcon || null,
            card: { title: service.title, price: service.basePrice },
            quantity,
          }],
          address: to,
          ...scheduleBody(when),
          paymentMethod: pay,
          bookingType: "scheduled",
          ...(note.trim() ? { requirementText: note.trim() } : {}),
        },
      })
      if (!d?._id) throw new Error("The booking was made but couldn't be opened. Check My orders.")
      navigate(`/order/services/booking/${d._id}`, { replace: true })
    } catch (e) {
      setError(errorText(e))
      sending.current = false
      setBusy(false)
    }
    return undefined
  }

  return (
    <div className="grid items-start gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-6">
        <Card className="flex items-center gap-4 p-5">
          {icon && <img src={icon} alt="" className="h-20 w-20 shrink-0 rounded-2xl object-cover" />}
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold">{service.title}</h1>
            {service.brandName && <p className="text-sm text-slate-500">{service.brandName}</p>}
            {service.description && <p className="mt-1 text-sm text-slate-600">{service.description}</p>}
          </div>
          <QtyStepper value={quantity} min={1} max={10} onChange={setQuantity} label={service.title} />
        </Card>

        <Card className="space-y-3 p-5">
          <h2 className="text-lg font-semibold">Where</h2>
          {!signedIn ? (
            <p className="text-sm text-slate-500">Sign in to choose one of your addresses.</p>
          ) : saved.error ? (
            <ErrorState text={saved.error} onRetry={saved.reload} />
          ) : (
            <>
              {saved.loading && !saved.list.length && <Skeleton className="h-16" />}
              <div className="space-y-2" role="radiogroup" aria-label="Address">
                {saved.list.map((a) => (
                  <label key={a._id} className={choice(a._id === addressId)}>
                    <input type="radio" name="address" className="mt-1 accent-[var(--ws-accent)]" checked={a._id === addressId} onChange={() => setAddressId(a._id)} />
                    <span className="min-w-0 text-sm"><span className="block font-semibold">{a.label || "Address"}</span><span className="text-slate-500">{addressLine(a)}</span></span>
                  </label>
                ))}
              </div>
              {askPincode && (
                <label className="block text-sm font-semibold">Pincode
                  <input value={pincode} onChange={(e) => setPincode(e.target.value)} inputMode="numeric" maxLength={6} className={cx(field, "mt-1 h-11 font-normal")} />
                </label>
              )}
              <Button variant="outline" size="sm" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add address</Button>
            </>
          )}
        </Card>

        <Card className="space-y-3 p-5">
          <h2 className="text-lg font-semibold">When</h2>
          <SchedulePicker value={when} onChange={setWhen} />
        </Card>

        <Card className="p-5">
          <label className="block text-sm font-semibold">Anything we should know? (optional)
            <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} placeholder="e.g. the AC is on the second floor" className={cx(field, "mt-2 py-2 font-normal")} />
          </label>
        </Card>
      </div>

      <Card className="space-y-4 p-5 lg:sticky lg:top-36">
        <h2 className="text-lg font-semibold">Bill</h2>
        <dl className="space-y-1.5 text-sm">
          {[
            [`Service${quantity > 1 ? ` × ${quantity}` : ""}`, bill.items, true],
            ["GST", bill.tax, bill.tax > 0],
            ["Visiting charge", bill.visitingCharges, bill.visitingCharges > 0],
            ["Earlier cancellation fee", bill.penalty, bill.penalty > 0],
          ].filter((r) => r[2]).map(([label, amount]) => (
            <div key={label} className="flex justify-between"><dt className="text-slate-500">{label}</dt><dd>{rupees(amount)}</dd></div>
          ))}
          <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold dark:border-slate-700"><dt>Total</dt><dd data-testid="total">{rupees(bill.total)}</dd></div>
        </dl>
        <p className="text-xs text-slate-500">The final bill can change if the professional finds extra work or parts are needed.</p>

        <div className="space-y-2" role="radiogroup" aria-label="Payment">
          {payOptions.map(([key, title, hint]) => (
            <label key={key} className={choice(pay === key)}>
              <input type="radio" name="pay" className="mt-1 accent-[var(--ws-accent)]" checked={pay === key} onChange={() => setPay(key)} />
              <span className="text-sm"><span className="block font-semibold">{title}</span><span className="text-xs text-slate-500">{hint}</span></span>
            </label>
          ))}
        </div>

        {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <Button size="lg" className="w-full" onClick={book} loading={busy} data-testid="book-service">{signedIn ? `Book · ${rupees(bill.total)}` : "Sign in to book"}</Button>
      </Card>

      <Modal open={adding} onOpenChange={setAdding} title="Add an address" wide>
        <AddressForm
          onCancel={() => setAdding(false)}
          onSaved={async (a) => {
            setAdding(false)
            await saved.reload()
            if (a?._id) setAddressId(a._id)
          }}
        />
      </Modal>
    </div>
  )
}
