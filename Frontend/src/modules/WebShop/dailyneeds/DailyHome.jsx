import { useEffect, useState } from "react"
import { Link, useOutletContext, useSearchParams } from "react-router-dom"
import { Clock, MapPinOff, Search, ShoppingBasket, Store } from "lucide-react"
import { api, errorText } from "../lib/api"
import { rupees } from "../lib/format"
import { cartCount, cartSubtotal, useCartStore, useLocationStore } from "../lib/stores"
import { Button, EmptyState, ErrorState, Modal, Skeleton, cx } from "../components/ui"
import CartPanel from "../food/CartPanel"
import ProductCard from "./ProductCard"
import SizeDialog from "./SizeDialog"
import { productLine, storeOf } from "./products"

const PAGE = 40

function Banners() {
  const [banners, setBanners] = useState([])
  const [i, setI] = useState(0)
  useEffect(() => {
    api("/qc/hero-banners/public", { auth: false })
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
      <div className="rounded-[28px] bg-gradient-to-r from-[var(--ws-hero-from)] to-[var(--ws-hero-to)] px-6 py-10 text-white sm:px-10">
        <p className="text-sm font-semibold uppercase tracking-widest text-white/70">QuickDrops India Daily needs</p>
        <h1 className="mt-2 max-w-xl text-3xl font-bold leading-tight sm:text-4xl">Groceries and essentials, delivered in minutes.</h1>
      </div>
    )
  }
  return (
    <div className="relative overflow-hidden rounded-[28px] bg-slate-200 dark:bg-slate-800">
      <div className="flex transition-transform duration-500" style={{ transform: `translateX(-${i * 100}%)` }}>
        {banners.map((b) => <img key={b._id} src={b.imageUrl} alt="" className="aspect-[21/9] w-full shrink-0 object-cover sm:aspect-[4/1]" />)}
      </div>
    </div>
  )
}

export default function DailyHome() {
  const { openLocation, services } = useOutletContext()
  const { lat, lng } = useLocationStore()
  const [params, setParams] = useSearchParams()
  const q = params.get("q") || ""
  const categoryId = params.get("c") || ""
  const [qInput, setQInput] = useState(q)
  const [inStockOnly, setInStockOnly] = useState(false)
  const [categories, setCategories] = useState([])
  const [state, setState] = useState({ loading: true, error: "", list: [], total: 0, page: 1 })
  const [sizeFor, setSizeFor] = useState(null)
  const [conflict, setConflict] = useState(null)
  const add = useCartStore((s) => s.add)
  const cart = useCartStore((s) => s.carts.dailyneeds)
  const zoneId = services?.quick?.zone?.id

  useEffect(() => setQInput(q), [q])

  useEffect(() => {
    api("/qc/search/categories/admin", { query: { zoneId }, auth: false })
      .then((d) => setCategories((d?.categories || []).filter((c) => c.isActive !== false)))
      .catch(() => setCategories([]))
  }, [zoneId])

  const load = async (page = 1) => {
    if (lat == null) return
    setState((s) => ({ ...s, loading: true, error: "" }))
    try {
      const d = await api("/qc/search/products", {
        query: { lat, lng, q, categoryId, inStockOnly: inStockOnly ? "true" : undefined, page, limit: PAGE },
        auth: false,
      })
      const list = d?.products || []
      setState((s) => ({ loading: false, error: "", list: page === 1 ? list : [...s.list, ...list], total: Number(d?.total) || list.length, page }))
    } catch (e) {
      setState((s) => ({ ...s, loading: false, error: errorText(e) }))
    }
  }

  useEffect(() => {
    load(1)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lng, q, categoryId, inStockOnly])

  const addLine = (product, line, replace = false) => {
    setSizeFor(null)
    if (add("dailyneeds", storeOf(product), line, { replace }) === "other-store") setConflict({ product, line })
  }

  const setParam = (k, v) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next)
  }

  if (lat == null) {
    return <EmptyState icon={MapPinOff} title="Where should we deliver?" text="Set your location to see what's available near you." action={<Button onClick={openLocation}>Set location</Button>} />
  }

  const stores = [...new Map(state.list.map((p) => [storeOf(p).id, p.seller])).values()].filter(Boolean)
  const filtering = q || categoryId || inStockOnly
  const myCart = cart?.lines?.length ? cart : null
  const activeCategory = categories.find((c) => c._id === categoryId)

  return (
    <div className="space-y-8">
      {!filtering && <Banners />}

      {stores.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl bg-[var(--ws-accent-soft)] px-5 py-3 text-sm text-[var(--ws-accent-ink)]">
          {stores.map((s) => (
            <span key={s._id} className="flex items-center gap-2 font-semibold">
              <Store className="h-4 w-4" /> {s.name}
              {s.estimatedDeliveryTimeMinutes ? <span className="flex items-center gap-1 font-normal"><Clock className="h-3.5 w-3.5" /> {s.estimatedDeliveryTimeMinutes} min</span> : null}
              {s.isAcceptingOrders === false && <span className="rounded-full bg-white/70 px-2 py-0.5 text-xs font-semibold text-slate-700">Closed now</span>}
            </span>
          ))}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[220px_1fr] xl:grid-cols-[220px_1fr_320px]">
        <aside className="hidden lg:block">
          <nav aria-label="Categories" className="sticky top-36 max-h-[calc(100vh-10rem)] space-y-0.5 overflow-y-auto pr-2">
            <button type="button" onClick={() => setParam("c", "")} className={cx("w-full rounded-xl px-3 py-2 text-left text-sm", !categoryId ? "bg-[var(--ws-accent-soft)] font-semibold text-[var(--ws-accent-ink)]" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>All products</button>
            {categories.map((c) => (
              <button key={c._id} type="button" onClick={() => setParam("c", c._id)} className={cx("flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm", categoryId === c._id ? "bg-[var(--ws-accent-soft)] font-semibold text-[var(--ws-accent-ink)]" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800")}>
                {c.image ? <img src={c.image} alt="" className="h-7 w-7 shrink-0 rounded-lg object-cover" /> : <span className="h-7 w-7 shrink-0 rounded-lg bg-slate-100 dark:bg-slate-800" />}
                <span className="line-clamp-2">{c.name}</span>
              </button>
            ))}
          </nav>
        </aside>

        <section className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <form
              role="search"
              className="min-w-0 flex-1"
              onSubmit={(e) => {
                e.preventDefault()
                setParam("q", qInput.trim())
              }}
            >
              <label className="relative block">
                <span className="sr-only">Search groceries</span>
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input value={qInput} onChange={(e) => setQInput(e.target.value)} placeholder="Search atta, milk, soap…" className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-sm outline-none focus:border-[var(--ws-accent)] dark:border-slate-700 dark:bg-slate-900" />
              </label>
            </form>
            <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
              <input type="checkbox" className="h-4 w-4 accent-[var(--ws-accent)]" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)} />
              In stock only
            </label>
          </div>

          <div className="mb-4 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] lg:hidden">
            {[{ _id: "", name: "All" }, ...categories].map((c) => (
              <button key={c._id || "all"} type="button" onClick={() => setParam("c", c._id)} className={cx("shrink-0 rounded-full border px-3 py-1 text-xs font-semibold", categoryId === c._id ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]" : "border-slate-300 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300")}>
                {c.name}
              </button>
            ))}
          </div>

          <h1 className="mb-4 text-xl font-semibold tracking-tight sm:text-2xl">
            {q ? `Results for “${q}”` : activeCategory ? activeCategory.name : "Shop daily needs"}
            {!state.loading && state.total > 0 && <span className="ml-2 text-sm font-normal text-slate-400">{state.total} items</span>}
          </h1>

          {state.error ? (
            <ErrorState text={state.error} onRetry={() => load(1)} />
          ) : state.loading && state.page === 1 ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-4">
              {Array.from({ length: 8 }, (_, n) => <Skeleton key={n} className="aspect-[3/4]" />)}
            </div>
          ) : state.list.length === 0 ? (
            filtering ? (
              <EmptyState icon={Search} title="Nothing found" text="Try another search or category." action={<Button variant="outline" onClick={() => { setParams({}); setInStockOnly(false) }}>Clear filters</Button>} />
            ) : (
              <EmptyState icon={ShoppingBasket} title="No store delivers daily needs here yet" text="We're adding stores near you. Try another address." action={<Button onClick={openLocation}>Change location</Button>} />
            )
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-4">
                {state.list.map((p) => (
                  <ProductCard key={p._id} product={p} onAdd={(prod, size) => addLine(prod, productLine(prod, size))} onChooseSize={setSizeFor} />
                ))}
              </div>
              {state.list.length < state.total && (
                <div className="mt-8 flex justify-center">
                  <Button variant="outline" loading={state.loading} onClick={() => load(state.page + 1)}>Show more</Button>
                </div>
              )}
            </>
          )}
        </section>

        <aside className="hidden xl:block">
          <div className="sticky top-36"><CartPanel module="dailyneeds" /></div>
        </aside>
      </div>

      {myCart && (
        <div className="fixed inset-x-0 bottom-16 z-40 px-4 md:bottom-4 xl:hidden">
          <Link to="/order/daily-needs/checkout" className="mx-auto flex max-w-xl items-center justify-between rounded-2xl bg-[var(--ws-accent)] px-5 py-3.5 font-semibold text-white shadow-xl">
            <span>{cartCount(myCart)} item{cartCount(myCart) > 1 ? "s" : ""} · {rupees(cartSubtotal(myCart))}</span>
            <span>View cart →</span>
          </Link>
        </div>
      )}

      <SizeDialog product={sizeFor} open={!!sizeFor} onOpenChange={(v) => !v && setSizeFor(null)} onAdd={(line) => addLine(sizeFor, line)} />

      <Modal
        open={!!conflict}
        onOpenChange={(v) => !v && setConflict(null)}
        title="Start a new cart?"
        description={`Your cart has items from ${cart?.store?.name || "another store"}. Adding this will clear it.`}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConflict(null)}>Keep current cart</Button>
            <Button onClick={() => { addLine(conflict.product, conflict.line, true); setConflict(null) }}>Start new cart</Button>
          </div>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">Each order comes from one store.</p>
      </Modal>
    </div>
  )
}
