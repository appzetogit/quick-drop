import { create } from "zustand"
import { persist, createJSONStorage } from "zustand/middleware"

/**
 * Where the customer is shopping from. Every list (restaurants, stores, rides)
 * is scoped by it, exactly like the app's location chip.
 *
 * `address` is a saved address when the customer picked one (orders need its
 * street/city/state); a bare browser location only has coordinates.
 */
export const useLocationStore = create(
  persist(
    (set) => ({
      lat: null,
      lng: null,
      label: "",
      address: null,
      zoneId: null,
      zoneName: "",
      set: (patch) => set(patch),
      clear: () => set({ lat: null, lng: null, label: "", address: null, zoneId: null, zoneName: "" }),
    }),
    { name: "ws_location_v1", storage: createJSONStorage(() => localStorage) },
  ),
)

const lineKey = ({ itemId, variantId, addonIds }) =>
  [itemId, variantId || "", [...(addonIds || [])].sort().join("+")].join("|")

/** Unit price of a line: the dish or size price plus its add-ons. */
export const lineUnitPrice = (line) =>
  Number(line.price || 0) + (line.addons || []).reduce((s, a) => s + Number(a.price || 0), 0)

/**
 * One cart per module, one store per cart (the app's rule: adding from another
 * store asks to start over). Lines are keyed by dish + size + add-ons, so the same
 * dish with different add-ons is two lines.
 */
export const useCartStore = create(
  persist(
    (set, get) => ({
      carts: {},

      cart: (module) => get().carts[module] || { store: null, lines: [] },

      /** @returns {"ok"|"other-store"} */
      add: (module, store, line, { replace = false } = {}) => {
        const current = get().carts[module]
        if (current?.store && current.store.id !== store.id && current.lines.length && !replace) return "other-store"
        const lines = current?.store?.id === store.id ? [...current.lines] : []
        const key = lineKey(line)
        const existing = lines.find((l) => l.key === key)
        if (existing) {
          const max = existing.maxQty || Infinity
          existing.qty = Math.min(max, existing.qty + (line.qty || 1))
        } else {
          lines.push({ ...line, key, qty: Math.max(line.minQty || 1, line.qty || 1) })
        }
        set({ carts: { ...get().carts, [module]: { store, lines: lines.map((l) => ({ ...l })) } } })
        return "ok"
      },

      setQty: (module, key, qty) => {
        const current = get().carts[module]
        if (!current) return
        const lines = current.lines
          .map((l) => {
            if (l.key !== key) return l
            if (qty < (l.minQty || 1)) return null
            return { ...l, qty: Math.min(l.maxQty || Infinity, qty) }
          })
          .filter(Boolean)
        set({ carts: { ...get().carts, [module]: { store: lines.length ? current.store : null, lines } } })
      },

      clear: (module) => set({ carts: { ...get().carts, [module]: { store: null, lines: [] } } }),
    }),
    { name: "ws_cart_v1", storage: createJSONStorage(() => localStorage) },
  ),
)

export const cartCount = (cart) => (cart?.lines || []).reduce((n, l) => n + l.qty, 0)
export const cartSubtotal = (cart) => (cart?.lines || []).reduce((s, l) => s + lineUnitPrice(l) * l.qty, 0)
