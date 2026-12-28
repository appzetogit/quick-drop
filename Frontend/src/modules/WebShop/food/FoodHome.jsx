import { useEffect, useMemo, useState } from "react"
import { Link, useOutletContext, useSearchParams } from "react-router-dom"
import { Clock, MapPinOff, Search, SlidersHorizontal, Star, UtensilsCrossed } from "lucide-react"
import { api, errorText } from "../lib/api"
import { useLocationStore } from "../lib/stores"
import { imageUrl } from "../lib/format"
import { Badge, Button, Card, EmptyState, ErrorState, SectionTitle, Skeleton, VegMark, cx } from "../components/ui"
import { SHELVES, ShelfPage, ShelfRow, ShelfTiles, useStoreCap } from "./DishShelves"

const PAGE = 24
/** Categories shown on a computer before "Show all"; a phone scrolls the row. */
const FIRST_CATEGORIES = 16

export const restaurantImage = (r) =>
  imageUrl(r?.coverImages?.[0]) || imageUrl(r?.coverImage) || imageUrl(r?.recommendedImages?.[0]) || imageUrl(r?.menuImages?.[0]) || imageUrl(r?.profileImage)

export const isOrderable = (r) => r && r.isAcceptingOrders !== false && r.isOpenNow !== false

export function RestaurantCard({ r }) {
  const open = isOrderable(r)
  const img = restaurantImage(r)
  return (
    <Link
      to={`/order/food/r/${r._id || r.id}`}
      className="group block focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)] focus-visible:ring-offset-2 rounded-[22px]"
      data-testid="restaurant-card"
    >
      <Card className="overflow-hidden transition group-hover:-translate-y-0.5 group-hover:shadow-lg">
        <div className="relative aspect-[16/10] overflow-hidden bg-slate-100 dark:bg-slate-800">
          {img ? (
            <img src={img} alt="" loading="lazy" className={cx("h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]", !open && "grayscale")} />
          ) : (
            <div className="flex h-full items-center justify-center text-slate-300"><UtensilsCrossed className="h-10 w-10" /></div>
          )}
          {r.offer && <span className="absolute bottom-0 left-0 right-0 bg-gradient-to-t from-black/70 to-transparent px-3 pb-2 pt-6 text-sm font-bold text-white">{r.offer}</span>}
          {!open && (
            <span className="absolute left-3 top-3 rounded-full bg-slate-900/85 px-2.5 py-1 text-xs font-semibold text-white">
              {r.opensAt ? `Opens ${r.opensAt}` : "Closed now"}
            </span>
          )}
        </div>
        <div className="space-y-1 p-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="line-clamp-1 text-base font-semibold text-slate-900 dark:text-white">{r.restaurantName || r.name}</h3>
            {Number(r.rating) > 0 && (
              <span className="flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-1.5 py-0.5 text-xs font-bold text-white">
                {Number(r.rating).toFixed(1)} <Star className="h-3 w-3 fill-current" />
              </span>
            )}
          </div>
          <p className="line-clamp-1 text-sm text-slate-500 dark:text-slate-400">
            {(r.cuisines || []).filter(Boolean).join(", ") || r.location?.area || r.location?.city || ""}
          </p>
          <div className="flex items-center gap-3 pt-1 text-xs font-medium text-slate-500">
            {r.estimatedDeliveryTime && (
              <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> {r.estimatedDeliveryTime}</span>
            )}
            {r.pureVegRestaurant && <span className="flex items-center gap-1"><VegMark className="h-3.5 w-3.5" /> Pure veg</span>}
            {r.freeDeliveryOffer?.isEnabled && <Badge tone="good">Free delivery</Badge>}
          </div>
        </div>
      </Card>
    </Link>
  )
}

function CardSkeleton() {
  return (
    <Card className="overflow-hidden">
      <Skeleton className="aspect-[16/10] rounded-none" />
      <div className="space-y-2 p-4">
        <Skeleton className="h-4 w-2/3" />
        <Skeleton className="h-3 w-1/2" />
      </div>
    </Card>
  )
}

function Banners() {
  const [banners, setBanners] = useState([])
  const [i, setI] = useState(0)
  useEffect(() => {
    api("/food/hero-banners/public", { auth: false })
      .then((d) => setBanners((d?.banners || []).filter((b) => b.imageUrl)))
      .catch(() => {})
  }, [])
  useEffect(() => {
    if (banners.length < 2) return undefined
    const t = setInterval(() => setI((n) => (n + 1) % banners.length), 5000)
    return () => clearInterval(t)
  }, [banners.length])
  if (!banners.length) {
    return (
      <div className="rounded-[28px] bg-gradient-to-r from-[var(--ws-hero-from)] to-[var(--ws-hero-to)] px-6 py-10 text-white sm:px-10 sm:py-14">
        <p className="text-sm font-semibold uppercase tracking-widest text-white/70">QuickDrops India Food</p>
        <h1 className="mt-2 max-w-xl text-3xl font-bold leading-tight sm:text-4xl">Your favourite restaurants, delivered hot.</h1>
      </div>
    )
  }
  return (
    <div className="relative overflow-hidden rounded-[28px] bg-slate-200 dark:bg-slate-800" aria-roledescription="carousel">
      <div className="flex transition-transform duration-500" style={{ transform: `translateX(-${i * 100}%)` }}>
        {banners.map((b) => (
          <img key={b._id} src={b.imageUrl} alt="" className="aspect-[21/9] w-full shrink-0 object-cover sm:aspect-[3/1]" />
        ))}
      </div>
      {banners.length > 1 && (
        <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5">
          {banners.map((b, n) => (
            <button key={b._id} type="button" aria-label={`Show banner ${n + 1}`} onClick={() => setI(n)} className={cx("h-2 rounded-full transition-all", n === i ? "w-6 bg-white" : "w-2 bg-white/60")} />
          ))}
        </div>
      )}
    </div>
  )
}

const FILTERS = [
  { key: "veg", label: "Pure veg" },
  { key: "rating", label: "Rating 4.0+" },
  { key: "fast", label: "Under 30 min" },
  { key: "open", label: "Open now" },
  { key: "freeDelivery", label: "Free delivery" },
]

export default function FoodHome() {
  const { openLocation } = useOutletContext()
  const { lat, lng, zoneId, label } = useLocationStore()
  const [params, setParams] = useSearchParams()
  const q = params.get("q") || ""
  // A picked category: `q` is then only its name, for the heading.
  const cat = params.get("cat") || ""
  const shelf = !q && Object.hasOwn(SHELVES, params.get("shelf") || "") ? params.get("shelf") : ""
  const cap = useStoreCap()
  const openShelf = (key) => {
    setParams({ shelf: key })
    window.scrollTo?.(0, 0)
  }
  const [qInput, setQInput] = useState(q)
  const [filters, setFilters] = useState({})
  const [state, setState] = useState({ loading: true, error: "", list: [], total: 0, page: 1 })
  const [categories, setCategories] = useState([])
  const [allCategories, setAllCategories] = useState(false)

  useEffect(() => setQInput(q), [q])

  // The customer's own zone. Asked without one, the server answers with only the
  // few categories that belong to no zone, whoever is asking.
  useEffect(() => {
    if (!zoneId) {
      setCategories([])
      return undefined
    }
    let stale = false
    api("/food/restaurant/categories/public", { query: { zoneId }, auth: false })
      .then((d) => !stale && setCategories((d?.categories || []).filter((c) => c.image && c.isActive !== false)))
      .catch(() => !stale && setCategories([]))
    return () => {
      stale = true
    }
  }, [zoneId])

  const load = async (page = 1) => {
    if (lat == null) return
    setState((s) => ({ ...s, loading: true, error: "" }))
    try {
      const d = q
        ? // By id for a category: few dishes are named "Beverages" or "Veg Main Course".
          await api("/food/search/unified", { query: { ...(cat ? { categoryId: cat } : { q }), lat, lng, zoneId, page, limit: PAGE }, auth: false })
        : await api("/food/restaurant/restaurants", { query: { lat, lng, zoneId, page, limit: PAGE }, auth: false })
      const list = d?.restaurants || []
      setState((s) => ({ loading: false, error: "", list: page === 1 ? list : [...s.list, ...list], total: Number(d?.total) || list.length, page }))
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: errorText(e) }))
    }
  }

  useEffect(() => {
    load(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lng, zoneId, q, cat])

  const shown = useMemo(
    () =>
      state.list.filter(
        (r) =>
          (!filters.veg || r.pureVegRestaurant) &&
          (!filters.rating || Number(r.rating) >= 4) &&
          (!filters.fast || (Number(r.estimatedDeliveryTimeMinutes) || 99) <= 30) &&
          (!filters.open || isOrderable(r)) &&
          (!filters.freeDelivery || r.freeDeliveryOffer?.isEnabled),
      ),
    [state.list, filters],
  )

  if (lat == null) {
    return (
      <EmptyState
        icon={MapPinOff}
        title="Where should we deliver?"
        text="Set your location to see restaurants that deliver to you."
        action={<Button onClick={openLocation}>Set location</Button>}
      />
    )
  }

  if (shelf) return <ShelfPage key={shelf} shelf={shelf} cap={cap} zoneId={zoneId} onBack={() => setParams({})} />

  return (
    <div className="space-y-10">
      {!q && <Banners />}
      {!q && zoneId && <ShelfTiles cap={cap} onOpen={openShelf} />}

      <form
        role="search"
        className="md:hidden"
        onSubmit={(e) => {
          e.preventDefault()
          setParams(qInput.trim() ? { q: qInput.trim() } : {})
        }}
      >
        <label className="relative block">
          <span className="sr-only">Search restaurants and dishes</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search restaurants or dishes" className="h-12 w-full rounded-2xl border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-[var(--ws-accent)] dark:border-slate-700 dark:bg-slate-900" />
        </label>
      </form>

      {!q && categories.length > 0 && (
        <section>
          <SectionTitle
            action={
              categories.length > FIRST_CATEGORIES ? (
                <Button variant="ghost" size="sm" className="hidden md:inline-flex" aria-expanded={allCategories} onClick={() => setAllCategories((v) => !v)}>
                  {allCategories ? "Show less" : `Show all ${categories.length}`}
                </Button>
              ) : null
            }
          >
            What's on your mind?
          </SectionTitle>
          <div className="flex gap-4 overflow-x-auto pb-2 [scrollbar-width:none] md:flex-wrap md:overflow-visible">
            {categories.map((c, i) => (
              <button
                key={c._id}
                type="button"
                onClick={() => setParams({ q: c.name, cat: c._id })}
                className={cx("flex w-24 shrink-0 flex-col items-center gap-2 text-center", i >= FIRST_CATEGORIES && !allCategories && "md:hidden")}
              >
                <img src={c.image} alt="" loading="lazy" className="h-20 w-20 rounded-full object-cover shadow-sm ring-1 ring-slate-200 transition hover:scale-105 dark:ring-slate-700" />
                <span className="line-clamp-2 text-xs font-semibold text-slate-700 dark:text-slate-200">{c.name}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {!q && zoneId && (
        <>
          <ShelfRow shelf="trending" cap={cap} zoneId={zoneId} onOpen={openShelf} />
          <ShelfRow shelf="store99" cap={cap} zoneId={zoneId} onOpen={openShelf} />
        </>
      )}

      <section>
        <SectionTitle
          action={q ? <Button variant="ghost" size="sm" onClick={() => setParams({})}>Clear search</Button> : null}
        >
          {cat && q ? q : q ? `Results for “${q}”` : `Restaurants delivering to ${label || "you"}`}
        </SectionTitle>

        <div className="mb-5 flex flex-wrap items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-slate-400" aria-hidden />
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              aria-pressed={!!filters[f.key]}
              onClick={() => setFilters((s) => ({ ...s, [f.key]: !s[f.key] }))}
              className={cx(
                "rounded-full border px-3.5 py-1.5 text-sm font-semibold transition",
                filters[f.key] ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]" : "border-slate-300 bg-white text-slate-600 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>

        {state.error ? (
          <ErrorState text={state.error} onRetry={() => load(1)} />
        ) : state.loading && state.page === 1 ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 8 }, (_, n) => <CardSkeleton key={n} />)}
          </div>
        ) : shown.length === 0 ? (
          <EmptyState
            icon={UtensilsCrossed}
            title={q ? "Nothing matches that" : zoneId ? "No restaurants match these filters" : "We don't deliver here yet"}
            text={q ? "Try another dish or restaurant name." : zoneId ? "Try turning a filter off." : "Try another address. We're growing fast."}
            action={!zoneId && !q ? <Button onClick={openLocation}>Change location</Button> : null}
          />
        ) : (
          <>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {shown.map((r) => <RestaurantCard key={r._id || r.id} r={r} />)}
            </div>
            {state.list.length < state.total && (
              <div className="mt-8 flex justify-center">
                <Button variant="outline" loading={state.loading} onClick={() => load(state.page + 1)}>Show more restaurants</Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
