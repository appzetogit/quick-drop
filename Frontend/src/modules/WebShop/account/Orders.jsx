import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { ChevronRight, LockKeyhole, Receipt } from "lucide-react"
import { api, errorText } from "../lib/api"
import { dateTime, isActiveOrder, isCancelled, orderStatus, rupees } from "../lib/format"
import { useSession, useSignIn } from "../lib/session"
import { Badge, Button, Card, EmptyState, ErrorState, LinkButton, Skeleton } from "../components/ui"

export const restaurantOf = (o) => (o?.restaurantId && typeof o.restaurantId === "object" ? o.restaurantId : null)
export const orderNumber = (o) => o?.order_id || o?.orderId || String(o?._id || "").slice(-6).toUpperCase()

export default function Orders() {
  const { signedIn } = useSession()
  const signIn = useSignIn()
  const [state, setState] = useState({ loading: true, error: "", list: [], page: 1, pages: 1 })

  const load = async (page = 1) => {
    setState((s) => ({ ...s, loading: true, error: "" }))
    try {
      const d = await api("/food/orders", { query: { page, limit: 15 } })
      const list = d?.data || d?.orders || d?.docs || []
      setState((s) => ({
        loading: false,
        error: "",
        list: page === 1 ? list : [...s.list, ...list],
        page,
        pages: Number(d?.meta?.totalPages || d?.pagination?.totalPages || d?.totalPages) || 1,
      }))
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: errorText(e) }))
    }
  }

  useEffect(() => {
    if (signedIn) load(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn])

  if (!signedIn) {
    return <EmptyState icon={LockKeyhole} title="Sign in to see your orders" action={<Button onClick={signIn}>Sign in</Button>} />
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">My orders</h1>
      {state.error ? (
        <ErrorState text={state.error} onRetry={() => load(1)} />
      ) : state.loading && state.page === 1 ? (
        <div className="space-y-3">{Array.from({ length: 4 }, (_, n) => <Skeleton key={n} className="h-24" />)}</div>
      ) : state.list.length === 0 ? (
        <EmptyState icon={Receipt} title="No orders yet" text="Your food orders will show up here." action={<LinkButton to="/order/food">Order food</LinkButton>} />
      ) : (
        <ul className="space-y-3">
          {state.list.map((o) => {
            const s = orderStatus(o.orderStatus)
            const r = restaurantOf(o)
            return (
              <li key={o._id}>
                <Link to={`/order/orders/${o._id}`} className="block rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)]" data-testid="order-row">
                  <Card className="flex items-center gap-4 p-4 transition hover:shadow-md sm:p-5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{r?.restaurantName || o.restaurantName || "Restaurant"}</span>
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
