import { useEffect, useState } from "react"
import { useParams } from "react-router-dom"
import { CalendarClock, CheckCircle2, LockKeyhole, MapPin, Phone, User } from "lucide-react"
import { initRazorpayPayment } from "@food/utils/razorpay"
import { api, errorText } from "../lib/api"
import { rupees } from "../lib/format"
import { storedUser, useSession, useSignIn } from "../lib/session"
import { Badge, Button, Card, EmptyState, ErrorState, LinkButton, Modal, Skeleton, cx } from "../components/ui"
import { Stars } from "../rides/RideTracker"
import SchedulePicker from "./SchedulePicker"
import {
  STEPS, bookingStatus, canCancel, canPayNow, canReschedule, canReview, isDead, isOpen, isPaid, isSearching, mediaUrl,
  partnerOf, scheduleBody, serviceAddressLine, slotOpen, stepIndex, whenLabel,
} from "./sp"

const POLL_MS = 5000
const CANCEL_REASONS = ["Change of plans", "Booked by mistake", "Taking too long", "Found someone else", "Other"]

function Code({ title, hint, code }) {
  return (
    <div className="rounded-2xl bg-[var(--ws-accent-soft)] px-4 py-3 text-[var(--ws-accent-ink)]">
      <p className="text-sm font-semibold">{title}: <strong className="text-lg tracking-[0.3em]">{code}</strong></p>
      <p className="text-xs">{hint}</p>
    </div>
  )
}

/** One service booking, re-read every few seconds while it can still change. */
export default function BookingDetail() {
  const { id } = useParams()
  const { signedIn } = useSession()
  const signIn = useSignIn()
  const [b, setB] = useState(null)
  const [error, setError] = useState("")
  const [actionError, setActionError] = useState("")
  const [notice, setNotice] = useState("")
  const [busy, setBusy] = useState("")
  const [dialog, setDialog] = useState("")
  const [reason, setReason] = useState(CANCEL_REASONS[0])
  const [when, setWhen] = useState({ day: null, slot: null })
  const [rating, setRating] = useState(5)
  const [review, setReview] = useState("")

  const load = async () => {
    try {
      setB(await api(`/sp/users/bookings/${id}`))
      setError("")
    } catch (e) {
      setError(errorText(e))
    }
  }

  const open = b ? isOpen(b) : true
  useEffect(() => {
    if (signedIn) load()
  }, [id, signedIn]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!signedIn || !open) return undefined
    const t = setInterval(load, POLL_MS)
    return () => clearInterval(t)
  }, [id, signedIn, open]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!signedIn) return <EmptyState icon={LockKeyhole} title="Sign in to see this booking" action={<Button onClick={signIn}>Sign in</Button>} />
  if (!b) return error ? <ErrorState text={error} onRetry={load} /> : <Skeleton className="h-96" />

  const run = async (key, fn) => {
    setBusy(key)
    setActionError("")
    setNotice("")
    try {
      await fn()
      await load()
    } catch (e) {
      setActionError(errorText(e))
    } finally {
      setBusy("")
    }
  }

  const cancel = () => run("cancel", async () => {
    await api(`/sp/users/bookings/${id}/cancel`, { method: "POST", body: { cancellationReason: reason } })
    setDialog("")
  })

  const reschedule = () => {
    if (!when.day || !when.slot || !slotOpen(when.day, when.slot)) return setActionError("Pick a day and an arrival window that hasn't started.")
    return run("reschedule", async () => {
      await api(`/sp/users/bookings/${id}/reschedule`, { method: "PUT", body: scheduleBody(when) })
      setDialog("")
      setNotice("Your booking has been moved.")
    })
  }

  const rate = () => run("rate", () => api(`/sp/users/bookings/${id}/review`, { method: "POST", body: { rating, ...(review.trim() ? { review: review.trim() } : {}) } }))
  const payWallet = () => run("wallet", () => api("/sp/payments/wallet", { method: "POST", body: { bookingId: id } }))

  const payOnline = async () => {
    setBusy("online")
    setActionError("")
    try {
      const d = await api("/sp/payments/create-order", { method: "POST", body: { bookingId: id } })
      if (!d?.orderId || !d?.key) throw new Error("Online payment is unavailable right now. Please try again later.")
      const user = storedUser() || {}
      await initRazorpayPayment({
        key: d.key,
        amount: Math.round(Number(d.amount) * 100),
        currency: d.currency || "INR",
        order_id: d.orderId,
        name: "QuickDrops India",
        description: "Service booking",
        prefill: { name: user.name || "", contact: String(user.phone || "").replace(/\D/g, "").slice(-10) },
        handler: async (r) => {
          try {
            await api("/sp/payments/verify", {
              method: "POST",
              body: { razorpay_order_id: r.razorpay_order_id, razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature },
            })
          } catch (e) {
            setActionError(`Payment received but not confirmed yet. Please don't pay again: ${errorText(e)}`)
          } finally {
            setBusy("")
            load()
          }
        },
        onError: (e) => {
          setActionError(e?.description || "Payment failed. Please try again.")
          setBusy("")
        },
        onClose: () => setBusy(""),
      })
    } catch (e) {
      setActionError(errorText(e))
      setBusy("")
    }
  }

  const status = bookingStatus(b.status)
  const partner = partnerOf(b)
  const photo = mediaUrl(partner?.profilePhoto)
  const searching = isSearching(b)
  const step = stepIndex(b.status)
  const payable = canPayNow(b)
  const toPayOnline = !isPaid(b) && ["razorpay", "online"].includes(b.paymentMethod)
  const doorCode = ["assigned", "journey_started"].includes(b.status) ? b.visitOtp : ""
  const payCode = !isPaid(b) && !isDead(b) ? b.paymentOtp : ""
  const quantity = b.bookedItems?.[0]?.quantity
  const billed = Number(b.bill?.grandTotal) || 0
  const openDialog = (name) => {
    setActionError("")
    setDialog(name)
  }
  const problem = actionError && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{actionError}</p>

  return (
    <div className="mx-auto grid max-w-5xl items-start gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_360px]" data-testid="service-booking">
      <div className="space-y-6">
        <Card className="space-y-4 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold">{b.serviceName || "Service booking"}{quantity > 1 ? ` × ${quantity}` : ""}</h1>
              <p className="text-xs text-slate-500">{b.bookingNumber}</p>
            </div>
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
          {searching && <p className="text-sm text-slate-600" role="status">We're asking professionals near you. You can leave this page; we'll keep looking.</p>}
          {b.status === "no_vendors" && <p className="text-sm text-slate-600">Nobody was free near you for this booking. {b.paymentStatus === "refunded" ? "Your payment is back in your services wallet." : isPaid(b) ? "Please contact support about your payment." : "You haven't been charged."} Please try another time.</p>}
          {["cancelled", "rejected"].includes(b.status) && b.cancellationReason && <p className="text-sm text-slate-600">Reason: {b.cancellationReason}</p>}
          {!isDead(b) && !searching && (
            <ol className="space-y-2">
              {STEPS.map((label, i) => (
                <li key={label} aria-current={i === step ? "step" : undefined} className={cx("flex items-center gap-2 text-sm", i <= step ? "font-semibold" : "text-slate-400")}>
                  <CheckCircle2 className={cx("h-5 w-5", i <= step ? "text-[var(--ws-accent)]" : "text-slate-300")} aria-hidden /> {label}
                </li>
              ))}
            </ol>
          )}
        </Card>

        {partner && !isDead(b) && (
          <Card className="flex items-center gap-3 p-5">
            {photo ? <img src={photo} alt="" className="h-12 w-12 rounded-full object-cover" /> : <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]"><User className="h-6 w-6" /></span>}
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{partner.businessName || partner.name}</span>
              {Number(partner.rating) > 0 && <span className="text-xs text-slate-500">★ {Number(partner.rating).toFixed(1)}</span>}
            </span>
            {partner.phone && <a href={`tel:${partner.phone}`} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold hover:bg-slate-200"><Phone className="h-4 w-4" /> Call</a>}
          </Card>
        )}

        {doorCode && <Code title="Door code" hint="Give it to the professional only once they arrive." code={doorCode} />}
        {payCode && <Code title="Payment code" hint="Share it only after the work is finished and you agree with the bill." code={payCode} />}

        <Card className="space-y-3 p-5 text-sm">
          <p className="flex gap-3"><CalendarClock className="h-5 w-5 shrink-0 text-slate-400" /> {whenLabel(b)}</p>
          <p className="flex gap-3"><MapPin className="h-5 w-5 shrink-0 text-slate-400" /> {serviceAddressLine(b.address)}</p>
          {b.requirementText && <p className="text-slate-500">Your note: {b.requirementText}</p>}
        </Card>
      </div>

      <Card className="space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">{billed ? "Final bill" : "Bill"}</h2>
          {(isPaid(b) || b.paymentStatus === "refunded") && <Badge tone={isPaid(b) ? "good" : "info"}>{isPaid(b) ? "Paid" : "Refunded"}</Badge>}
        </div>
        <dl className="space-y-1.5 text-sm">
          {!billed && [["Service", b.basePrice], ["GST", b.tax], ["Visiting charge", b.visitingCharges]].filter(([, v]) => Number(v) > 0).map(([label, v]) => (
            <div key={label} className="flex justify-between"><dt className="text-slate-500">{label}</dt><dd>{rupees(v)}</dd></div>
          ))}
          <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd data-testid="booking-total">{rupees(b.finalAmount)}</dd></div>
        </dl>

        {toPayOnline && !payable && !isDead(b) && <p className="text-sm text-slate-500">You can pay online as soon as a professional accepts.</p>}
        {payable && (
          <div className="grid gap-2">
            <Button onClick={payOnline} loading={busy === "online"} disabled={!!busy}>Pay {rupees(b.finalAmount)} online</Button>
            <Button variant="outline" onClick={payWallet} loading={busy === "wallet"} disabled={!!busy}>Pay from services wallet</Button>
          </div>
        )}

        {canReview(b) && (
          <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-700">
            <p className="text-sm font-semibold">How was the service?</p>
            <Stars value={rating} onChange={setRating} />
            <input value={review} onChange={(e) => setReview(e.target.value)} maxLength={300} placeholder="Add a comment (optional)" aria-label="Comment" className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[var(--ws-accent)] dark:border-slate-600 dark:bg-slate-900" />
            <Button className="w-full" variant="secondary" onClick={rate} loading={busy === "rate"} disabled={!!busy}>Submit rating</Button>
          </div>
        )}
        {Number(b.rating) > 0 && <p className="text-sm text-emerald-700">You rated this {b.rating}★.</p>}

        {canReschedule(b) && <Button variant="outline" className="w-full" onClick={() => openDialog("reschedule")}>Change day or time</Button>}
        {canCancel(b) && <Button variant="ghost" className="w-full" onClick={() => openDialog("cancel")}>Cancel booking</Button>}
        {!isOpen(b) && <LinkButton to="/order/services" variant="outline" className="w-full">Book another service</LinkButton>}
        {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}
        {!dialog && problem}
      </Card>

      <Modal
        open={dialog === "cancel"}
        onOpenChange={(o) => setDialog(o ? "cancel" : "")}
        title="Cancel this booking?"
        description="It's free until the professional sets off. After that, a cancellation fee applies."
        footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setDialog("")}>Keep it</Button><Button onClick={cancel} loading={busy === "cancel"}>Yes, cancel</Button></div>}
      >
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-semibold">Why are you cancelling?</legend>
          {CANCEL_REASONS.map((r) => (
            <label key={r} className="flex cursor-pointer items-center gap-2 text-sm"><input type="radio" name="reason" className="accent-[var(--ws-accent)]" checked={reason === r} onChange={() => setReason(r)} /> {r}</label>
          ))}
        </fieldset>
        {problem}
      </Modal>

      <Modal
        open={dialog === "reschedule"}
        onOpenChange={(o) => setDialog(o ? "reschedule" : "")}
        title="Change day or time"
        footer={<div className="flex justify-end"><Button onClick={reschedule} loading={busy === "reschedule"}>Move booking</Button></div>}
      >
        <SchedulePicker value={when} onChange={setWhen} />
        {problem}
      </Modal>
    </div>
  )
}
