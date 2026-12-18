import { Link } from "react-router-dom"
import { ShoppingBag } from "lucide-react"
import { Card, LinkButton, QtyStepper, VegMark } from "../components/ui"
import { rupees } from "../lib/format"
import { cartCount, cartSubtotal, lineUnitPrice, useCartStore } from "../lib/stores"

/** The cart as a side panel (restaurant page, checkout) on desktop. */
const EMPTY = { store: null, lines: [] }
const STORE_PATH = { food: (id) => `/order/food/r/${id}`, dailyneeds: () => "/order/daily-needs" }
const CHECKOUT_PATH = { food: "/order/food/checkout", dailyneeds: "/order/daily-needs/checkout" }

export default function CartPanel({ module = "food", checkout = true, title = "Your cart" }) {
  const cart = useCartStore((s) => s.carts[module]) || EMPTY
  const setQty = useCartStore((s) => s.setQty)
  const n = cartCount(cart)

  return (
    <Card className="p-5" data-testid="cart-panel">
      <h2 className="mb-1 text-lg font-semibold">{title}</h2>
      {n === 0 ? (
        <div className="flex flex-col items-center gap-2 py-8 text-center text-sm text-slate-500">
          <ShoppingBag className="h-8 w-8 text-slate-300" />
          Your cart is empty. Add {module === "food" ? "dishes" : "items"} to get started.
        </div>
      ) : (
        <>
          <p className="mb-4 text-sm text-slate-500">
            from <Link className="font-semibold text-[var(--ws-accent-ink)] hover:underline" to={(STORE_PATH[module] || STORE_PATH.food)(cart.store.id)}>{cart.store.name}</Link>
          </p>
          <ul className="space-y-4">
            {cart.lines.map((l) => (
              <li key={l.key} className="flex items-start gap-3" data-testid="cart-line">
                {module === "food" && <VegMark veg={l.isVeg} className="mt-1" />}
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium leading-snug">{l.name}</p>
                  {(l.variantName || l.packSize || l.addons?.length > 0) && (
                    <p className="text-xs text-slate-500">{[l.variantName || l.packSize, ...(l.addons || []).map((a) => a.name)].filter(Boolean).join(" · ")}</p>
                  )}
                  <p className="mt-1 text-sm font-semibold">{rupees(lineUnitPrice(l) * l.qty)}</p>
                </div>
                <QtyStepper size="sm" value={l.qty} min={0} max={l.maxQty || 99} onChange={(v) => setQty(module, l.key, v)} label={l.name} />
              </li>
            ))}
          </ul>
          <div className="mt-5 flex items-center justify-between border-t border-dashed border-slate-200 pt-4 text-sm dark:border-slate-700">
            <span className="text-slate-500">Item total</span>
            <span className="font-semibold">{rupees(cartSubtotal(cart))}</span>
          </div>
          {checkout && (
            <LinkButton to={CHECKOUT_PATH[module] || CHECKOUT_PATH.food} size="lg" className="mt-4 w-full" data-testid="cart-checkout">Checkout</LinkButton>
          )}
        </>
      )}
    </Card>
  )
}
