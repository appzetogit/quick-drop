import { useEffect, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { ChevronRight, LockKeyhole, Receipt } from "lucide-react"
import { api, errorText } from "../lib/api"
import { dateTime, isActiveOrder, isCancelled, orderStatus, rupees } from "../lib/format"
import { useSession, useSignIn } from "../lib/session"
import { PHASE_LABEL, TONE } from "../rides/RidesHome"
import { isScheduledLater, phaseOf } from "../rides/taxi"
import { bookingStatus, partnerOf, whenLabel } from "../services/sp"
import { Badge, Button, Card, EmptyState, ErrorState, LinkButton, Skeleton } from "../components/ui"

export const restaurantOf = (o) => (o?.restaurantId && typeof o.restaurantId === "object" ? o.restaurantId : null)
/** Which server holds a module's orders, and what a store is called there. */
export const ORDER_MODULES = {
  food: { label: "Food", api: "/food", store: "Restaurant", shop: "/order/food", shopLabel: "Order food" },
  dailyneeds: { label: "Daily needs", api: "/qc", store: "Store", shop: "/order/daily-needs", shopLabel: "Shop daily needs", keep: (o) => !isMedicalOrder(o) },
  medical: { label: "Medical", api: "/qc", store: "Pharmacy", shop: "/order/medical", shopLabel: "Order medicines", keep: (o) => isMedicalOrder(o) },
  rides: { label: "Rides", trip: "all", keep: (r) => String(r.serviceType || r.type || "ride") !== "parcel", shop: "/order/rides", shopLabel: "Book a ride" },
  parcel: { label: "Parcels", trip: "parcels", shop: "/order/parcel", shopLabel: "Send a parcel" },
  services: { label: "Services", booking: true, shop: "/order/services", shopLabel: "Book a service" },
}

/**
 * Daily-needs and medical orders share one list on the server; a medical one
 * carries a prescription (or its MED- number).
 */
export const isMedicalOrder = (o) =>
  Boolean(o?.prescriptionOnly || o?.prescription?.required || /^MED-/i.test(String(o?.order_id || o?.orderId || "")))
export const orderModule = (m) => ORDER_MODULES[m] || ORDER_MODULES.food

export const orderNumber = (o) => o?.order_id || o?.orderId || String(o?._id || "").slice(-6).toUpperCase()

const PAGE = 15

export default function Orders() {
  const { signedIn } = useSession()
  const signIn = useSignIn()
  const [params, setParams] = useSearchParams()
  const m = ORDER_MODULES[params.get("m")] ? params.get("m") : "food"
  const mod = orderModule(m)
  const [state, setState] = useState({ loading: true, error: "", list: [], page: 1, pages: 1 })

  const load = async (page = 1) => {
    setState((s) => ({ ...s, loading: true, error: "" }))
    try {
      const d = mod.booking
        ? await api("/sp/users/bookings", { query: { page, limit: PAGE } })
        : mod.trip
        ? await api("/taxi/rides", { query: { category: mod.trip, page, limit: PAGE } })
        : await api(`${mod.api}/orders`, { query: { page, limit: PAGE } })
      const list = (mod.booking ? d || [] : mod.trip ? d?.results || [] : d?.data || d?.orders || d?.docs || []).filter(mod.keep || (() => true))
      setState((s) => ({
        loading: false,
        error: "",
        list: page === 1 ? list : [...s.list, ...list],
        page,
        // Service bookings come as a bare list: a full page means there may be more.
        pages: mod.booking ? page + (list.length === PAGE ? 1 : 0) : Number(d?.meta?.totalPages || d?.pagination?.totalPages || d?.totalPages) || 1,
      }))
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: errorText(e) }))
    }
  }

  useEffect(() => {
    if (signedIn) load(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn, m])

  if (!signedIn) {
    return <EmptyState icon={LockKeyhole} title="Sign in to see your orders" action={<Button onClick={signIn}>Sign in</Button>} />
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">My orders</h1>
      <div role="tablist" aria-label="Order type" className="flex flex-wrap gap-2">
        {Object.entries(ORDER_MODULES).map(([key, info]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={key === m}
            onClick={() => setParams(key === "food" ? {} : { m: key })}
            className={key === m ? "rounded-full bg-[var(--ws-accent)] px-4 py-1.5 text-sm font-semibold text-white" : "rounded-full border border-slate-300 px-4 py-1.5 text-sm font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300"}
          >
            {info.label}
          </button>
        ))}
      </div>
      {state.error ? (
        <ErrorState text={state.error} onRetry={() => load(1)} />
      ) : state.loading && state.page === 1 ? (
        <div className="space-y-3">{Array.from({ length: 4 }, (_, n) => <Skeleton key={n} className="h-24" />)}</div>
      ) : state.list.length === 0 ? (
        <EmptyState icon={Receipt} title="No orders yet" text={`Your ${mod.label.toLowerCase()} orders will show up here.`} action={<LinkButton to={mod.shop}>{mod.shopLabel}</LinkButton>} />
      ) : (
        <ul className="space-y-3">
          {mod.trip && state.list.map((r) => {
            const id = String(r.rideId || r._id)
            const phase = phaseOf(r)
            const later = isScheduledLater(r) && phase === "searching"
            return (
              <li key={id}>
                <Link to={`${mod.shop}?ride=${id}`} className="block rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)]" data-testid="order-row">
                  <Card className="flex items-center gap-4 p-4 transition hover:shadow-md sm:p-5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-semibold">{r.dropAddress || "Trip"}</span>
                        <Badge tone={later ? "info" : TONE[phase]}>{later ? "Scheduled" : PHASE_LABEL[phase]}</Badge>
                      </div>
                      <p className="mt-1 line-clamp-1 text-sm text-slate-500">From {r.pickupAddress || "—"}</p>
                      <p className="mt-1 text-xs text-slate-400">{later ? `Pickup ${dateTime(r.scheduledAt)}` : dateTime(r.createdAt)}{r.driver?.name ? ` · ${r.driver.name}` : ""}</p>
                    </div>
                    <span className="font-semibold">{rupees(r.fare)}</span>
                    <ChevronRight className="h-5 w-5 text-slate-300" />
                  </Card>
                </Link>
              </li>
            )
          })}
          {mod.booking && state.list.map((b) => {
            const s = bookingStatus(b.status)
            const who = partnerOf(b)
            return (
              <li key={b._id}>
                <Link to={`/order/services/booking/${b._id}`} className="block rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)]" data-testid="order-row">
                  <Card className="flex items-center gap-4 p-4 transition hover:shadow-md sm:p-5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-semibold">{b.serviceName || "Service"}</span>
                        <Badge tone={s.tone}>{s.label}</Badge>
                      </div>
                      <p className="mt-1 text-sm text-slate-500">{whenLabel(b)}</p>
                      <p className="mt-1 text-xs text-slate-400">#{b.bookingNumber}{who ? ` · ${who.businessName || who.name}` : ""}</p>
                    </div>
                    <span className="font-semibold">{rupees(b.finalAmount)}</span>
                    <ChevronRight className="h-5 w-5 text-slate-300" />
                  </Card>
                </Link>
              </li>
            )
          })}
          {!mod.trip && !mod.booking && state.list.map((o) => {
            const s = orderStatus(o.orderStatus, mod.store.toLowerCase())
            const r = restaurantOf(o)
            return (
              <li key={o._id}>
                <Link to={`/order/orders/${o._id}${m === "food" ? "" : `?m=${m}`}`} className="block rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)]" data-testid="order-row">
                  <Card className="flex items-center gap-4 p-4 transition hover:shadow-md sm:p-5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{r?.restaurantName || o.restaurantName || mod.store}</span>
                        <Badge tone={isCancelled(o.orderStatus) ? "bad" : o.orderStatus === "delivered" ? "good" : isActiveOrder(o.orderStatus) ? "accent" : "warn"}>{s.label}</Badge>
                      </div>
                      <p className="mt-1 line-clamp-1 text-sm text-slate-500">
                        {(o.items || []).map((i) => `${i.quantity}× ${i.name}`).join(", ")}
                      </p>
                      <p className="mt-1 text-xs text-slate-400">#{orderNumber(o)} · {dateTime(o.createdAt)}</p>
                    </div>
                    <span className="font-semibold">{rupees(o.pricing?.total)}</span>
                    <ChevronRight className="h-5 w-5 text-slate-300" />
                  </Card>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      {state.page < state.pages && !state.error && (
        <div className="flex justify-center">
          <Button variant="outline" loading={state.loading} onClick={() => load(state.page + 1)}>Show older orders</Button>
        </div>
      )}
    </div>
  )
}
