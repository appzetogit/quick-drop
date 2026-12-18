/*
 * Daily-needs (quick commerce) product rules, free of React so they can be
 * tested. They follow the app's qc module; the server re-checks stock and
 * prices when the order is priced and placed.
 */

/** Sizes the product is sold in (the app adds a single-size product directly). */
export const sizesOf = (p) => (p?.variants || []).filter((v) => Number(v?.price) > 0)

export const priceOf = (p, size) => Number(size ? size.price : p?.price) || 0

/** The crossed-out price: the size's or product's MRP, when above the price. */
export const mrpOf = (p, size) => {
  const mrp = Number(size ? size.otherPrice ?? size.mrp : p?.mrp ?? p?.otherPrice)
  return Number.isFinite(mrp) && mrp > priceOf(p, size) ? mrp : null
}

export const percentOff = (p, size) => {
  const mrp = mrpOf(p, size)
  return mrp ? Math.round(((mrp - priceOf(p, size)) / mrp) * 100) : 0
}

const positive = (v) => (Number(v) > 0 ? Number(v) : null)

/** In stock: not switched off, and a counted stock (if any) above zero. */
export const inStock = (p, size) => {
  const target = size || p
  if (p?.isAvailable === false || target?.inStock === false) return false
  const qty = target?.stockQty
  return qty == null || Number(qty) > 0
}

/** Store open for orders (the seller block search results carry). */
export const storeOpen = (p) => p?.seller?.isAcceptingOrders !== false

/**
 * Per-order quantity range: the size's limits, the product's maxQtyPerOrder,
 * and what is actually in stock, whichever is tightest.
 */
export const qtyRange = (p, size) => {
  const min = positive(size?.minOrderQuantity) ?? 1
  const caps = [positive(size?.maxOrderQuantity), positive(p?.maxQtyPerOrder), positive((size || p)?.stockQty)].filter(Boolean)
  const max = caps.length ? Math.min(...caps) : 20
  return { min, max: Math.max(min, max) }
}

export const storeOf = (p) => ({
  id: String(p?.seller?._id || p?.restaurantId || ""),
  name: p?.seller?.name || "Store",
})

/** A cart line for the shared cart store. */
export const productLine = (p, size = null, qty = 1) => {
  const { min, max } = qtyRange(p, size)
  return {
    itemId: String(p._id || p.id),
    name: p.name,
    image: p.image || p.images?.[0] || "",
    isVeg: p.foodType ? String(p.foodType).toLowerCase() === "veg" : true,
    price: priceOf(p, size),
    variantId: size ? String(size.id || size._id) : undefined,
    variantName: size?.name,
    packSize: p.packSize || "",
    addonIds: [],
    addons: [],
    qty: Math.min(max, Math.max(min, qty)),
    minQty: min,
    maxQty: max,
  }
}
