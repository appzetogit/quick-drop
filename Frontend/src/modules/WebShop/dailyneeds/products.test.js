import { describe, expect, it } from "vitest"
import { inStock, mrpOf, percentOff, priceOf, productLine, qtyRange, sizesOf, storeOf, storeOpen } from "./products"

const butter = { _id: "p1", name: "Amul Butter", price: 56, mrp: 62, packSize: "100 g", stockQty: 8, maxQtyPerOrder: 5, inStock: true, seller: { _id: "S1", name: "Mart", isAcceptingOrders: true } }
const soap = {
  _id: "p2", name: "Baby Soap", price: 259, mrp: 270,
  variants: [
    { id: "v1", name: "100 G", price: 79, otherPrice: 90, stockQty: 0 },
    { id: "v2", name: "400 G", price: 259, otherPrice: 270, stockQty: 3, maxOrderQuantity: 2 },
  ],
}

describe("daily-needs product rules", () => {
  it("prices from the size when there is one, with the MRP crossed out and % off", () => {
    expect(priceOf(butter)).toBe(56)
    expect(mrpOf(butter)).toBe(62)
    expect(percentOff(butter)).toBe(10)
    expect(priceOf(soap, soap.variants[0])).toBe(79)
    expect(mrpOf(soap, soap.variants[0])).toBe(90)
    expect(mrpOf({ price: 50, mrp: 50 })).toBeNull()
  })

  it("is out of stock at zero counted stock or when switched off; uncounted stock is in stock", () => {
    expect(inStock(butter)).toBe(true)
    expect(inStock(soap, soap.variants[0])).toBe(false)
    expect(inStock({ stockQty: null })).toBe(true)
    expect(inStock({ ...butter, isAvailable: false })).toBe(false)
    expect(inStock({ ...butter, inStock: false })).toBe(false)
  })

  it("caps quantity at the tightest of size limit, per-order limit and stock", () => {
    expect(qtyRange(butter)).toEqual({ min: 1, max: 5 })
    expect(qtyRange({ ...butter, stockQty: 3 })).toEqual({ min: 1, max: 3 })
    expect(qtyRange(soap, soap.variants[1])).toEqual({ min: 1, max: 2 })
    expect(qtyRange({})).toEqual({ min: 1, max: 20 })
  })

  it("knows the selling store and whether it is open", () => {
    expect(storeOf(butter)).toEqual({ id: "S1", name: "Mart" })
    expect(storeOpen({ seller: { isAcceptingOrders: false } })).toBe(false)
    expect(sizesOf(soap)).toHaveLength(2)
  })

  it("builds a cart line with the size and pack, clamped to the limits", () => {
    expect(productLine(butter, null, 9)).toMatchObject({ itemId: "p1", price: 56, packSize: "100 g", qty: 5, maxQty: 5, variantId: undefined })
    expect(productLine(soap, soap.variants[1])).toMatchObject({ itemId: "p2", price: 259, variantId: "v2", variantName: "400 G", qty: 1 })
  })
})
