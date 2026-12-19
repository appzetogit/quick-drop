import { useEffect, useState } from "react"
import { BadgePercent, X } from "lucide-react"
import { api, errorText } from "../lib/api"
import { rupees } from "../lib/format"
import { Button, cx } from "../components/ui"

const offerText = (p) => {
  const pct = Number(p.discount_percentage) || 0
  const cap = Number(p.maximum_discount_amount) || 0
  const min = Number(p.minimum_trip_amount) || 0
  return [pct ? `${pct}% off` : "Discount", cap ? `up to ${rupees(cap)}` : "", min ? `on trips over ${rupees(min)}` : ""].filter(Boolean).join(" ")
}

/**
 * Promo codes for a ride: offers available in the pickup's service location,
 * checked against the fare by the server. Calls onApplied({ code, discount,
 * total }) or onApplied(null).
 */
export default function PromoBox({ fare, serviceLocationId, transportType = "taxi", applied, onApplied }) {
  const [offers, setOffers] = useState([])
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")

  useEffect(() => {
    if (!serviceLocationId) return
    api("/taxi/promos/available", { query: { service_location_id: serviceLocationId, transport_type: transportType, limit: 5 } })
      .then((d) => setOffers(Array.isArray(d) ? d : d?.results || []))
      .catch(() => setOffers([]))
  }, [serviceLocationId, transportType])

  // A new fare (another vehicle) needs the code checked again.
  useEffect(() => {
    if (applied) onApplied(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fare])

  const apply = async (raw = code) => {
    const c = raw.trim().toUpperCase()
    if (!c) return
    setCode(c)
    setBusy(true)
    setMessage("")
    try {
      const d = await api("/taxi/promos/validate", { method: "POST", body: { code: c, fare: Number(fare), service_location_id: serviceLocationId, transport_type: transportType } })
      if (!d?.eligible) {
        setMessage(d?.message || "This code can't be used on this trip.")
        onApplied(null)
        return
      }
      const discount = Number(d.breakdown?.discount_amount) || 0
      onApplied({ code: c, discount, total: Number(d.breakdown?.fare_after_discount ?? Number(fare) - discount) })
    } catch (e) {
      setMessage(errorText(e))
      onApplied(null)
    } finally {
      setBusy(false)
    }
  }

  if (!serviceLocationId) return null

  if (applied) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800" data-testid="promo-applied">
        <BadgePercent className="h-4 w-4 shrink-0" />
        <span className="flex-1"><strong>{applied.code}</strong> applied · you save {rupees(applied.discount)}</span>
        <button type="button" onClick={() => { onApplied(null); setCode("") }} className="rounded-lg p-1 hover:bg-emerald-100" aria-label="Remove promo code"><X className="h-4 w-4" /></button>
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === "Enter" && apply()} placeholder="Promo code" aria-label="Promo code" maxLength={30} className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm uppercase outline-none focus:border-[var(--ws-accent)] dark:border-slate-600 dark:bg-slate-900" />
        <Button variant="outline" onClick={() => apply()} loading={busy} disabled={!code.trim()}>Apply</Button>
      </div>
      {offers.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {offers.map((p) => (
            <button key={p._id || p.code} type="button" onClick={() => apply(p.code)} className={cx("rounded-full border border-dashed border-[var(--ws-accent)] px-3 py-1 text-xs text-[var(--ws-accent-ink)] hover:bg-[var(--ws-accent-soft)]")} title={offerText(p)}>
              <strong>{p.code}</strong> · {offerText(p)}
            </button>
          ))}
        </div>
      )}
      {message && <p role="alert" className="text-xs text-red-600">{message}</p>}
    </div>
  )
}
