import { beforeEach, describe, expect, it } from "vitest"
import { render, screen, within } from "@testing-library/react"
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

  it("shows every category of the customer's zone and opens one by its id", async () => {
    const categories = Array.from({ length: 20 }, (_, i) => ({ _id: `c${i}`, name: `Cat ${i}`, image: "x.webp", isActive: true }))
    const server = fakeServer({ ...base([]), "GET /food/restaurant/categories/public": { categories }, "GET /food/search/unified": { restaurants: [r("p")], total: 1 } })
    renderHome()
    expect(await screen.findByText("Cat 19")).toBeInTheDocument()
    expect(server.find("GET", "/food/restaurant/categories/public")[0].query.zoneId).toBe("zone1")
    expect(screen.getByText("Cat 19").closest("button")).toHaveClass("md:hidden")
    await userEvent.click(screen.getByRole("button", { name: "Show all 20" }))
    expect(screen.getByText("Cat 19").closest("button")).not.toHaveClass("md:hidden")

    await userEvent.click(screen.getByText("Cat 19"))
    expect(await screen.findByText("Place p")).toBeInTheDocument()
    const { query } = server.find("GET", "/food/search/unified")[0]
    expect(query).toMatchObject({ categoryId: "c19", zoneId: "zone1" })
    expect(query.q).toBeUndefined()
    expect(screen.getByRole("heading", { name: "Cat 19" })).toBeInTheDocument()
  })

  const dish = (id, over = {}) => ({ id, name: `Dish ${id}`, price: 80, foodType: "Veg", restaurantId: "R1", restaurantName: "Sri Nangli", ...over })
  const shelves = (over = {}) => ({
    ...base([r("1")]),
    "GET /food/landing/settings/public": { ninetyNineStoreMaxPrice: 89 },
    "GET /food/restaurant/public/trending-foods": { foods: [dish("t1"), dish("t2", { variants: [{ id: "v", price: 60 }, { id: "w", price: 120 }] })] },
    "GET /food/restaurant/public/foods": (_b, url) => ({ foods: url.searchParams.get("promo") === "switch99" ? [dish("n1")] : [dish("plain"), dish("b1", { bogo: { id: "x" } })] }),
    ...over,
  })

  it("shows trending dishes and the store named after the admin's price", async () => {
    const server = fakeServer(shelves())
    renderHome()
    const trending = await screen.findByRole("region", { name: "Trending now" })
    expect(within(trending).getAllByTestId("dish-card")).toHaveLength(2)
    expect(within(trending).getByText("₹60")).toBeInTheDocument()
    const store = await screen.findByRole("region", { name: "₹89 Store" })
    expect(within(store).getByTestId("dish-card")).toHaveAttribute("href", "/order/food/r/R1?dish=n1")
    expect(server.find("GET", "/food/restaurant/public/trending-foods")[0].query).toMatchObject({ zoneId: "zone1", limit: "12" })
    expect(server.find("GET", "/food/restaurant/public/foods")[0].query).toMatchObject({ zoneId: "zone1", promo: "switch99" })
  })

  it("opens a whole shelf and comes back", async () => {
    fakeServer(shelves())
    renderHome()
    await userEvent.click(await screen.findByRole("button", { name: "Buy 1 Get 1 Free" }))
    expect(await screen.findByText("Dish b1")).toBeInTheDocument()
    expect(screen.queryByText("Dish plain")).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "All restaurants" }))
    expect(await screen.findByTestId("restaurant-card")).toBeInTheDocument()
  })

  it("says when a shelf is empty, and shows no empty rows", async () => {
    fakeServer(shelves({ "GET /food/restaurant/public/trending-foods": { foods: [] } }))
    renderHome()
    await screen.findByRole("region", { name: "₹89 Store" })
    expect(screen.queryByRole("region", { name: "Trending now" })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Trending now" }))
    expect(await screen.findByText("Nothing trending right now")).toBeInTheDocument()
  })

  it("shows no categories where we do not deliver", async () => {
    useLocationStore.setState({ zoneId: null })
    const server = fakeServer({ ...base([]), "GET /food/restaurant/categories/public": { categories: [{ _id: "a", name: "Sweets", image: "x.webp" }] } })
    renderHome()
    await screen.findByText("We don't deliver here yet")
    expect(screen.queryByText("What's on your mind?")).not.toBeInTheDocument()
    expect(server.find("GET", "/food/restaurant/categories/public")).toHaveLength(0)
  })
})
