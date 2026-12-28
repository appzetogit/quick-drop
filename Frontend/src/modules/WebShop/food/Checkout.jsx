import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import { Banknote, CreditCard, LockKeyhole, MapPin, Plus, ShoppingBag, Wallet } from "lucide-react"
import { initRazorpayPayment } from "@food/utils/razorpay"
import { api, errorText } from "../lib/api"
import { rupees } from "../lib/format"
import { addressLatLng, addressLine, toOrderAddress } from "../lib/geo"
import { useCartStore, useLocationStore } from "../lib/stores"
import { storedUser, useSession, useSignIn } from "../lib/session"
import { Button, Card, EmptyState, LinkButton, Modal, Spinner, cx } from "../components/ui"
import { useSavedAddresses } from "../components/LocationDialog"
import AddressForm from "../components/AddressForm"
import CartPanel from "./CartPanel"
import { toOrderItems } from "./menu"

const TIPS = [0, 20, 30, 50]
const EMPTY_CART = { store: null, lines: [] }

const BILL_ROWS = [
  ["subtotal", "Item total"],
  ["packagingFee", "Packaging"],
  ["deliveryFee", "Delivery fee"],
  ["platformFee", "Platform fee"],
  ["surgeAmount", "Peak-time charge"],
  ["tax", "Taxes"],
  ["tip", "Rider tip"],
]

/** Per-module checkout settings. Food is the default (and what its tests cover). */
export const FOOD_CHECKOUT = {
  module: "food",
  cartKey: "food",
  api: "/food",
  walletPath: "/food/user/wallet",
  feePath: "/food/admin/fee-settings/public",
  browsePath: "/order/food",
  browseLabel: "Browse restaurants",
  emptyText: "Add dishes from a restaurant to check out.",
  storeNoun: "restaurant",
  noteLabel: "Note for the restaurant",
  notePlaceholder: "e.g. less spicy",
  tips: true,
  cutlery: true,
  slots: false,
}

export const DAILY_CHECKOUT = {
  module: "dailyneeds",
  cartKey: "dailyneeds",
  api: "/qc",
  walletPath: "/qc/user/wallet",
  feePath: "/qc/admin/fee-settings/public",
  browsePath: "/order/daily-needs",
  browseLabel: "Shop daily needs",
  emptyText: "Add groceries and essentials to check out.",
  storeNoun: "store",
  noteLabel: "Note for the store",
  notePlaceholder: "e.g. ripe bananas please",
  tips: false,
  cutlery: false,
  slots: true,
  // The pricing endpoint reads the drop point from deliveryAddress.location.
  sendDeliveryAddress: true,
}

/**
 * Delivery windows for a scheduled quick-commerce order, as the app offers
 * them: hourly, starting two hours out, until 9 pm today. ASAP is the default.
 */
export function deliverySlots(now = new Date()) {
  const slots = []
  const start = new Date(now)
  start.setMinutes(0, 0, 0)
  start.setHours(start.getHours() + 2)
  for (const t = new Date(start); t.getHours() < 21 && t.getDate() === now.getDate(); t.setHours(t.getHours() + 1)) {
    const end = new Date(t)
    end.setHours(end.getHours() + 1)
    const fmt = (d) => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })
    slots.push({ at: t.toISOString(), label: `${fmt(t)} – ${fmt(end)}` })
  }
  return slots
}

/** Coupons the customer can pick for this store. The server has already dropped the ones they have used. */
export const couponsForStore = (offers, storeId) =>
  (offers || []).filter(
    (o) => o.couponCode && o.showInCart !== false && (o.restaurantScope !== "selected" || [o.restaurantId, ...(o.restaurantIds || [])].map(String).includes(String(storeId))),
  )

const couponTerms = (o) =>
  [
    o.discountType === "percentage" && Number(o.maxDiscount) > 0 && `Up to ${rupees(o.maxDiscount)}`,
    Number(o.minOrderValue) > 0 && `On orders of ${rupees(o.minOrderValue)} or more`,
    o.customerScope === "first-time" && "First order only",
  ].filter(Boolean).join(" · ")

const newKey = () => (crypto?.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`)

function PayOption({ value, current, onSelect, icon: Icon, title, note, disabled }) {
  const on = value === current
  return (
    <label className={cx("flex items-center gap-3 rounded-2xl border px-4 py-3 transition", disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:border-slate-300", on ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 dark:border-slate-700")}>
      <input type="radio" name="pay" className="h-4 w-4 accent-[var(--ws-accent)]" checked={on} disabled={disabled} onChange={() => onSelect(value)} />
      <Icon className="h-5 w-5 text-slate-500" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        {note && <span className="block text-xs text-slate-500">{note}</span>}
      </span>
    </label>
  )
}

export default function Checkout() {
  return <CheckoutPage config={FOOD_CHECKOUT} />
}

export function CheckoutPage({ config }) {
  const navigate = useNavigate()
  const { signedIn } = useSession()
  const signIn = useSignIn()
  const cart = useCartStore((s) => s.carts[config.cartKey]) || EMPTY_CART
  const clearCart = useCartStore((s) => s.clear)
  const loc = useLocationStore()
  const saved = useSavedAddresses(signedIn)
  const [addressId, setAddressId] = useState(loc.address?._id || "")
  const [addOpen, setAddOpen] = useState(false)
  const [coupon, setCoupon] = useState("")
  const [couponCode, setCouponCode] = useState("")
  const [offers, setOffers] = useState([])
  const [tip, setTip] = useState(0)
  const [note, setNote] = useState("")
  const [cutlery, setCutlery] = useState(false)
  const [pay, setPay] = useState("razorpay")
  const [slot, setSlot] = useState("")
  const slots = useMemo(() => (config.slots ? deliverySlots() : []), [config.slots])
  const [pricing, setPricing] = useState(null)
  const [pricingState, setPricingState] = useState({ loading: false, error: "" })
  const [placing, setPlacing] = useState(false)
  const [error, setError] = useState("")
  const [wallet, setWallet] = useState(null)
  const [codLimit, setCodLimit] = useState(null)
  const idemKey = useRef(newKey())

  const address = useMemo(() => saved.list.find((a) => a._id === addressId) || null, [saved.list, addressId])

  // Default to the address the customer is shopping at, else their default one.
  useEffect(() => {
    if (addressId || !saved.list.length) return
    const pick = saved.list.find((a) => a._id === loc.address?._id) || saved.list.find((a) => a.isDefault) || saved.list[0]
    if (pick) setAddressId(pick._id)
  }, [saved.list, addressId, loc.address])

  useEffect(() => {
    if (!signedIn) return
    api(config.walletPath).then((d) => setWallet(Number(d?.wallet?.balance ?? d?.balance ?? 0))).catch(() => setWallet(null))
    api(config.feePath, { auth: false }).then((d) => setCodLimit(Number((d?.feeSettings || d)?.codOrderLimit) || null)).catch(() => {})
  }, [signedIn, config.walletPath, config.feePath])

  const items = useMemo(() => toOrderItems(cart.lines), [cart.lines])

  // The server keeps to the store's zone and this customer. Without the list the code box still works.
  const storeId = cart.store?.id
  useEffect(() => {
    if (!signedIn || !storeId) return undefined
    let alive = true
    api(`${config.api}/restaurant/offers`, { query: { restaurantId: storeId } })
      .then((d) => alive && setOffers(couponsForStore(d?.allOffers, storeId)))
      .catch(() => alive && setOffers([]))
    return () => {
      alive = false
    }
  }, [signedIn, storeId, config.api])

  // Server-side bill: fees, taxes, coupon and whether we deliver there at all.
  useEffect(() => {
    if (!signedIn || !cart.store || !items.length || !address) {
      setPricing(null)
      return undefined
    }
    let alive = true
    const t = setTimeout(async () => {
      setPricingState({ loading: true, error: "" })
      try {
        const orderAddress = toOrderAddress(address)
        const d = await api(`${config.api}/orders/calculate`, {
          method: "POST",
          body: {
            items,
            restaurantId: cart.store.id,
            address: orderAddress,
            ...(config.sendDeliveryAddress ? { deliveryAddress: { location: orderAddress.location } } : {}),
            zoneId: (config.module === "food" ? loc.zoneId : undefined) || undefined,
            couponCode: couponCode || undefined,
            ...(config.tips && tip ? { tip } : {}),
            ...(slot ? { scheduledAt: slot } : {}),
          },
        })
        if (alive) {
          setPricing(d?.pricing || d)
          setPricingState({ loading: false, error: "" })
        }
      } catch (e) {
        if (alive) setPricingState({ loading: false, error: errorText(e) })
      }
    }, 250)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [signedIn, cart.store, items, address, loc.zoneId, couponCode, tip, slot, config])

  const total = Number(pricing?.total || 0)
  const deliverable = pricing?.serviceability?.deliverable !== false
  const codBlocked = codLimit != null && total >= codLimit
  const walletShort = wallet != null && wallet < total

  useEffect(() => {
    if (pay === "cash" && codBlocked) setPay("razorpay")
    if (pay === "wallet" && walletShort) setPay("razorpay")
  }, [pay, codBlocked, walletShort])

  const couponMessage = couponCode
    ? pricing?.appliedCoupon
      ? { ok: true, text: `“${couponCode}” applied${Number(pricing.discount) > 0 ? ` — you save ${rupees(pricing.discount)}` : ""}` }
      : pricing
        ? { ok: false, text: pricing.couponRejectedReason || "This coupon can't be used on this order." }
        : null
    : null

  const appliedCode = pricing?.appliedCoupon?.code || ""
  const pickCoupon = (code) => {
    setCoupon(code)
    setCouponCode(code)
  }

  const done = (order) => {
    clearCart(config.cartKey)
    idemKey.current = newKey()
    navigate(`/order/orders/${order?._id || order?.id || order?.orderId}?placed=1${config.module === "food" ? "" : `&m=${config.module}`}`, { replace: true })
  }

  const placeOrder = async () => {
    setError("")
    if (!address) return setError("Choose a delivery address.")
    const point = addressLatLng(address)
    if (!point) return setError("This address has no map pin. Add it again with the pin on the map.")
    if (!pricing) return setError("We're still working out your bill. One moment.")
    if (!deliverable) return setError(pricing?.serviceability?.reason || `This ${config.storeNoun} doesn't deliver to that address.`)
    setPlacing(true)
    try {
      const user = storedUser() || {}
      const phone = address.phone || user.phone || ""
      const d = await api(`${config.api}/orders`, {
        method: "POST",
        idempotencyKey: idemKey.current,
        body: {
          items,
          address: { ...toOrderAddress(address), name: user.name || "", fullName: user.name || "", phone },
          customerName: user.name || "",
          customerPhone: phone,
          restaurantId: cart.store.id,
          restaurantName: cart.store.name,
          pricing: {
            subtotal: Number(pricing.subtotal) || 0,
            tax: Number(pricing.tax) || 0,
            packagingFee: Number(pricing.packagingFee) || 0,
            deliveryFee: Number(pricing.deliveryFee) || 0,
            platformFee: Number(pricing.platformFee) || 0,
            surgeAmount: Number(pricing.surgeAmount) || 0,
            discount: Number(pricing.discount) || 0,
            total,
            currency: "INR",
            couponCode: couponCode || null,
          },
          couponCode: couponCode || undefined,
          ...(config.tips && tip ? { tip } : {}),
          note: note.trim() || undefined,
          ...(config.cutlery ? { sendCutlery: cutlery } : {}),
          paymentMethod: pay,
          ...(config.module === "food" && loc.zoneId ? { zoneId: loc.zoneId } : {}),
          ...(slot ? { scheduledAt: slot } : {}),
        },
      })
      const order = d?.order || d
      if (pay !== "razorpay") {
        done(order)
        return
      }
      const rzp = d?.razorpay
      if (!rzp?.orderId || !rzp?.key) throw new Error("Online payment isn't available right now. Choose another payment method.")
      await initRazorpayPayment({
        key: rzp.key,
        amount: rzp.amount,
        currency: rzp.currency || "INR",
        order_id: rzp.orderId,
        name: "QuickDrops India",
        description: `${cart.store.name} order`,
        prefill: { name: user.name || "", email: user.email || "", contact: String(phone).replace(/\D/g, "").slice(-10) },
        notes: { orderId: order?._id || "" },
        handler: async (resp) => {
          try {
            await api(`${config.api}/orders/verify-payment`, {
              method: "POST",
              idempotencyKey: `verify-${resp.razorpay_payment_id}`,
              body: {
                orderId: order?._id || order?.id,
                razorpayOrderId: resp.razorpay_order_id,
                razorpayPaymentId: resp.razorpay_payment_id,
                razorpaySignature: resp.razorpay_signature,
              },
            })
            done(order)
          } catch (e) {
            setError(`Payment received but not confirmed yet: ${errorText(e)}. Check My orders in a minute.`)
            setPlacing(false)
          }
        },
        onError: (e) => {
          setError(e?.description || "Payment failed. You weren't charged; try again.")
          setPlacing(false)
        },
        onClose: () => setPlacing(false),
      })
    } catch (e) {
      setError(errorText(e))
      setPlacing(false)
    }
  }

  if (!cart.lines.length) {
    return <EmptyState icon={ShoppingBag} title="Your cart is empty" text={config.emptyText} action={<LinkButton to={config.browsePath}>{config.browseLabel}</LinkButton>} />
  }
  if (!signedIn) {
    return (
      <div className="mx-auto max-w-lg">
        <EmptyState icon={LockKeyhole} title="Sign in to place your order" text="Your cart is saved. Sign in with your phone number to continue." action={<Button onClick={signIn}>Sign in</Button>} />
      </div>
    )
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6">
        <h1 className="text-2xl font-bold tracking-tight">Checkout</h1>

        {/* Address */}
        <Card className="p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-lg font-semibold"><MapPin className="h-5 w-5 text-[var(--ws-accent)]" /> Delivery address</h2>
            <Button variant="ghost" size="sm" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> Add new</Button>
          </div>
          {saved.loading ? (
            <div className="flex justify-center py-6"><Spinner /></div>
          ) : saved.list.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">
              No saved addresses. <button type="button" className="font-semibold text-[var(--ws-accent-ink)] underline" onClick={() => setAddOpen(true)}>Add one</button> to continue.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Delivery address">
              {saved.list.map((a) => (
                <button
                  key={a._id}
                  type="button"
                  role="radio"
                  aria-checked={a._id === addressId}
                  onClick={() => setAddressId(a._id)}
                  className={cx("rounded-2xl border p-4 text-left transition", a._id === addressId ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 hover:border-slate-300 dark:border-slate-700")}
                  data-testid="checkout-address"
                >
                  <span className="block font-semibold">{a.label || "Address"}</span>
                  <span className="mt-0.5 block text-sm text-slate-500 dark:text-slate-400">{addressLine(a)}</span>
                </button>
              ))}
            </div>
          )}
        </Card>

        {/* Extras */}
        <Card className="space-y-5 p-5 sm:p-6">
          <div>
            <h2 className="mb-2 text-sm font-semibold">Coupon</h2>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                setCouponCode(coupon.trim().toUpperCase())
              }}
            >
              <input value={coupon} onChange={(e) => setCoupon(e.target.value)} placeholder="Enter a coupon code" className="h-11 min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-sm uppercase outline-none focus:border-[var(--ws-accent)] dark:border-slate-600 dark:bg-slate-900" />
              {couponCode ? (
                <Button type="button" variant="outline" onClick={() => { setCoupon(""); setCouponCode("") }}>Remove</Button>
              ) : (
                <Button type="submit" variant="secondary" disabled={!coupon.trim()}>Apply</Button>
              )}
            </form>
            {couponMessage && <p className={cx("mt-2 text-sm", couponMessage.ok ? "text-emerald-700" : "text-red-600")} role="status">{couponMessage.text}</p>}
            {offers.length > 0 && (
              <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto" aria-label="Available coupons">
                {offers.map((o) => {
                  const short = pricing ? Number(o.minOrderValue || 0) - Number(pricing.subtotal || 0) : 0
                  const applied = appliedCode === o.couponCode
                  return (
                    <li key={o.id} className={cx("flex items-center gap-3 rounded-2xl border border-dashed px-4 py-3", applied ? "border-emerald-500 bg-emerald-50 dark:bg-emerald-950" : "border-slate-300 dark:border-slate-600")}>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold">{o.title}</p>
                        <p className="break-words text-xs font-semibold text-[var(--ws-accent-ink)]">{o.couponCode}</p>
                        {couponTerms(o) && <p className="text-xs text-slate-500">{couponTerms(o)}</p>}
                        {short > 0 && <p className="text-xs font-semibold text-amber-700">Add {rupees(Math.ceil(short))} more to use this</p>}
                      </div>
                      {applied ? (
                        <span className="text-sm font-semibold text-emerald-700">Applied</span>
                      ) : (
                        <Button type="button" variant="outline" size="sm" disabled={short > 0} aria-label={`Apply ${o.couponCode}`} onClick={() => pickCoupon(o.couponCode)}>Apply</Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          {config.slots && (
            <div>
              <h2 className="mb-2 text-sm font-semibold">Delivery time</h2>
              <select value={slot} onChange={(e) => setSlot(e.target.value)} aria-label="Delivery time" className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm outline-none focus:border-[var(--ws-accent)] sm:w-80 dark:border-slate-600 dark:bg-slate-900">
                <option value="">As soon as possible</option>
                {slots.map((s) => <option key={s.at} value={s.at}>Today, {s.label}</option>)}
              </select>
            </div>
          )}

          {config.tips && <div>
            <h2 className="mb-2 text-sm font-semibold">Tip your rider</h2>
            <div className="flex flex-wrap gap-2">
              {TIPS.map((t) => (
                <button key={t} type="button" aria-pressed={tip === t} onClick={() => setTip(t)} className={cx("rounded-full border px-4 py-1.5 text-sm font-semibold", tip === t ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]" : "border-slate-300 text-slate-600 dark:border-slate-600 dark:text-slate-300")}>
                  {t ? rupees(t) : "No tip"}
                </button>
              ))}
            </div>
          </div>}

          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="text-sm font-semibold">{config.noteLabel}
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder={config.notePlaceholder} className="mt-2 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm font-normal outline-none focus:border-[var(--ws-accent)] dark:border-slate-600 dark:bg-slate-900" />
            </label>
            {config.cutlery && (
              <label className="flex h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
                <input type="checkbox" className="h-4 w-4 accent-[var(--ws-accent)]" checked={cutlery} onChange={(e) => setCutlery(e.target.checked)} />
                Send cutlery
              </label>
            )}
          </div>
        </Card>

        {/* Payment */}
        <Card className="space-y-3 p-5 sm:p-6">
          <h2 className="text-lg font-semibold">Payment</h2>
          <PayOption value="razorpay" current={pay} onSelect={setPay} icon={CreditCard} title="Pay online" note="UPI, cards, net banking (Razorpay)" />
          <PayOption value="wallet" current={pay} onSelect={setPay} icon={Wallet} title="QuickDrops India wallet" note={wallet == null ? "Balance unavailable" : walletShort ? `Balance ${rupees(wallet)} — not enough for this order` : `Balance ${rupees(wallet)}`} disabled={wallet == null || walletShort} />
          <PayOption value="cash" current={pay} onSelect={setPay} icon={Banknote} title="Cash on delivery" note={codBlocked ? `Not available for orders of ${rupees(codLimit)} or more` : "Pay the rider in cash or UPI"} disabled={codBlocked} />
        </Card>
      </div>

      {/* Summary */}
      <aside className="space-y-4 lg:sticky lg:top-36 lg:self-start">
        <CartPanel module={config.cartKey} checkout={false} title="Order summary" />
        <Card className="p-5" data-testid="bill">
          <h2 className="mb-3 text-lg font-semibold">Bill details</h2>
          {pricingState.loading && !pricing ? (
            <div className="flex justify-center py-4"><Spinner /></div>
          ) : pricingState.error ? (
            <p className="text-sm text-red-600" role="alert">{pricingState.error}</p>
          ) : !address ? (
            <p className="text-sm text-slate-500">Choose an address to see delivery charges.</p>
          ) : pricing ? (
            <dl className="space-y-2 text-sm">
              {BILL_ROWS.map(([k, label]) => {
                const v = Number(k === "tip" ? (config.tips ? tip : 0) : pricing[k])
                if (!v && k !== "subtotal" && k !== "deliveryFee") return null
                return (
                  <div key={k} className="flex justify-between">
                    <dt className="text-slate-500">{label}</dt>
                    <dd>{k === "deliveryFee" && !v ? <span className="font-semibold text-emerald-700">Free</span> : rupees(v)}</dd>
                  </div>
                )
              })}
              {Number(pricing.discount) > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <dt>Discount</dt>
                  <dd>−{rupees(pricing.discount)}</dd>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-200 pt-3 text-base font-bold dark:border-slate-700">
                <dt>To pay</dt>
                <dd data-testid="bill-total">{rupees(total)}</dd>
              </div>
            </dl>
          ) : null}
          {pricing && !deliverable && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200" role="alert">
              {pricing.serviceability?.reason || `This ${config.storeNoun} doesn't deliver to that address.`}
            </p>
          )}
          {error && <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200" role="alert">{error}</p>}
          <Button size="lg" className="mt-4 w-full" onClick={placeOrder} loading={placing} disabled={!pricing || !deliverable || pricingState.loading} data-testid="place-order">
            {pay === "razorpay" ? `Pay ${rupees(total)}` : `Place order · ${rupees(total)}`}
          </Button>
        </Card>
      </aside>

      <Modal open={addOpen} onOpenChange={setAddOpen} title="Add a delivery address">
        <AddressForm
          onCancel={() => setAddOpen(false)}
          onSaved={async (a) => {
            await saved.reload()
            if (a?._id) setAddressId(a._id)
            setAddOpen(false)
          }}
        />
      </Modal>
    </div>
  )
}
