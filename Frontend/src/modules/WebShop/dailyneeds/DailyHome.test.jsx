import { beforeEach, describe, expect, it } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom"
import DailyHome from "./DailyHome"
import { useCartStore, useLocationStore } from "../lib/stores"
import { fakeServer } from "../test/server"

const seller = (over = {}) => ({ _id: "S1", name: "Indore Mart", isAcceptingOrders: true, estimatedDeliveryTimeMinutes: 30, ...over })
const p = (id, over = {}) => ({ _id: id, name: `Item ${id}`, price: 50, mrp: 60, stockQty: 10, inStock: true, restaurantId: "S1", seller: seller(), ...over })

const renderHome = (url = "/order/daily-needs") =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<Outlet context={{ openLocation: () => {}, services: { quick: { zone: { id: "QZ" } } } }} />}>
          <Route path="/order/daily-needs" element={<DailyHome />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )

const routes = (products, over = {}) => ({
  "GET /qc/hero-banners/public": { banners: [] },
  "GET /qc/search/categories/admin": { categories: [{ _id: "C1", name: "Dairy & Eggs" }] },
  "GET /qc/search/products": { products, total: products.length },
  ...over,
})

describe("daily needs home", () => {
  beforeEach(() => {
    useCartStore.setState({ carts: {} })
    useLocationStore.setState({ lat: 22.72, lng: 75.88, label: "Indore" })
  })

  it("lists products near the customer and names the store", async () => {
    const server = fakeServer(routes([p("1"), p("2")]))
    renderHome()
    expect(await screen.findAllByTestId("product-card")).toHaveLength(2)
    expect(screen.getByText("Indore Mart")).toBeInTheDocument()
    expect(server.find("GET", "/qc/search/products")[0].query).toMatchObject({ lat: "22.72", lng: "75.88" })
    expect(server.find("GET", "/qc/search/categories/admin")[0].query.zoneId).toBe("QZ")
  })

  it("adds to the cart and turns ADD into a stepper capped by stock", async () => {
    fakeServer(routes([p("1", { stockQty: 2 })]))
    renderHome()
    await userEvent.click(await screen.findByRole("button", { name: "Add Item 1" }))
    const card = screen.getByTestId("product-card")
    const more = within(card).getByRole("button", { name: "Add one more Item 1" })
    await userEvent.click(more)
    expect(useCartStore.getState().cart("dailyneeds").lines[0]).toMatchObject({ itemId: "1", qty: 2 })
    expect(more).toBeDisabled()
  })

  it("asks for a size when a product comes in several", async () => {
    fakeServer(routes([p("s", { variants: [{ id: "a", name: "500 g", price: 40, stockQty: 5 }, { id: "b", name: "1 kg", price: 75, stockQty: 5 }] })]))
    renderHome()
    await userEvent.click(await screen.findByRole("button", { name: "Add Item s" }))
    const dialog = await screen.findByRole("dialog")
    await userEvent.click(within(dialog).getByRole("radio", { name: /1 kg/ }))
    await userEvent.click(within(dialog).getByTestId("size-dialog-add"))
    expect(useCartStore.getState().cart("dailyneeds").lines[0]).toMatchObject({ variantId: "b", price: 75 })
  })

  it("won't sell out-of-stock items or from a closed store", async () => {
    fakeServer(routes([p("o", { stockQty: 0 }), p("c", { seller: seller({ isAcceptingOrders: false }) })]))
    renderHome()
    expect(await screen.findByText("Out of stock")).toBeInTheDocument()
    expect(screen.getAllByText("Store closed").length).toBeGreaterThan(0)
    expect(screen.queryByRole("button", { name: /^Add Item/ })).not.toBeInTheDocument()
  })

  it("filters by category and search on the server", async () => {
    const server = fakeServer(routes([p("1")]))
    renderHome("/order/daily-needs?c=C1&q=milk")
    await screen.findAllByTestId("product-card")
    expect(server.find("GET", "/qc/search/products").at(-1).query).toMatchObject({ categoryId: "C1", q: "milk" })
  })

  it("says no store delivers here when there is nothing at all", async () => {
    fakeServer(routes([]))
    renderHome()
    expect(await screen.findByText("No store delivers daily needs here yet")).toBeInTheDocument()
  })
})
