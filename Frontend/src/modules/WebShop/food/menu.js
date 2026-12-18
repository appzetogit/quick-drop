/*
 * Food menu rules, kept free of React so they can be tested directly. They mirror
 * what the app enforces; the server re-prices and re-checks everything anyway.
 */

export const isVeg = (item) => String(item?.foodType || "").toLowerCase() === "veg"

/** Can be added right now: on the menu, in stock and inside its serving window. */
export const isAvailable = (item) =>
  item?.isActive !== false && item?.isAvailable !== false && item?.isAvailableNow !== false

export const unavailableReason = (item) => {
  if (item?.isAvailableNow === false && item?.availabilityWindowLabel) return item.availabilityWindowLabel
  if (item?.isAvailable === false) return "Out of stock"
  return "Not available right now"
}

/** Sizes, only when the dish is sold by size (the toggle can be off with rows kept). */
export const variantsOf = (item) =>
  item?.variantsEnabled === false ? [] : (item?.variants || item?.variations || []).filter((v) => Number(v?.price) > 0)

export const startingPrice = (item) => {
  const vs = variantsOf(item)
  return vs.length ? Math.min(...vs.map((v) => Number(v.price))) : Number(item?.price || 0)
}

/** The add-ons this dish (or the chosen size) offers, from the restaurant's catalogue. */
export const addonsFor = (item, variant, catalogue = []) => {
  const ids = (variant?.addonIds?.length ? variant.addonIds : item?.addonIds) || []
  const byId = new Map(catalogue.map((a) => [String(a.id || a._id), a]))
  // A size may price an add-on differently (more cheese on a large).
  const sizePrice = new Map(
    (variant?.addons || [])
      .filter((a) => a && typeof a === "object" && Number.isFinite(Number(a.price)))
      .map((a) => [String(a.id || a._id || a.addonId), Number(a.price)]),
  )
  return ids
    .map((id) => byId.get(String(id)))
    .filter(Boolean)
    .map((a) => (sizePrice.has(String(a.id || a._id)) ? { ...a, price: sizePrice.get(String(a.id || a._id)) } : a))
}

/** Order quantity limits: a size's own limits win over the dish's. Blank/0 means none. */
export const qtyLimits = (item, variant) => {
  const pick = (v) => (Number(v) > 0 ? Number(v) : null)
  const min = pick(variant?.minOrderQuantity) ?? pick(item?.minOrderQuantity) ?? 1
  const max = pick(variant?.maxOrderQuantity) ?? pick(item?.maxOrderQuantity) ?? 99
  return { min, max: Math.max(min, max) }
}

/** A cart line for the shared cart store. */
export const buildLine = ({ item, variant = null, addons = [], qty = 1 }) => {
  const { min, max } = qtyLimits(item, variant)
  return {
    itemId: String(item.id || item._id),
    name: item.name,
    image: item.image || "",
    isVeg: isVeg(item),
    price: Number(variant ? variant.price : item.price) || 0,
    variantId: variant ? String(variant.id || variant._id) : undefined,
    variantName: variant?.name,
    addonIds: addons.map((a) => String(a.id || a._id)),
    addons: addons.map((a) => ({ id: String(a.id || a._id), name: a.name, price: Number(a.price) || 0 })),
    qty: Math.min(max, Math.max(min, qty)),
    minQty: min,
    maxQty: max,
  }
}

/** Cart lines as the order API's `items`. The server prices add-ons from their ids. */
export const toOrderItems = (lines) =>
  (lines || []).map((l) => ({
    itemId: l.itemId,
    name: l.name,
    price: Number(l.price) || 0,
    ...(l.variantId ? { variantId: l.variantId, variantName: l.variantName, variantPrice: Number(l.price) || 0 } : {}),
    quantity: l.qty,
    isVeg: l.isVeg !== false,
    image: l.image || "",
    addonIds: l.addonIds || [],
  }))
