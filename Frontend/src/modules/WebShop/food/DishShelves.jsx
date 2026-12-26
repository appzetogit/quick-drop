import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowLeft, Flame, Gift, IndianRupee, UtensilsCrossed } from "lucide-react"
import { api, errorText } from "../lib/api"
import { rupees } from "../lib/format"
import { Button, Card, EmptyState, ErrorState, SectionTitle, Skeleton, VegMark, cx } from "../components/ui"
import { isAvailable, isVeg, startingPrice, unavailableReason, variantsOf } from "./menu"

/** Dishes in a row on the food page; "See all" opens the whole shelf. */
const ROW = 12

/** The same dish lists as the app's Trending Now, ₹99 Store and Buy 1 Get 1. */
export const SHELVES = {
  trending: {
    title: () => "Trending now",
    icon: Flame,
    tint: "bg-orange-50 text-orange-700 dark:bg-orange-950 dark:text-orange-300",
    path: "/food/restaurant/public/trending-foods",
    query: {},
    empty: "Nothing trending right now",
  },
  store99: {
    title: (cap) => `₹${cap} Store`,
    icon: IndianRupee,
    tint: "bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300",
    path: "/food/restaurant/public/foods",
    query: { promo: "switch99" },
    all: 200,
    empty: "Nothing in this store right now",
  },
  bogo: {
    title: () => "Buy 1 Get 1 Free",
    icon: Gift,
    tint: "bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300",
    path: "/food/restaurant/public/foods",
    query: {},
    all: 1000,
    keep: (f) => !!f.bogo,
    empty: "No Buy 1 Get 1 offers right now",
  },
}

/** The price cap the admin set for the ₹99 store; the shelf is named after it. */
export function useStoreCap() {
  const [cap, setCap] = useState(99)
  useEffect(() => {
    api("/food/landing/settings/public", { auth: false })
      .then((d) => Number(d?.ninetyNineStoreMaxPrice) > 0 && setCap(Number(d.ninetyNineStoreMaxPrice)))
      .catch(() => {})
  }, [])
  return cap
}

function useDishes(shelf, zoneId, limit) {
  const [state, setState] = useState({ loading: true, error: "", dishes: [] })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!zoneId) {
      setState({ loading: false, error: "", dishes: [] })
      return undefined
    }
    let stale = false
    const { path, query, keep } = SHELVES[shelf]
    setState({ loading: true, error: "", dishes: [] })
    api(path, { query: { zoneId, ...query, ...(limit ? { limit } : {}) }, auth: false })
      .then((d) => !stale && setState({ loading: false, error: "", dishes: (d?.foods || []).filter((f) => f.restaurantId && (!keep || keep(f))) }))
      .catch((e) => !stale && setState({ loading: false, error: errorText(e), dishes: [] }))
    return () => {
      stale = true
    }
  }, [shelf, zoneId, limit, attempt])
  return { ...state, retry: () => setAttempt((n) => n + 1) }
}

/** A dish that opens at its own restaurant, ready to add. */
export function DishCard({ dish }) {
  const available = isAvailable(dish)
  const sizes = variantsOf(dish).length > 0
  return (
    <Link
      to={`/order/food/r/${dish.restaurantId}?dish=${dish.id || dish._id}`}
      className="group block h-full rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)] focus-visible:ring-offset-2"
      data-testid="dish-card"
    >
      <Card className="h-full overflow-hidden transition group-hover:-translate-y-0.5 group-hover:shadow-lg">
        <div className="aspect-[4/3] overflow-hidden bg-slate-100 dark:bg-slate-800">
          {dish.image ? (
            <img src={dish.image} alt="" loading="lazy" className={cx("h-full w-full object-cover", !available && "grayscale opacity-70")} />
          ) : (
            <div className="flex h-full items-center justify-center text-slate-300"><UtensilsCrossed className="h-8 w-8" /></div>
          )}
        </div>
        <div className="space-y-1 p-3">
          <h3 className="flex items-start gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
            <VegMark veg={isVeg(dish)} className="mt-0.5 shrink-0" />
            <span className="line-clamp-2">{dish.name}</span>
          </h3>
          {dish.restaurantName && <p className="line-clamp-1 text-xs text-slate-500 dark:text-slate-400">{dish.restaurantName}</p>}
          <p className="text-sm font-bold">
            {sizes && <span className="font-normal text-slate-500">from </span>}
            {rupees(startingPrice(dish))}
            {!sizes && Number(dish.strikePrice) > Number(dish.price) && <s className="ml-1.5 font-normal text-slate-400">{rupees(dish.strikePrice)}</s>}
          </p>
          {!available && <p className="text-xs font-semibold text-amber-700">{unavailableReason(dish)}</p>}
        </div>
      </Card>
    </Link>
  )
}

export function ShelfTiles({ cap, onOpen }) {
  return (
    <nav aria-label="Offers" className="flex gap-3 overflow-x-auto pb-1 [scrollbar-width:none]">
      {Object.entries(SHELVES).map(([key, { title, icon: Icon, tint }]) => (
        <button key={key} type="button" onClick={() => onOpen(key)} className={cx("flex shrink-0 items-center gap-2 rounded-2xl px-4 py-3 text-sm font-semibold transition hover:brightness-95", tint)}>
          <Icon className="h-4 w-4" aria-hidden /> {title(cap)}
        </button>
      ))}
    </nav>
  )
}

/** One row on the food page. Nothing on the shelf, or it failed: no row. */
export function ShelfRow({ shelf, cap, zoneId, onOpen }) {
  const { dishes } = useDishes(shelf, zoneId, ROW)
  if (!dishes.length) return null
  const title = SHELVES[shelf].title(cap)
  return (
    <section aria-label={title}>
      <SectionTitle action={<Button variant="ghost" size="sm" onClick={() => onOpen(shelf)} aria-label={`See all in ${title}`}>See all</Button>}>{title}</SectionTitle>
      <div className="flex gap-4 overflow-x-auto pb-3">
        {dishes.map((d) => <div key={d.id || d._id} className="w-40 shrink-0 sm:w-48"><DishCard dish={d} /></div>)}
      </div>
    </section>
  )
}

/** The whole shelf, at ?shelf=. */
export function ShelfPage({ shelf, cap, zoneId, onBack }) {
  const { all, title, empty, icon } = SHELVES[shelf]
  const { loading, error, dishes, retry } = useDishes(shelf, zoneId, all)
  return (
    <section>
      <button type="button" onClick={onBack} className="mb-4 inline-flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white">
        <ArrowLeft className="h-4 w-4" /> All restaurants
      </button>
      <SectionTitle>{title(cap)}</SectionTitle>
      {error ? (
        <ErrorState text={error} onRetry={retry} />
      ) : !loading && !dishes.length ? (
        <EmptyState icon={icon} title={empty} text="Please check back soon." action={<Button onClick={onBack}>See restaurants</Button>} />
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {loading ? Array.from({ length: 12 }, (_, n) => <Skeleton key={n} className="aspect-[3/4] rounded-[22px]" />) : dishes.map((d) => <DishCard key={d.id || d._id} dish={d} />)}
        </div>
      )}
    </section>
  )
}
