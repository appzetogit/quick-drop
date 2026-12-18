import { ShoppingBasket } from "lucide-react"
import { QtyStepper, cx } from "../components/ui"
import { rupees } from "../lib/format"
import { useCartStore } from "../lib/stores"
import { inStock, mrpOf, percentOff, priceOf, sizesOf, storeOpen } from "./products"

/**
 * A grocery tile: the add button turns into a quantity stepper in place, as in
 * quick-commerce apps. A product sold in several sizes opens the size picker.
 */
export default function ProductCard({ product, onAdd, onChooseSize }) {
  const sizes = sizesOf(product)
  const single = sizes.length === 1 ? sizes[0] : null
  const id = String(product._id || product.id)
  const lines = useCartStore((s) => s.carts.dailyneeds?.lines)
  const setQty = useCartStore((s) => s.setQty)
  const mine = (lines || []).filter((l) => l.itemId === id)
  const qty = mine.reduce((n, l) => n + l.qty, 0)
  const available = inStock(product, single) && storeOpen(product)
  const off = percentOff(product, single)
  const mrp = mrpOf(product, single)
  const shownPrice = sizes.length > 1 ? Math.min(...sizes.map((x) => Number(x.price))) : priceOf(product, single)

  return (
    <div className="group flex flex-col rounded-[20px] border border-slate-200/80 bg-white p-3 transition hover:shadow-md dark:border-slate-800 dark:bg-slate-900" data-testid="product-card">
      <div className="relative mb-3 aspect-square overflow-hidden rounded-2xl bg-slate-50 dark:bg-slate-800">
        {product.image ? (
          <img src={product.image} alt="" loading="lazy" className={cx("h-full w-full object-contain p-2", !available && "opacity-50 grayscale")} />
        ) : (
          <div className="flex h-full items-center justify-center text-slate-300"><ShoppingBasket className="h-10 w-10" /></div>
        )}
        {off > 0 && <span className="absolute left-2 top-2 rounded-lg bg-[var(--ws-accent)] px-1.5 py-0.5 text-[11px] font-bold text-white">{off}% OFF</span>}
      </div>
      <p className="line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-snug text-slate-900 dark:text-white">{product.name}</p>
      <p className="mt-0.5 text-xs text-slate-500">{single?.name || product.packSize || (sizes.length > 1 ? `${sizes.length} sizes` : "") || product.brand || "\u00a0"}</p>
      <div className="mt-auto flex items-end justify-between gap-2 pt-3">
        <div className="leading-tight">
          <p className="text-sm font-bold">{sizes.length > 1 && <span className="text-xs font-normal text-slate-500">from </span>}{rupees(shownPrice)}</p>
          {mrp && <s className="text-xs text-slate-400">{rupees(mrp)}</s>}
        </div>
        {!available ? (
          <span className="rounded-lg bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-500 dark:bg-slate-800">{storeOpen(product) ? "Out of stock" : "Store closed"}</span>
        ) : qty > 0 && mine.length === 1 && sizes.length <= 1 ? (
          <QtyStepper size="sm" value={qty} min={0} max={mine[0].maxQty || 20} onChange={(v) => setQty("dailyneeds", mine[0].key, v)} label={product.name} />
        ) : (
          <button
            type="button"
            onClick={() => (sizes.length > 1 ? onChooseSize(product) : onAdd(product, single))}
            className="rounded-xl border border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] px-4 py-1.5 text-sm font-bold text-[var(--ws-accent-ink)] hover:brightness-95"
            aria-label={`Add ${product.name}`}
            data-testid="product-add"
          >
            {qty > 0 ? `Add · ${qty}` : "ADD"}
          </button>
        )}
      </div>
    </div>
  )
}
