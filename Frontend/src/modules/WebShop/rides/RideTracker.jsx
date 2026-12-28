import { useEffect, useState } from "react"
import { Bike, CheckCircle2, KeyRound, Loader2, Phone, Star, TrendingUp, XCircle } from "lucide-react"
import { initRazorpayPayment } from "@food/utils/razorpay"
import { api, errorText } from "../lib/api"
import { dateTime, rupees } from "../lib/format"
import { storedUser } from "../lib/session"
import { Badge, Button, Card, Modal, cx } from "../components/ui"
import RouteMap from "../components/RouteMap"
import FareBill, { rideLines } from "./FareBill"
import { CANCEL_REASONS, canBoost, canRate, isLive, isScheduledLater, needsOnlinePayment, phaseOf, toPoint } from "./taxi"

const POLL_MS = 4000

const HEADLINE = {
  searching: { title: "Finding your driver…", tone: "warn" },
  driver: { title: "Driver is on the way", tone: "info" },
  trip: { title: "On your trip", tone: "accent" },
  completed: { title: "Trip completed", tone: "good" },
  cancelled: { title: "Cancelled", tone: "bad" },
}

export function Stars({ value, onChange }) {
  return (
    <div className="flex gap-1" role="radiogroup" aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => onChange(n)}>
          <Star className={cx("h-8 w-8", n <= value ? "fill-amber-400 text-amber-400" : "text-slate-300")} />
        </button>
      ))}
    </div>
  )
}

/**
 * Follows one ride (or parcel) live. Re-reads it every few seconds while it is
 * moving: the customer socket's ride room needs a taxi-only token, while the
 * REST read accepts the website's login and carries the same state.
 */
export default function RideTracker({ id, parcel = false, onDone }) {
  const [ride, setRide] = useState(null)
  const [error, setError] = useState("")
  const [cancelOpen, setCancelOpen] = useState(false)
  const [reason, setReason] = useState(CANCEL_REASONS[0])
  const [busy, setBusy] = useState("")
  const [actionError, setActionError] = useState("")
  const [rating, setRating] = useState(5)
  const [comment, setComment] = useState("")

  const load = async () => {
    try {
      const d = await api(`/taxi/rides/${id}`)
      setRide(d?.ride || d)
      setError("")
    } catch (e) {
      setError(errorText(e))
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const live = ride ? isLive(ride) : true
  useEffect(() => {
    if (!live) return undefined
    const t = setInterval(load, POLL_MS)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, id])

  const run = async (key, fn) => {
    setBusy(key)
    setActionError("")
    try {
      await fn()
      await load()
    } catch (e) {
      setActionError(errorText(e))
    } finally {
      setBusy("")
    }
  }

  const cancel = () =>
    run("cancel", async () => {
      await api(`/taxi/rides/${id}/cancel`, { method: "PATCH", body: { reason } })
      setCancelOpen(false)
    })

  const boost = () => run("boost", () => api(`/taxi/rides/${id}/bids/ceiling`, { method: "PATCH", body: { incrementSteps: 1 } }))

  const rate = () => run("rate", () => api(`/taxi/rides/${id}/feedback`, { method: "PATCH", body: { rating, comment: comment.trim() } }))

  const payWallet = () => run("wallet", () => api(`/taxi/rides/${id}/complete-payment/wallet`, { method: "POST", body: { rating, comment: comment.trim() } }))

  const payOnline = async () => {
    setBusy("online")
    setActionError("")
    try {
      const d = await api(`/taxi/rides/${id}/complete-payment/razorpay/order`, { method: "POST", body: { rating } })
      const user = storedUser() || {}
      await initRazorpayPayment({
        key: d.keyId,
        amount: d.amount,
        currency: d.currency || "INR",
        order_id: d.orderId,
        name: "QuickDrops India",
        description: parcel ? "Parcel delivery" : "Ride fare",
        prefill: { name: user.name || "", contact: String(user.phone || "").replace(/\D/g, "").slice(-10) },
        handler: async (resp) => {
          try {
            await api(`/taxi/rides/${id}/complete-payment/razorpay/verify`, {
              method: "POST",
              body: { ...resp, rating, comment: comment.trim() },
            })
          } catch (e) {
            setActionError(`Payment received but not confirmed yet: ${errorText(e)}`)
          } finally {
            setBusy("")
            load()
          }
        },
        onError: (e) => {
          setActionError(e?.description || "Payment failed. You weren't charged; try again.")
          setBusy("")
        },
        onClose: () => setBusy(""),
      })
    } catch (e) {
      setActionError(errorText(e))
      setBusy("")
    }
  }

  if (!ride) {
    return error ? (
      <Card className="p-6 text-sm text-red-700" role="alert">{error}</Card>
    ) : (
      <Card className="flex items-center gap-3 p-6"><Loader2 className="h-5 w-5 animate-spin text-[var(--ws-accent)]" /> Loading your {parcel ? "delivery" : "ride"}…</Card>
    )
  }

  const phase = phaseOf(ride)
  const later = phase === "searching" && isScheduledLater(ride)
  const head = later ? { title: `Scheduled for ${dateTime(ride.scheduledAt)}`, tone: "info" } : HEADLINE[phase]
  const driver = ride.driver && typeof ride.driver === "object" ? ride.driver : null
  const pickup = toPoint(ride.pickupLocation)
  const drop = toPoint(ride.dropLocation)
  const driverAt = phase === "driver" || phase === "trip" ? toPoint(ride.lastDriverLocation) : null

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]" data-testid="ride-tracker">
      <RouteMap pickup={pickup} drop={drop} driver={driverAt} className="h-[420px] lg:h-[560px]" />

      <div className="space-y-4">
        <Card className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-bold" data-testid="ride-phase">{head.title}</h2>
              {phase === "searching" && <p className="text-sm text-slate-500">{later ? "We'll match a driver before your pickup time. You can cancel any time before then." : "We're asking drivers near you. This usually takes under a minute."}</p>}
              {phase === "cancelled" && ride.cancellationReason && <p className="text-sm text-slate-500">{ride.cancellationReason}</p>}
            </div>
            <Badge tone={head.tone}>{parcel ? "Parcel" : "Ride"}</Badge>
          </div>

          {phase === "searching" && !later && (
            <div className="flex items-center gap-3">
              <span className="relative flex h-3 w-3"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--ws-accent)] opacity-75" /><span className="relative inline-flex h-3 w-3 rounded-full bg-[var(--ws-accent)]" /></span>
              <span className="text-sm text-slate-600">Searching</span>
            </div>
          )}

          {driver && (phase === "driver" || phase === "trip") && (
            <div className="flex items-center gap-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-700">
              {driver.profileImage ? <img src={driver.profileImage} alt="" className="h-12 w-12 rounded-full object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]"><Bike className="h-6 w-6" /></span>}
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{driver.name}</span>
                <span className="block text-xs text-slate-500">{[driver.vehicleMake, driver.vehicleModel, driver.vehicleColor].filter(Boolean).join(" ")}{driver.vehicleNumber ? ` · ${driver.vehicleNumber}` : ""}</span>
                {Number(driver.rating) > 0 && <span className="flex items-center gap-1 text-xs text-slate-500"><Star className="h-3 w-3 fill-amber-400 text-amber-400" />{Number(driver.rating).toFixed(1)}</span>}
              </span>
              {driver.phone && <a href={`tel:${driver.phone}`} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold hover:bg-slate-200 dark:bg-slate-800"><Phone className="h-4 w-4" /> Call</a>}
            </div>
          )}

          {phase === "driver" && ride.otp && (
            <div className="flex items-center gap-3 rounded-2xl bg-[var(--ws-accent-soft)] px-4 py-3 text-[var(--ws-accent-ink)]">
              <KeyRound className="h-5 w-5" />
              <span className="text-sm">Tell the driver this code to start: <strong className="text-lg tracking-[0.3em]" data-testid="ride-otp">{ride.otp}</strong></span>
            </div>
          )}

          <dl className="space-y-1 text-sm">
            <div className="flex gap-2"><dt className="w-14 shrink-0 text-slate-500">From</dt><dd>{ride.pickupAddress || "—"}</dd></div>
            <div className="flex gap-2"><dt className="w-14 shrink-0 text-slate-500">To</dt><dd>{ride.dropAddress || "—"}</dd></div>
            <div className="flex gap-2"><dt className="w-14 shrink-0 text-slate-500">Fare</dt><dd className="font-semibold">{rupees(ride.fare)}{Number(ride.promo?.discountAmount ?? ride.promo?.discount_amount) > 0 && <span className="ml-1 font-normal text-emerald-700">(saved {rupees(ride.promo.discountAmount ?? ride.promo.discount_amount)})</span>} <span className="font-normal text-slate-500">· {ride.paymentMethod === "online" ? "pay online" : "cash"}</span></dd></div>
          </dl>

          {ride.bill && phase !== "cancelled" && <FareBill lines={rideLines(ride.bill)} total={ride.bill.total} />}

          {canBoost(ride) && !later && (
            <Button variant="secondary" className="w-full" onClick={boost} loading={busy === "boost"}><TrendingUp className="h-4 w-4" /> Raise fare by {rupees(ride.bidStepAmount)} to find a driver faster</Button>
          )}

          {(phase === "searching" || phase === "driver") && (
            <Button variant="outline" className="w-full" onClick={() => setCancelOpen(true)}>Cancel {parcel ? "delivery" : "ride"}</Button>
          )}

          {phase === "completed" && (needsOnlinePayment(ride) || canRate(ride)) && (
            <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700">
              <p className="text-sm font-semibold">How was your {parcel ? "delivery" : "trip"}?</p>
              <Stars value={rating} onChange={setRating} />
              <input value={comment} onChange={(e) => setComment(e.target.value)} maxLength={300} placeholder="Add a comment (optional)" className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[var(--ws-accent)] dark:border-slate-600 dark:bg-slate-900" />
              {needsOnlinePayment(ride) ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  <Button onClick={payOnline} loading={busy === "online"} disabled={!!busy}>Pay {rupees(ride.fare)} online</Button>
                  <Button variant="outline" onClick={payWallet} loading={busy === "wallet"} disabled={!!busy}>Pay from wallet</Button>
                </div>
              ) : (
                <Button className="w-full" onClick={rate} loading={busy === "rate"}>Submit rating</Button>
              )}
            </div>
          )}

          {phase === "completed" && !needsOnlinePayment(ride) && !canRate(ride) && (
            <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Thanks! {ride.feedback?.rating ? `You rated this ${ride.feedback.rating}★.` : ""}</p>
          )}
          {phase === "cancelled" && <p className="flex items-center gap-2 text-sm text-slate-500"><XCircle className="h-4 w-4" /> This {parcel ? "delivery" : "ride"} was cancelled.</p>}

          {(phase === "completed" || phase === "cancelled") && onDone && (
            <Button variant="secondary" className="w-full" onClick={onDone}>{parcel ? "Send another parcel" : "Book another ride"}</Button>
          )}

          {actionError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{actionError}</p>}
        </Card>
      </div>

      <Modal
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title={`Cancel this ${parcel ? "delivery" : "ride"}?`}
        description="A cancellation fee may apply if the driver is already on the way."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCancelOpen(false)}>Keep it</Button>
            <Button onClick={cancel} loading={busy === "cancel"}>Yes, cancel</Button>
          </div>
        }
      >
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">Why are you cancelling?</legend>
          {CANCEL_REASONS.map((r) => (
            <label key={r} className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="radio" name="reason" className="accent-[var(--ws-accent)]" checked={reason === r} onChange={() => setReason(r)} /> {r}
            </label>
          ))}
        </fieldset>
      </Modal>
    </div>
  )
}
