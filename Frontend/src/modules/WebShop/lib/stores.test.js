import { beforeEach, describe, expect, it } from "vitest"
import { cartCount, cartSubtotal, useCartStore } from "./stores"

const storeA = { id: "A", name: "Sri Nangli" }
const storeB = { id: "B", name: "Gobind Sweets" }
const line = (over = {}) => ({ itemId: "i1", name: "Kombucha", price: 168, qty: 1, minQty: 1, maxQty: 99, ...over })
const cart = () => useCartStore.getState().cart("food")

describe("cart", () => {
  beforeEach(() => useCartStore.setState({ carts: {} }))

  it("merges the same dish, size and add-ons into one line", () => {
    const { add } = useCartStore.getState()
    add("food", storeA, line())
    add("food", storeA, line({ qty: 2 }))
    expect(cart().lines).toHaveLength(1)
    expect(cartCount(cart())).toBe(3)
  })

  it("keeps different add-ons on separate lines and prices them in", () => {
    const { add } = useCartStore.getState()
    add("food", storeA, line())
    add("food", storeA, line({ addonIds: ["a1"], addons: [{ id: "a1", name: "Ice", price: 10 }] }))
    expect(cart().lines).toHaveLength(2)
    expect(cartSubtotal(cart())).toBe(168 + 178)
  })

  it("refuses a second restaurant until told to replace the cart", () => {
    const { add } = useCartStore.getState()
    add("food", storeA, line())
    expect(add("food", storeB, line({ itemId: "x" }))).toBe("other-store")
    expect(cart().store.id).toBe("A")
    expect(add("food", storeB, line({ itemId: "x" }), { replace: true })).toBe("ok")
    expect(cart().store.id).toBe("B")
    expect(cart().lines.map((l) => l.itemId)).toEqual(["x"])
  })

  it("caps quantity at the maximum and drops a line below its minimum", () => {
    const { add, setQty } = useCartStore.getState()
    add("food", storeA, line({ minQty: 2, maxQty: 4, qty: 2 }))
    const key = cart().lines[0].key
    setQty("food", key, 10)
    expect(cart().lines[0].qty).toBe(4)
    setQty("food", key, 1)
    expect(cart().lines).toEqual([])
    expect(cart().store).toBeNull()
  })

  it("keeps one cart per module", () => {
    const { add } = useCartStore.getState()
    add("food", storeA, line())
    add("dailyneeds", storeB, line({ itemId: "milk" }))
    expect(useCartStore.getState().cart("food").store.id).toBe("A")
    expect(useCartStore.getState().cart("dailyneeds").store.id).toBe("B")
  })
})
