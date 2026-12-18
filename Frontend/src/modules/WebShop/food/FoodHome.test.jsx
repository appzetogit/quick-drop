import { beforeEach, describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Outlet, Route, Routes } from "react-router-dom"
import FoodHome from "./FoodHome"
import { useLocationStore } from "../lib/stores"
import { fakeServer } from "../test/server"

const r = (id, over = {}) => ({ _id: id, restaurantName: `Place ${id}`, isAcceptingOrders: true, isOpenNow: true, rating: 4.2, estimatedDeliveryTimeMinutes: 40, ...over })

const renderHome = (url = "/order/food") =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route element={<Outlet context={{ openLocation: () => {} }} />}>
          <Route path="/order/food" element={<FoodHome />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )

const base = (list) => ({
  "GET /food/hero-banners/public": { banners: [] },
  "GET /food/restaurant/categories/public": { categories: [] },
  "GET /food/restaurant/restaurants": { restaurants: list, total: list.length },
})

describe("food home", () => {
  beforeEach(() => useLocationStore.setState({ lat: 32.11, lng: 76.53, label: "Palampur", zoneId: "zone1" }))

  it("asks for a location before listing anything", () => {
    useLocationStore.setState({ lat: null, lng: null })
    fakeServer(base([]))
    renderHome()
    expect(screen.getByText("Where should we deliver?")).toBeInTheDocument()
  })

  it("lists restaurants for the customer's location and zone", async () => {
    const server = fakeServer(base([r("1"), r("2")]))
    renderHome()
    expect(await screen.findAllByTestId("restaurant-card")).toHaveLength(2)
    expect(server.find("GET", "/food/restaurant/restaurants")[0].query).toMatchObject({ lat: "32.11", lng: "76.53", zoneId: "zone1" })
  })

  it("filters by pure veg, rating, speed and open now", async () => {
    fakeServer(base([r("veg", { pureVegRestaurant: true }), r("slow", { rating: 3.5 }), r("fast", { estimatedDeliveryTimeMinutes: 20 }), r("shut", { isOpenNow: false })]))
    renderHome()
    await screen.findAllByTestId("restaurant-card")
    await userEvent.click(screen.getByRole("button", { name: "Pure veg" }))
    expect(screen.getAllByTestId("restaurant-card")).toHaveLength(1)
    await userEvent.click(screen.getByRole("button", { name: "Pure veg" }))
    await userEvent.click(screen.getByRole("button", { name: "Open now" }))
    expect(screen.queryByText("Place shut")).not.toBeInTheDocument()
    expect(screen.getAllByTestId("restaurant-card")).toHaveLength(3)
  })

  it("says so when the location is outside every delivery zone", async () => {
    useLocationStore.setState({ zoneId: null })
    fakeServer(base([]))
    renderHome()
    expect(await screen.findByText("We don't deliver here yet")).toBeInTheDocument()
  })

  it("searches dishes and restaurants on the server", async () => {
    const server = fakeServer({ ...base([]), "GET /food/search/unified": { restaurants: [r("p", { restaurantName: "Paneer Palace" })], total: 1 } })
    renderHome("/order/food?q=paneer")
    expect(await screen.findByText("Paneer Palace")).toBeInTheDocument()
    expect(server.find("GET", "/food/search/unified")[0].query.q).toBe("paneer")
    expect(screen.getByText("Results for “paneer”")).toBeInTheDocument()
  })
})
