import { useState } from "react"
import { CheckCircle2, FileText, Receipt } from "lucide-react"
import { initRazorpayPayment } from "@food/utils/razorpay"
import { api, errorText } from "../lib/api"
import { rupees } from "../lib/format"
import { storedUser } from "../lib/session"
import { Badge, Button, Modal } from "../components/ui"

const REVIEW = {
  pending_review: { label: "Pharmacist is checking it", tone: "warn" },
  approved: { label: "Accepted by the pharmacist", tone: "good" },
  rejected: { label: "Not accepted", tone: "bad" },
}

export const isPrescriptionOrder = (o) => Boolean(o?.prescriptionOnly || o?.prescription?.required)

/**
 * A medicine order's prescription and the pharmacy's bill. The customer
 * approves the bill (paying online or in cash on delivery) or declines it,
 * which cancels the order.
 */
export default function PrescriptionPanel({ order, onChanged }) {
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [declineOpen, setDeclineOpen] = useState(false)
  const [reason, setReason] = useState("")
  const p = order?.prescription || {}
  const bill = p.bill || {}
  const id = order?._id
  const review = REVIEW[p.status]
  const awaitingOnline = order?.orderStatus === "pending_payment" && bill.status === "approved"

  const approve = async (paymentMethod) => {
    setBusy(paymentMethod)
    setError("")
    try {
      const d = await api(`/qc/orders/${id}/prescription-bill/approve`, {
        method: "POST",
        body: { paymentMethod },
        idempotencyKey: `bill-${id}-${paymentMethod}-${bill.uploadedAt || ""}`,
      })
      const pay = d?.payment
      if (!pay) {
        setBusy("")
        onChanged?.()
        return
      }
      const user = storedUser() || {}
      await initRazorpayPayment({
        key: pay.key,
        amount: pay.amount,
        currency: pay.currency || "INR",
        order_id: pay.orderId,
        name: "QuickDrops India",
        description: "Medicine order",
        prefill: { name: user.name || "", contact: String(user.phone || "").replace(/\D/g, "").slice(-10) },
        handler: async (resp) => {
          try {
            await api("/qc/orders/verify-payment", {
              method: "POST",
              idempotencyKey: `verify-${resp.razorpay_payment_id}`,
              body: { orderId: id, razorpayOrderId: resp.razorpay_order_id, razorpayPaymentId: resp.razorpay_payment_id, razorpaySignature: resp.razorpay_signature },
            })
          } catch (e) {
            setError(`Payment received but not confirmed yet: ${errorText(e)}. Refresh in a minute.`)
          } finally {
            setBusy("")
            onChanged?.()
          }
        },
        onError: (e) => {
          setError(e?.description || "Payment failed. You weren't charged; try again.")
          setBusy("")
        },
        onClose: () => setBusy(""),
      })
    } catch (e) {
      setError(errorText(e))
      setBusy("")
    }
  }

  const decline = async () => {
    setBusy("decline")
    setError("")
    try {
      await api(`/qc/orders/${id}/prescription-bill/decline`, { method: "POST", body: { reason: reason.trim() || "Declined by the customer" } })
      setDeclineOpen(false)
      onChanged?.()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy("")
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border border-slate-200 p-4 dark:border-slate-700" data-testid="prescription-panel">
      <div className="flex flex-wrap items-center gap-3">
        <FileText className="h-5 w-5 text-[var(--ws-accent)]" />
        <span className="font-semibold">Prescription</span>
        {review && <Badge tone={review.tone}>{review.label}</Badge>}
        {p.imageUrl && <a href={p.imageUrl} target="_blank" rel="noreferrer" className="ml-auto text-sm font-semibold text-[var(--ws-accent-ink)] underline">View</a>}
      </div>
      {p.status === "rejected" && p.rejectionReason && <p className="text-sm text-red-700">Reason: {p.rejectionReason}</p>}

      {bill.status === "submitted" ? (
        <div className="space-y-3 rounded-xl bg-[var(--ws-accent-soft)] p-4">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 font-semibold"><Receipt className="h-5 w-5" /> The pharmacy sent your bill</span>
            <span className="text-xl font-bold" data-testid="bill-amount">{rupees(bill.amount)}</span>
          </div>
          {bill.imageUrl && <a href={bill.imageUrl} target="_blank" rel="noreferrer" className="text-sm font-semibold text-[var(--ws-accent-ink)] underline">See the bill</a>}
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => approve("razorpay")} loading={busy === "razorpay"} disabled={!!busy}>Approve & pay online</Button>
            <Button variant="outline" onClick={() => approve("cash")} loading={busy === "cash"} disabled={!!busy}>Approve, cash on delivery</Button>
            <Button variant="ghost" onClick={() => setDeclineOpen(true)} disabled={!!busy}>Decline</Button>
          </div>
        </div>
      ) : awaitingOnline ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-amber-50 p-4 text-amber-900">
          <span className="text-sm">You approved the bill of <strong>{rupees(bill.amount)}</strong>. Complete the payment to send it for delivery.</span>
          <Button onClick={() => approve("razorpay")} loading={busy === "razorpay"}>Pay {rupees(bill.amount)}</Button>
        </div>
      ) : bill.status === "approved" ? (
        <p className="flex items-center gap-2 text-sm text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Bill of {rupees(bill.amount)} approved.</p>
      ) : bill.status === "rejected" ? (
        <p className="text-sm text-slate-600">You declined the bill{bill.declineReason ? `: ${bill.declineReason}` : ""}.</p>
      ) : (
        p.status !== "rejected" && <p className="text-sm text-slate-500">The pharmacy will send the bill here once your medicines are packed. Nothing is charged until you approve it.</p>
      )}

      {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <Modal
        open={declineOpen}
        onOpenChange={setDeclineOpen}
        title="Decline this bill?"
        description="The order is cancelled and nothing is charged."
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDeclineOpen(false)}>Keep it</Button>
            <Button onClick={decline} loading={busy === "decline"}>Decline bill</Button>
          </div>
        }
      >
        <label className="block text-sm font-semibold">Why? (optional)
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. too expensive" className="mt-2 h-11 w-full rounded-xl border border-slate-300 px-3 text-sm font-normal outline-none focus:border-[var(--ws-accent)]" />
        </label>
      </Modal>
    </div>
  )
}
