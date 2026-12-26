import { beforeEach, describe, expect, it } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom"
import Checkout from "./Checkout"
import { useCartStore, useLocationStore } from "../lib/stores"
import { fakeServer, setLocation, signIn } from "../test/server"

const home = {
  _id: "ad1", label: "Home", street: "Flat 1, MG Road", additionalDetails: "Shastri Nagar", city: "Palampur", state: "Himachal Pradesh",
  zipCode: "176061", isDefault: true, location: { type: "Point", coordinates: [76.53, 32.11] },
}
const pricing = (over = {}) => ({ subtotal: 768, packagingFee: 10, deliveryFee: 30, platformFee: 5, tax: 20, discount: 0, total: 833, serviceability: { deliverable: true }, ...over })

function Placed() {
  const { id } = useParams()
  return <p>placed {id}</p>
}

const renderCheckout = () =>
  render(
    <MemoryRouter initialEntries={["/order/food/checkout"]}>
      <Routes>
        <Route path="/order/food/checkout" element={<Checkout />} />
        <Route path="/order/orders/:id" element={<Placed />} />
        <Route path="/login" element={<p>login page</p>} />
      </Routes>
    </MemoryRouter>,
  )

const fillCart = () =>
  useCartStore.setState({
    carts: {
      food: {
        store: { id: "R1", name: "Sri Nangli" },
        lines: [
          { key: "k1", itemId: "i1", name: "Kombucha", price: 168, qty: 1, minQty: 1, maxQty: 99, isVeg: true, addonIds: [] },
          { key: "k2", itemId: "i2", name: "Roasted Barfi", price: 300, variantId: "v2", variantName: "500 Gm", qty: 2, minQty: 1, maxQty: 99, isVeg: true, addonIds: [] },
        ],
      },
    },
  })

const baseRoutes = (over = {}) => ({
  "GET /food/user/addresses": { addresses: [home] },
  "GET /food/user/wallet": { wallet: { balance: 50 } },
  "GET /food/admin/fee-settings/public": { codOrderLimit: 2100 },
  "POST /food/orders/calculate": { pricing: pricing() },
  ...over,
})

describe("food checkout", () => {
  beforeEach(() => {
    useCartStore.setState({ carts: {} })
    useLocationStore.setState({ lat: 32.11, lng: 76.53, label: "Palampur", address: null, zoneId: "zone1" })
    setLocation()
    fillCart()
  })

  it("asks a signed-out customer to sign in, keeping the cart", async () => {
    fakeServer(baseRoutes())
    renderCheckout()
    expect(screen.getByText("Sign in to place your order")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }))
    expect(screen.getByText("login page")).toBeInTheDocument()
    expect(useCartStore.getState().cart("food").lines).toHaveLength(2)
  })

  it("prices on the server and places a cash order with the app's payload", async () => {
    signIn()
    const server = fakeServer(
      baseRoutes({
        "POST /food/orders": { order: { _id: "ORD1", orderStatus: "created" } },
      }),
    )
    renderCheckout()
    const bill = await screen.findByTestId("bill")
    await waitFor(() => expect(within(bill).getByTestId("bill-total")).toHaveTextContent("₹833"))

    const calc = server.find("POST", "/food/orders/calculate").at(-1).body
    expect(calc).toMatchObject({ restaurantId: "R1", zoneId: "zone1" })
    expect(calc.items).toEqual([
      expect.objectContaining({ itemId: "i1", quantity: 1, price: 168 }),
      expect.objectContaining({ itemId: "i2", quantity: 2, variantId: "v2", variantPrice: 300 }),
    ])
    expect(calc.address).toMatchObject({ street: "Flat 1, MG Road", city: "Palampur", location: { coordinates: [76.53, 32.11] } })

    await userEvent.click(screen.getByRole("radio", { name: /Cash on delivery/ }))
    await userEvent.click(screen.getByTestId("place-order"))

    await screen.findByText("placed ORD1")
    const [placed] = server.find("POST", "/food/orders")
    expect(placed.body).toMatchObject({ paymentMethod: "cash", restaurantId: "R1", pricing: { total: 833, subtotal: 768 } })
    expect(placed.headers["Idempotency-Key"]).toBeTruthy()
    expect(placed.headers.Authorization).toBe("Bearer test-token")
    expect(useCartStore.getState().cart("food").lines).toEqual([])
  })

  it("turns off cash on delivery at the admin's limit and wallet when short", async () => {
    signIn()
    fakeServer(baseRoutes({ "POST /food/orders/calculate": { pricing: pricing({ total: 2500 }) } }))
    renderCheckout()
    await waitFor(() => expect(screen.getByTestId("bill-total")).toHaveTextContent("₹2,500"))
    expect(screen.getByRole("radio", { name: /Cash on delivery/ })).toBeDisabled()
    expect(screen.getByText(/Not available for orders of ₹2,100 or more/)).toBeInTheDocument()
    expect(screen.getByRole("radio", { name: /wallet/i })).toBeDisabled()
    expect(screen.getByRole("radio", { name: /Pay online/ })).toBeChecked()
  })

  it("blocks the order when the restaurant doesn't deliver there", async () => {
    signIn()
    fakeServer(
      baseRoutes({
        "POST /food/orders/calculate": { pricing: pricing({ serviceability: { deliverable: false, reason: "We don't deliver to this address yet." } }) },
      }),
    )
    renderCheckout()
    expect(await screen.findByText("We don't deliver to this address yet.")).toBeInTheDocument()
    expect(screen.getByTestId("place-order")).toBeDisabled()
  })

  it("re-prices with a coupon and says why it was refused", async () => {
    signIn()
    const server = fakeServer(
      baseRoutes({
        "POST /food/orders/calculate": (body) =>
          body.couponCode ? { pricing: pricing({ appliedCoupon: null, couponRejectedReason: "This coupon has expired." }) } : { pricing: pricing() },
      }),
    )
    renderCheckout()
    await screen.findByText("₹833")
    await userEvent.type(screen.getByPlaceholderText("Enter a coupon code"), "save50")
    await userEvent.click(screen.getByRole("button", { name: "Apply" }))
    expect(await screen.findByText("This coupon has expired.")).toBeInTheDocument()
    expect(server.find("POST", "/food/orders/calculate").at(-1).body.couponCode).toBe("SAVE50")
  })

  it("lists this restaurant's coupons and applies one without typing", async () => {
    signIn()
    const offer = (id, over = {}) => ({ id, couponCode: id, title: "5% OFF", discountType: "percentage", maxDiscount: 250, minOrderValue: 199, restaurantScope: "all", showInCart: true, ...over })
    const server = fakeServer(
      baseRoutes({
        "GET /food/restaurant/offers": {
          allOffers: [
            offer("UPTO RS 250/- OFF"),
            offer("BIG", { minOrderValue: 1000 }),
            offer("MINE", { restaurantScope: "selected", restaurantId: "R1" }),
            offer("OTHER", { restaurantScope: "selected", restaurantId: "R2" }),
            offer("HIDDEN", { showInCart: false }),
          ],
        },
        "POST /food/orders/calculate": (body) =>
          body.couponCode ? { pricing: pricing({ discount: 38, total: 795, appliedCoupon: { code: body.couponCode, discount: 38 } }) } : { pricing: pricing() },
      }),
    )
    renderCheckout()
    await screen.findByText("₹833")
    const list = await screen.findByRole("list", { name: "Available coupons" })
    expect(within(list).getAllByRole("listitem")).toHaveLength(3)
    expect(within(list).queryByText("OTHER")).not.toBeInTheDocument()
    expect(within(list).queryByText("HIDDEN")).not.toBeInTheDocument()
    expect(within(list).getByRole("button", { name: "Apply BIG" })).toBeDisabled()
    expect(within(list).getByText("Add ₹232 more to use this")).toBeInTheDocument()
    expect(server.find("GET", "/food/restaurant/offers")[0]).toMatchObject({ query: { restaurantId: "R1" }, headers: { Authorization: "Bearer test-token" } })

    await userEvent.click(within(list).getByRole("button", { name: "Apply UPTO RS 250/- OFF" }))
    await waitFor(() => expect(screen.getByTestId("bill-total")).toHaveTextContent("₹795"))
    expect(server.find("POST", "/food/orders/calculate").at(-1).body.couponCode).toBe("UPTO RS 250/- OFF")
    expect(within(list).getByText("Applied")).toBeInTheDocument()
  })

  it("shows the server's message when placing fails, and lets the customer retry", async () => {
    signIn()
    fakeServer(baseRoutes({ "POST /food/orders": { status: 400, body: { success: false, message: "Restaurant is closed right now" } } }))
    renderCheckout()
    await screen.findByText("₹833")
    await userEvent.click(screen.getByRole("radio", { name: /Cash on delivery/ }))
    await userEvent.click(screen.getByTestId("place-order"))
    expect(await screen.findByText("Restaurant is closed right now")).toBeInTheDocument()
    expect(screen.getByTestId("place-order")).toBeEnabled()
  })
})
