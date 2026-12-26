import { rupees } from "../lib/format"
import { cx } from "../components/ui"

const percent = (n) => `${Math.round(Number(n) * 100) / 100}%`
const line = (label, amount, over = {}) => ({ label, amount: Number(amount) || 0, ...over })
const charged = (l) => l.always || l.amount !== 0

/** The lines of a quoted fare (POST /taxi/rides/quote), as the app shows them. */
export const quoteLines = (fare, promo = null) =>
  [
    line("Base fare", fare.baseFare, { always: true }),
    line("Distance charge", fare.distanceFare),
    line("Time charge", fare.timeFare),
    line("Weight charge", fare.weightCharge),
    line(Number(fare.serviceTaxPercent) > 0 ? `Service tax (${percent(fare.serviceTaxPercent)})` : "Service tax", fare.serviceTax),
    line("Platform fee", (Number(fare.platformFee) || 0) + (Number(fare.platformFeeGst) || 0), {
      note: Number(fare.platformFeeGst) > 0 ? `${rupees(fare.platformFee)} + ${percent(fare.platformFeeGstPercent)} GST` : "",
    }),
    line(Number(fare.surgePercent) > 0 ? `Busy time (+${percent(fare.surgePercent)})` : "Busy time", fare.surge),
    line("Round off", fare.roundOff),
    line(promo ? `Promo ${promo.code}` : "Promo", -(promo?.discount || 0), { saving: true }),
  ].filter(charged)

/** The lines of a booked ride's bill (`bill` on GET /taxi/rides/:id). */
export const rideLines = (bill) =>
  [
    line(bill.taxesIncluded ? "Trip fare (taxes included)" : "Trip fare", bill.tripFare, { always: true }),
    line("Busy time", bill.surge),
    line("Service tax", bill.serviceTax),
    line("Platform fee", (Number(bill.platformFee) || 0) + (Number(bill.platformFeeGst) || 0), {
      note: Number(bill.platformFeeGst) > 0 ? `${rupees(bill.platformFee)} + ${rupees(bill.platformFeeGst)} GST` : "",
    }),
    line("Round off", bill.rounding),
    line("Waiting charge", bill.waiting),
    line("Extra charge", bill.additional),
    line("Ride insurance", bill.insurance),
    line("Earlier cancellation fee", bill.previousCancellation),
    line("Promo discount", -(Number(bill.promo) || 0), { saving: true }),
  ].filter(charged)

const signed = (n) => (n < 0 ? `−${rupees(-n)}` : rupees(n))

export default function FareBill({ lines, total, totalLabel = "Total" }) {
  return (
    <section aria-label="Bill details" className="rounded-2xl border border-slate-200 p-4 text-sm dark:border-slate-700" data-testid="fare-bill">
      <h3 className="mb-2 font-semibold">Bill details</h3>
      <dl className="space-y-1.5">
        {lines.map((l) => (
          <div key={l.label} className={cx("flex items-start justify-between gap-4", l.saving ? "text-emerald-700" : "text-slate-600 dark:text-slate-300")}>
            <dt>
              {l.label}
              {l.note && <span className="block text-xs text-slate-400">{l.note}</span>}
            </dt>
            <dd className="tabular-nums">{signed(l.amount)}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-slate-200 pt-2 font-bold dark:border-slate-700">
          <dt>{totalLabel}</dt>
          <dd className="tabular-nums" data-testid="fare-bill-total">{rupees(total)}</dd>
        </div>
      </dl>
    </section>
  )
}
