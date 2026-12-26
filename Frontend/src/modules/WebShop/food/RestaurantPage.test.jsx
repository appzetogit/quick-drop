import { beforeEach, describe, expect, it } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import RestaurantPage from "./RestaurantPage"
import { useCartStore } from "../lib/stores"
import { fakeServer } from "../test/server"

const restaurant = (over = {}) => ({ _id: "R1", restaurantName: "Sri Nangli", isAcceptingOrders: true, isOpenNow: true, rating: 4.8, totalRatings: 20, ...over })
const menu = {
  menu: {
    sections: [
      {
        id: "s1", name: "Beverages", items: [
          { id: "k", name: "Kombucha", price: 168, foodType: "Veg" },
          { id: "c", name: "Chicken Soup", price: 120, foodType: "Non-Veg" },
          { id: "o", name: "Lassi", price: 60, foodType: "Veg", isAvailable: false },
        ],
      },
      {
        id: "s2", name: "Sweets", items: [
          { id: "b", name: "Roasted Barfi", price: 150, foodType: "Veg", variants: [{ id: "v1", name: "250 Gm", price: 150 }, { id: "v2", name: "500 Gm", price: 300 }] },
        ],
      },
    ],
  },
}

const renderPage = (search = "") =>
  render(
    <MemoryRouter initialEntries={[`/order/food/r/R1${search}`]}>
      <Routes>
        <Route path="/order/food/r/:id" element={<RestaurantPage />} />
      </Routes>
    </MemoryRouter>,
  )

const routes = (over = {}) => ({
  "GET /food/restaurant/restaurants/R1": { restaurant: restaurant() },
  "GET /food/restaurant/restaurants/R1/menu": menu,
  "GET /food/restaurant/restaurants/R1/addons": { addons: [] },
  ...over,
})

describe("restaurant page", () => {
  beforeEach(() => useCartStore.setState({ carts: {} }))

  it("opens the dish it was reached from", async () => {
    fakeServer(routes())
    renderPage("?dish=k")
    await userEvent.click(await screen.findByTestId("item-dialog-add"))
    expect(useCartStore.getState().cart("food").lines[0]).toMatchObject({ itemId: "k", price: 168 })
    expect(screen.queryByTestId("item-dialog-add")).not.toBeInTheDocument()
  })

  it("only points at a dish that can't be ordered now", async () => {
    fakeServer(routes())
    renderPage("?dish=o")
    expect(await screen.findByDisplayValue("Lassi")).toBeInTheDocument()
    expect(screen.queryByTestId("item-dialog-add")).not.toBeInTheDocument()
  })

  it("adds a plain dish straight to the cart", async () => {
    fakeServer(routes())
    renderPage()
    await userEvent.click(await screen.findByRole("button", { name: "Add Kombucha" }))
    const cart = useCartStore.getState().cart("food")
    expect(cart.store).toEqual({ id: "R1", name: "Sri Nangli" })
    expect(cart.lines[0]).toMatchObject({ itemId: "k", qty: 1, price: 168 })
    expect(screen.getByRole("button", { name: "Add Kombucha" })).toHaveTextContent("Add · 1")
  })

  it("asks for a size before adding a sized dish", async () => {
    fakeServer(routes())
    renderPage()
    await userEvent.click(await screen.findByRole("button", { name: "Add Roasted Barfi" }))
    const dialog = await screen.findByRole("dialog")
    await userEvent.click(within(dialog).getByRole("radio", { name: /500 Gm/ }))
    await userEvent.click(within(dialog).getByTestId("item-dialog-add"))
    expect(useCartStore.getState().cart("food").lines[0]).toMatchObject({ itemId: "b", variantId: "v2", price: 300 })
  })

  it("won't add an out-of-stock dish, and says why", async () => {
    fakeServer(routes())
    renderPage()
    expect(await screen.findByRole("button", { name: "Add Lassi" })).toBeDisabled()
    expect(screen.getByText("Out of stock")).toBeInTheDocument()
  })

  it("lets a closed restaurant's menu be browsed but not ordered", async () => {
    fakeServer(routes({ "GET /food/restaurant/restaurants/R1": { restaurant: restaurant({ isOpenNow: false, opensAt: "09:00" }) } }))
    renderPage()
    expect(await screen.findByText(/isn't taking orders right now — it opens at 09:00/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Add Kombucha" })).toBeDisabled()
  })

  it("filters to veg dishes and by search", async () => {
    fakeServer(routes())
    renderPage()
    await screen.findByText("Chicken Soup")
    await userEvent.click(screen.getByRole("checkbox", { name: "Veg only" }))
    expect(screen.queryByText("Chicken Soup")).not.toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText("Search this menu"), "barfi")
    expect(screen.queryByText("Kombucha")).not.toBeInTheDocument()
    expect(screen.getByText("Roasted Barfi")).toBeInTheDocument()
  })

  it("asks before replacing another restaurant's cart", async () => {
    useCartStore.getState().add("food", { id: "R9", name: "Gobind Sweets" }, { itemId: "x", name: "Panjiri", price: 336, qty: 1 })
    fakeServer(routes())
    renderPage()
    await userEvent.click(await screen.findByRole("button", { name: "Add Kombucha" }))
    expect(await screen.findByText("Start a new cart?")).toBeInTheDocument()
    expect(useCartStore.getState().cart("food").store.id).toBe("R9")
    await userEvent.click(screen.getByRole("button", { name: "Start new cart" }))
    expect(useCartStore.getState().cart("food").store.id).toBe("R1")
  })

  it("offers a retry when the menu fails to load", async () => {
    fakeServer(routes({ "GET /food/restaurant/restaurants/R1/menu": { status: 500, body: { success: false, message: "Server busy" } } }))
    renderPage()
    expect(await screen.findByText("Server busy")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument()
  })
})
