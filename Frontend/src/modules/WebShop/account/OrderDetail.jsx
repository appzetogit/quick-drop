import { useEffect, useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { ArrowLeft, Bike, CheckCircle2, KeyRound, MapPin, Phone, XCircle } from "lucide-react"
import { api, errorText } from "../lib/api"
import { ORDER_STEPS, dateTime, isActiveOrder, isCancelled, orderStatus, orderStepIndex, rupees } from "../lib/format"
import { addressLine } from "../lib/geo"
import { Badge, Button, Card, ErrorState, Modal, Skeleton, VegMark, cx } from "../components/ui"
import { orderModule, orderNumber, restaurantOf } from "./Orders"
import PrescriptionPanel, { isPrescriptionOrder } from "../medical/PrescriptionPanel"

const POLL_MS = 15000
const CANCELLABLE = new Set(["created", "confirmed"])

function Timeline({ status }) {
  const at = orderStepIndex(status)
  return (
    <ol className="grid grid-cols-5 gap-2" aria-label="Order progress">
      {ORDER_STEPS.map((step, n) => {
        const done = n <= at
        return (
          <li key={step.key} className="flex flex-col items-center gap-2 text-center">
            <span className={cx("flex h-9 w-9 items-center justify-center rounded-full border-2 text-sm font-bold transition", done ? "border-[var(--ws-accent)] bg-[var(--ws-accent)] text-white" : "border-slate-200 text-slate-400 dark:border-slate-700")}>
              {done ? <CheckCircle2 className="h-5 w-5" /> : n + 1}
            </span>
            <span className={cx("text-xs font-semibold", done ? "text-slate-900 dark:text-white" : "text-slate-400")}>{step.label}</span>
          </li>
        )
      })}
    </ol>
  )
}

export default function OrderDetail() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const m = params.get("m") || "food"
  const mod = orderModule(m)
  const [state, setState] = useState({ loading: true, error: "", order: null })
  const [otp, setOtp] = useState("")
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState("")

  const load = async (quiet = false) => {
    if (!quiet) setState((s) => ({ ...s, loading: true, error: "" }))
    try {
      const d = await api(`${mod.api}/orders/${id}`)
      setState({ loading: false, error: "", order: d?.order || d })
    } catch (e) {
      if (!quiet) setState({ loading: false, error: errorText(e), order: null })
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, m])

  const status = state.order?.orderStatus
  const active = isActiveOrder(status)

  // Keep the page live while the order is moving.
  useEffect(() => {
    if (!active) return undefined
    const t = setInterval(() => load(true), POLL_MS)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, id])

  // The delivery code the customer reads to the rider.
  useEffect(() => {
    if (!["picked_up", "reached_drop"].includes(status)) return
    api(`${mod.api}/orders/${id}/drop-otp`).then((d) => setOtp(String(d?.otp || d?.dropOtp || ""))).catch(() => {})
  }, [status, id])

  const cancel = async () => {
    setCancelling(true)
    setCancelError("")
    try {
      await api(`${mod.api}/orders/${id}/cancel`, { method: "PATCH", body: { reason: "Cancelled by customer from the website" } })
      setCancelOpen(false)
      load(true)
    } catch (e) {
      setCancelError(errorText(e))
    } finally {
      setCancelling(false)
    }
  }

  if (state.loading) return <div className="mx-auto max-w-3xl space-y-4"><Skeleton className="h-40" /><Skeleton className="h-64" /></div>
  if (state.error) return <div className="mx-auto max-w-3xl"><ErrorState text={state.error} onRetry={() => load()} /></div>

  const o = state.order
  const s = orderStatus(status, mod.store.toLowerCase())
  const r = restaurantOf(o)
  const rider = o?.dispatch?.deliveryPartnerId && typeof o.dispatch.deliveryPartnerId === "object" ? o.dispatch.deliveryPartnerId : null
  const p = o?.pricing || {}

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link to={m === "food" ? "/order/orders" : `/order/orders?m=${m}`} className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white">
        <ArrowLeft className="h-4 w-4" /> My orders
      </Link>

      {params.get("placed") && !isCancelled(status) && (
        <div role="status" className="flex items-center gap-3 rounded-2xl bg-emerald-600 px-5 py-4 text-white">
          <CheckCircle2 className="h-6 w-6 shrink-0" />
          <div>
            <p className="font-semibold">Order placed!</p>
            <p className="text-sm text-white/85">We'll keep this page updated as your order is prepared and delivered.</p>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card className="space-y-6 p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm text-slate-500">Order #{orderNumber(o)} · {dateTime(o?.createdAt)}</p>
                <h1 className="mt-1 text-2xl font-bold tracking-tight">{s.label}</h1>
                <p className="text-sm text-slate-500">{r?.restaurantName || o?.restaurantName}</p>
              </div>
              {isCancelled(status) ? <Badge tone="bad"><XCircle className="h-3.5 w-3.5" /> Cancelled</Badge> : active ? <Badge tone="accent">Live · updates automatically</Badge> : null}
            </div>
            {!isCancelled(status) && status !== "pending_payment" && <Timeline status={status} />}
            {isPrescriptionOrder(o) && <PrescriptionPanel order={o} onChanged={() => load(true)} />}
            {status === "pending_payment" && !isPrescriptionOrder(o) && (
              <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                Payment wasn't completed for this order, so it wasn't sent to the restaurant. Any amount taken is refunded automatically.
              </p>
            )}
            {otp && (
              <div className="flex items-center gap-3 rounded-2xl bg-[var(--ws-accent-soft)] px-4 py-3 text-[var(--ws-accent-ink)]">
                <KeyRound className="h-5 w-5" />
                <span className="text-sm">Share this code with your rider: <strong className="text-lg tracking-[0.3em]">{otp}</strong></span>
              </div>
            )}
            {rider && (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 px-4 py-3 dark:border-slate-700">
                <span className="flex items-center gap-3"><Bike className="h-5 w-5 text-[var(--ws-accent)]" /><span><span className="block text-sm font-semibold">{rider.name}</span><span className="block text-xs text-slate-500">Your delivery partner</span></span></span>
                {rider.phone && <a href={`tel:${rider.phone}`} className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold hover:bg-slate-200 dark:bg-slate-800"><Phone className="h-4 w-4" /> Call</a>}
              </div>
            )}
          </Card>

          {(o?.items || []).length > 0 && <Card className="p-6">
            <h2 className="mb-4 text-lg font-semibold">Items</h2>
            <ul className="space-y-3">
              {(o?.items || []).map((i, n) => (
                <li key={n} className="flex items-start gap-3 text-sm">
                  <VegMark veg={i.isVeg !== false} className="mt-0.5" />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{i.quantity} × {i.name}</span>
                    {(i.variantName || (i.addons || []).length > 0) && (
                      <span className="block text-xs text-slate-500">{[i.variantName, ...(i.addons || []).map((a) => a?.name).filter(Boolean)].filter(Boolean).join(" · ")}</span>
                    )}
                  </span>
                  <span>{rupees(Number(i.price || 0) * Number(i.quantity || 1))}</span>
                </li>
              ))}
            </ul>
          </Card>}
        </div>

        <aside className="space-y-4">
          <Card className="p-5">
            <h2 className="mb-3 text-lg font-semibold">Bill</h2>
            <dl className="space-y-2 text-sm">
              {[["subtotal", "Item total"], ["packagingFee", "Packaging"], ["deliveryFee", "Delivery fee"], ["platformFee", "Platform fee"], ["tax", "Taxes"], ["tip", "Rider tip"]].map(([k, label]) =>
                Number(p[k]) > 0 ? <div key={k} className="flex justify-between"><dt className="text-slate-500">{label}</dt><dd>{rupees(p[k])}</dd></div> : null,
              )}
              {Number(p.discount) > 0 && <div className="flex justify-between text-emerald-700"><dt>Discount</dt><dd>−{rupees(p.discount)}</dd></div>}
              <div className="flex justify-between border-t border-slate-200 pt-3 text-base font-bold dark:border-slate-700"><dt>Total</dt><dd>{rupees(p.total)}</dd></div>
            </dl>
            <p className="mt-3 text-xs text-slate-500">Paid by {String(o?.payment?.method || "").replace("razorpay", "online payment").replace("cash", "cash on delivery") || "—"}</p>
          </Card>
          {o?.deliveryAddress && (
            <Card className="p-5">
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold"><MapPin className="h-4 w-4" /> Delivering to</h2>
              <p className="text-sm text-slate-600 dark:text-slate-300">{addressLine(o.deliveryAddress)}</p>
            </Card>
          )}
          {CANCELLABLE.has(status) && (
            <Button variant="outline" className="w-full" onClick={() => setCancelOpen(true)}>Cancel order</Button>
          )}
          <Link to="/support" className="block text-center text-sm font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white">Need help with this order?</Link>
        </aside>
      </div>

      <Modal
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel this order?"
        description="If you paid online, the refund goes back automatically."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCancelOpen(false)}>Keep order</Button>
            <Button onClick={cancel} loading={cancelling}>Yes, cancel</Button>
          </div>
        }
      >
        {cancelError ? <p className="text-sm text-red-600" role="alert">{cancelError}</p> : <p className="text-sm text-slate-600 dark:text-slate-300">The {mod.store.toLowerCase()} may already be preparing it.</p>}
      </Modal>
    </div>
  )
}
