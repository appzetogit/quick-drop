import { describe, expect, it } from "vitest"
import { addonsFor, buildLine, isAvailable, qtyLimits, startingPrice, toOrderItems, unavailableReason, variantsOf } from "./menu"

const barfi = {
  id: "i1",
  name: "Roasted Barfi",
  price: 150,
  foodType: "Veg",
  variantsEnabled: true,
  addonIds: ["a1"],
  variants: [
    { id: "v1", name: "250 Gm", price: 150 },
    { id: "v2", name: "500 Gm", price: 300, addonIds: ["a2"], addons: [{ id: "a2", price: 40 }], maxOrderQuantity: 3 },
  ],
}
const catalogue = [
  { id: "a1", name: "Extra syrup", price: 10 },
  { id: "a2", name: "Gift box", price: 25 },
]

describe("menu rules", () => {
  it("lists sizes only when the dish is sold by size", () => {
    expect(variantsOf(barfi)).toHaveLength(2)
    expect(variantsOf({ ...barfi, variantsEnabled: false })).toEqual([])
    expect(variantsOf({ variants: [{ id: "x", price: 0 }] })).toEqual([])
  })

  it("prices a sized dish from its cheapest size", () => {
    expect(startingPrice(barfi)).toBe(150)
    expect(startingPrice({ price: 99 })).toBe(99)
  })

  it("offers the size's own add-ons, at the size's price", () => {
    expect(addonsFor(barfi, null, catalogue).map((a) => a.name)).toEqual(["Extra syrup"])
    const forLarge = addonsFor(barfi, barfi.variants[1], catalogue)
    expect(forLarge).toEqual([{ id: "a2", name: "Gift box", price: 40 }])
  })

  it("takes a size's order limits over the dish's, defaulting to 1..99", () => {
    expect(qtyLimits(barfi, barfi.variants[1])).toEqual({ min: 1, max: 3 })
    expect(qtyLimits({ minOrderQuantity: 2 }, null)).toEqual({ min: 2, max: 99 })
    expect(qtyLimits({ minOrderQuantity: 5, maxOrderQuantity: 2 }, null)).toEqual({ min: 5, max: 5 })
  })

  it("is unavailable when off the menu, out of stock or outside its hours", () => {
    expect(isAvailable({})).toBe(true)
    expect(isAvailable({ isAvailable: false })).toBe(false)
    expect(isAvailable({ isAvailableNow: false })).toBe(false)
    expect(unavailableReason({ isAvailableNow: false, availabilityWindowLabel: "Available from 7 pm" })).toBe("Available from 7 pm")
    expect(unavailableReason({ isAvailable: false })).toBe("Out of stock")
  })

  it("builds a cart line clamped to the limits and an order item from it", () => {
    const line = buildLine({ item: barfi, variant: barfi.variants[1], addons: [catalogue[1]], qty: 9 })
    expect(line).toMatchObject({ itemId: "i1", price: 300, variantId: "v2", variantName: "500 Gm", addonIds: ["a2"], qty: 3, maxQty: 3, isVeg: true })
    expect(toOrderItems([line])).toEqual([
      { itemId: "i1", name: "Roasted Barfi", price: 300, variantId: "v2", variantName: "500 Gm", variantPrice: 300, quantity: 3, isVeg: true, image: "", addonIds: ["a2"] },
    ])
  })

  it("omits size fields for a dish without sizes", () => {
    const [item] = toOrderItems([buildLine({ item: { id: "k", name: "Kombucha", price: 168, foodType: "Veg" } })])
    expect(item).not.toHaveProperty("variantId")
    expect(item).toMatchObject({ price: 168, quantity: 1 })
  })
})
