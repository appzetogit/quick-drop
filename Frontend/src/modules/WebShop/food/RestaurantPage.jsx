import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useParams, useSearchParams } from "react-router-dom"
import { ArrowLeft, Clock, MapPin, Search, Star, UtensilsCrossed } from "lucide-react"
import { api, errorText } from "../lib/api"
import { imageUrl, rupees } from "../lib/format"
import { cartCount, cartSubtotal, useCartStore } from "../lib/stores"
import { Badge, Button, Card, EmptyState, ErrorState, LinkButton, Modal, Skeleton, VegMark, cx } from "../components/ui"
import { isOrderable, restaurantImage } from "./FoodHome"
import { isAvailable, isVeg, startingPrice, unavailableReason, variantsOf, addonsFor, buildLine } from "./menu"
import ItemDialog from "./ItemDialog"
import CartPanel from "./CartPanel"

function MenuItem({ item, store, catalogue, onCustomise, onAdded }) {
  const cartLines = useCartStore((s) => s.carts.food?.store?.id === store.id ? s.carts.food.lines : null)
  const inCart = (cartLines || []).filter((l) => l.itemId === String(item.id || item._id)).reduce((n, l) => n + l.qty, 0)
  const available = isAvailable(item) && isOrderable(store.raw)
  const needsChoice = variantsOf(item).length > 0 || addonsFor(item, null, catalogue).length > 0
  const price = startingPrice(item)

  return (
    <div className="flex gap-4 border-b border-slate-100 py-5 last:border-0 dark:border-slate-800" data-testid="menu-item">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <VegMark veg={isVeg(item)} />
          {item.isRecommended && <Badge tone="accent">Bestseller</Badge>}
        </div>
        <h3 className="mt-1.5 font-semibold text-slate-900 dark:text-white">{item.name}</h3>
        <p className="mt-0.5 text-sm font-semibold">
          {variantsOf(item).length > 0 && <span className="font-normal text-slate-500">from </span>}
          {rupees(price)}
          {Number(item.strikePrice) > Number(item.price) && !variantsOf(item).length && (
            <s className="ml-1.5 font-normal text-slate-400">{rupees(item.strikePrice)}</s>
          )}
        </p>
        {item.description && <p className="mt-1.5 line-clamp-2 text-sm text-slate-500 dark:text-slate-400">{item.description}</p>}
        {!isAvailable(item) && <p className="mt-1.5 text-xs font-semibold text-amber-700">{unavailableReason(item)}</p>}
      </div>
      <div className="relative w-32 shrink-0 sm:w-36">
        {item.image ? (
          <img src={item.image} alt="" loading="lazy" className={cx("aspect-square w-full rounded-2xl object-cover", !available && "grayscale opacity-70")} />
        ) : (
          <div className="aspect-square w-full rounded-2xl bg-slate-100 dark:bg-slate-800" />
        )}
        <div className="absolute -bottom-3 left-1/2 -translate-x-1/2">
          <button
            type="button"
            disabled={!available}
            onClick={() => (needsChoice ? onCustomise(item) : onAdded(buildLine({ item })))}
            className="min-w-24 rounded-xl border border-slate-200 bg-white px-4 py-1.5 text-sm font-bold uppercase text-[var(--ws-accent)] shadow-md transition hover:bg-[var(--ws-accent-soft)] disabled:cursor-not-allowed disabled:text-slate-400 disabled:shadow-none dark:border-slate-700 dark:bg-slate-900"
            aria-label={`Add ${item.name}`}
            data-testid="menu-item-add"
          >
            {inCart > 0 ? `Add · ${inCart}` : "Add"}
          </button>
          {needsChoice && available && <p className="mt-1 text-center text-[10px] text-slate-400">Customisable</p>}
        </div>
      </div>
    </div>
  )
}

export default function RestaurantPage() {
  const { id } = useParams()
  const [params, setParams] = useSearchParams()
  const dishId = params.get("dish")
  const [state, setState] = useState({ loading: true, error: "", restaurant: null, sections: [], addons: [] })
  const [query, setQuery] = useState("")
  const [vegOnly, setVegOnly] = useState(false)
  const [dialogItem, setDialogItem] = useState(null)
  const [conflict, setConflict] = useState(null)
  const [activeSection, setActiveSection] = useState("")
  const add = useCartStore((s) => s.add)
  const cart = useCartStore((s) => s.carts.food)
  const sectionRefs = useRef({})

  const load = async () => {
    setState((s) => ({ ...s, loading: true, error: "" }))
    try {
      const [r, m, a] = await Promise.all([
        api(`/food/restaurant/restaurants/${id}`, { auth: false }),
        api(`/food/restaurant/restaurants/${id}/menu`, { auth: false }),
        api(`/food/restaurant/restaurants/${id}/addons`, { auth: false }).catch(() => ({ addons: [] })),
      ])
      setState({
        loading: false,
        error: "",
        restaurant: r?.restaurant || r,
        sections: (m?.menu?.sections || []).filter((s) => (s.items || []).length),
        addons: a?.addons || [],
      })
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: errorText(e) }))
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  const r = state.restaurant
  const store = useMemo(() => (r ? { id: String(r._id || id), name: r.restaurantName || r.name, raw: r } : null), [r, id])

  // Opened from a dish on the food page: show that dish, once, ready to add.
  useEffect(() => {
    if (!dishId || !store || state.loading) return
    const dish = state.sections.flatMap((s) => s.items).find((i) => String(i.id || i._id) === dishId)
    if (dish && isAvailable(dish) && isOrderable(store.raw)) setDialogItem(dish)
    else if (dish) setQuery(dish.name)
    setParams({}, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dishId, store, state.loading])

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase()
    return state.sections
      .map((s) => ({
        ...s,
        items: (s.items || []).filter(
          (i) => (!vegOnly || isVeg(i)) && (!q || i.name?.toLowerCase().includes(q) || i.description?.toLowerCase().includes(q)),
        ),
      }))
      .filter((s) => s.items.length)
  }, [state.sections, query, vegOnly])

  const addLine = (line, replace = false) => {
    const storeRef = { id: store.id, name: store.name }
    const result = add("food", storeRef, line, { replace })
    // Either way the size picker closes; a clash then asks on its own.
    setDialogItem(null)
    if (result === "other-store") setConflict(line)
  }

  const jump = (sid) => {
    setActiveSection(sid)
    sectionRefs.current[sid]?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  if (state.loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-56 w-full rounded-[28px]" />
        <div className="grid gap-6 lg:grid-cols-[220px_1fr_340px]">
          <Skeleton className="hidden h-80 lg:block" />
          <div className="space-y-4">{Array.from({ length: 5 }, (_, n) => <Skeleton key={n} className="h-28" />)}</div>
          <Skeleton className="hidden h-64 lg:block" />
        </div>
      </div>
    )
  }
  if (state.error) return <ErrorState text={state.error} onRetry={load} />
  if (!r) return <EmptyState icon={UtensilsCrossed} title="Restaurant not found" action={<LinkButton to="/order/food">Back to restaurants</LinkButton>} />

  const open = isOrderable(r)
  const myCart = cart?.store?.id === store.id ? cart : null
  const count = cartCount(myCart)

  return (
    <div className="space-y-6">
      <Link to="/order/food" className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white">
        <ArrowLeft className="h-4 w-4" /> All restaurants
      </Link>

      <Card className="overflow-hidden">
        <div className="grid md:grid-cols-[1fr_320px]">
          <div className="order-2 space-y-3 p-6 md:order-1 md:p-8">
            <div className="flex flex-wrap items-center gap-2">
              {r.pureVegRestaurant && <Badge tone="good"><VegMark className="h-3 w-3" /> Pure veg</Badge>}
              {open ? <Badge tone="good">Open now{r.closesAt ? ` · till ${r.closesAt}` : ""}</Badge> : <Badge tone="bad">{r.opensAt ? `Closed · opens ${r.opensAt}` : "Closed now"}</Badge>}
            </div>
            <h1 className="text-3xl font-bold tracking-tight">{r.restaurantName || r.name}</h1>
            {(r.cuisines || []).length > 0 && <p className="text-slate-500">{r.cuisines.join(", ")}</p>}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-sm text-slate-600 dark:text-slate-300">
              {Number(r.rating) > 0 && (
                <span className="flex items-center gap-1 font-semibold">
                  <Star className="h-4 w-4 fill-amber-400 text-amber-400" /> {Number(r.rating).toFixed(1)}
                  <span className="font-normal text-slate-400">({r.totalRatings || 0})</span>
                </span>
              )}
              {r.estimatedDeliveryTime && <span className="flex items-center gap-1"><Clock className="h-4 w-4" /> {r.estimatedDeliveryTime}</span>}
              {(r.location?.area || r.location?.city) && <span className="flex items-center gap-1"><MapPin className="h-4 w-4" /> {[r.location?.area, r.location?.city].filter(Boolean).join(", ")}</span>}
            </div>
            {r.offer && <p className="rounded-xl bg-[var(--ws-accent-soft)] px-3 py-2 text-sm font-semibold text-[var(--ws-accent-ink)]">{r.offer}</p>}
          </div>
          <div className="order-1 aspect-[16/9] bg-slate-100 md:order-2 md:aspect-auto dark:bg-slate-800">
            {restaurantImage(r) && <img src={restaurantImage(r) || imageUrl(r.profileImage)} alt="" className="h-full w-full object-cover" />}
          </div>
        </div>
      </Card>

      {!open && (
        <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
          This restaurant isn't taking orders right now{r.opensAt ? ` — it opens at ${r.opensAt}` : ""}. You can still browse the menu.
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-[220px_1fr_340px]">
        {/* Category list */}
        <aside className="hidden lg:block">
          <nav aria-label="Menu sections" className="sticky top-36 max-h-[calc(100vh-10rem)] space-y-0.5 overflow-y-auto pr-2">
            {sections.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => jump(s.id)}
                className={cx(
                  "flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm transition",
                  activeSection === s.id ? "bg-[var(--ws-accent-soft)] font-semibold text-[var(--ws-accent-ink)]" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                )}
              >
                <span className="truncate">{s.name}</span>
                <span className="text-xs text-slate-400">{s.items.length}</span>
              </button>
            ))}
          </nav>
        </aside>

        {/* Menu */}
        <div className="min-w-0">
          <div className="sticky top-32 z-10 -mx-1 mb-2 flex flex-wrap items-center gap-3 bg-[#F7F8FA]/95 px-1 py-2 backdrop-blur dark:bg-[#0B0F14]/95">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search this menu</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search this menu" className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-[var(--ws-accent)] dark:border-slate-700 dark:bg-slate-900" />
            </label>
            {!r.pureVegRestaurant && (
              <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
                <input type="checkbox" className="h-4 w-4 accent-green-600" checked={vegOnly} onChange={(e) => setVegOnly(e.target.checked)} />
                Veg only
              </label>
            )}
          </div>
          {/* Category chips on smaller screens */}
          <div className="mb-2 flex gap-2 overflow-x-auto pb-2 [scrollbar-width:none] lg:hidden">
            {sections.map((s) => (
              <button key={s.id} type="button" onClick={() => jump(s.id)} className="shrink-0 rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                {s.name}
              </button>
            ))}
          </div>

          {sections.length === 0 ? (
            <EmptyState icon={Search} title="No dishes match" text="Try a different search or turn off Veg only." />
          ) : (
            sections.map((s) => (
              <section key={s.id} ref={(el) => (sectionRefs.current[s.id] = el)} className="scroll-mt-48">
                <h2 className="mt-6 text-lg font-bold">{s.name} <span className="text-sm font-normal text-slate-400">({s.items.length})</span></h2>
                <Card className="mt-3 px-5">
                  {s.items.map((item) => (
                    <MenuItem key={item.id || item._id} item={item} store={store} catalogue={state.addons} onCustomise={setDialogItem} onAdded={(line) => addLine(line)} />
                  ))}
                </Card>
              </section>
            ))
          )}
        </div>

        {/* Cart */}
        <aside className="hidden lg:block">
          <div className="sticky top-36">
            <CartPanel />
          </div>
        </aside>
      </div>

      {/* Phone / tablet cart bar */}
      {count > 0 && (
        <div className="fixed inset-x-0 bottom-16 z-40 px-4 md:bottom-4 lg:hidden">
          <Link to="/order/food/checkout" className="mx-auto flex max-w-xl items-center justify-between rounded-2xl bg-[var(--ws-accent)] px-5 py-3.5 font-semibold text-white shadow-xl">
            <span>{count} item{count > 1 ? "s" : ""} · {rupees(cartSubtotal(myCart))}</span>
            <span>View cart →</span>
          </Link>
        </div>
      )}

      <ItemDialog item={dialogItem} addonCatalogue={state.addons} open={!!dialogItem} onOpenChange={(v) => !v && setDialogItem(null)} onAdd={(line) => addLine(line)} />

      <Modal
        open={!!conflict}
        onOpenChange={(v) => !v && setConflict(null)}
        title="Start a new cart?"
        description={`Your cart has dishes from ${cart?.store?.name || "another restaurant"}. Adding this will clear it.`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConflict(null)}>Keep current cart</Button>
            <Button onClick={() => { addLine(conflict, true); setConflict(null) }}>Start new cart</Button>
          </div>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">You can order from one restaurant at a time.</p>
      </Modal>
    </div>
  )
}
