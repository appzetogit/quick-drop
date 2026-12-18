import { beforeEach, describe, expect, it } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router-dom"
import { CheckoutPage, DAILY_CHECKOUT, deliverySlots } from "../food/Checkout"
import { useCartStore, useLocationStore } from "../lib/stores"
import { fakeServer, signIn } from "../test/server"

const home = { _id: "ad1", label: "Home", street: "12 MG Road", city: "Indore", state: "MP", isDefault: true, location: { type: "Point", coordinates: [75.88, 22.72] } }

function Placed() {
  const { id } = useParams()
  const { search } = useLocation()
  return <p>placed {id}{search}</p>
}

const renderCheckout = () =>
  render(
    <MemoryRouter initialEntries={["/order/daily-needs/checkout"]}>
      <Routes>
        <Route path="/order/daily-needs/checkout" element={<CheckoutPage config={DAILY_CHECKOUT} />} />
        <Route path="/order/orders/:id" element={<Placed />} />
      </Routes>
    </MemoryRouter>,
  )

describe("daily needs checkout", () => {
  beforeEach(() => {
    useLocationStore.setState({ lat: 22.72, lng: 75.88, zoneId: "foodZone" })
    useCartStore.setState({
      carts: {
        dailyneeds: { store: { id: "S1", name: "Indore Mart" }, lines: [{ key: "k", itemId: "p1", name: "Amul Butter", price: 56, qty: 2, minQty: 1, maxQty: 5, isVeg: true, addonIds: [] }] },
      },
    })
  })

  it("prices and orders on the quick-commerce server, with a delivery slot and no tip", async () => {
    signIn()
    const server = fakeServer({
      "GET /food/user/addresses": { addresses: [home] },
      "GET /qc/user/wallet": { wallet: { balance: 0 } },
      "GET /qc/admin/fee-settings/public": { feeSettings: {} },
      "POST /qc/orders/calculate": { pricing: { subtotal: 112, deliveryFee: 20, total: 132 } },
      "POST /qc/orders": { order: { _id: "Q1" } },
    })
    renderCheckout()
    await waitFor(() => expect(screen.getByTestId("bill-total")).toHaveTextContent("₹132"))
    expect(screen.queryByText("Tip your rider")).not.toBeInTheDocument()
    expect(screen.queryByText("Send cutlery")).not.toBeInTheDocument()

    const calc = server.find("POST", "/qc/orders/calculate")[0].body
    expect(calc).toMatchObject({ restaurantId: "S1", deliveryAddress: { location: { coordinates: [75.88, 22.72] } } })
    expect(calc).not.toHaveProperty("zoneId")
    expect(calc).not.toHaveProperty("tip")

    const slotSelect = screen.getByRole("combobox", { name: "Delivery time" })
    const firstSlot = slotSelect.querySelectorAll("option")[1]
    if (firstSlot) {
      await userEvent.selectOptions(slotSelect, firstSlot.value)
      await waitFor(() => expect(server.find("POST", "/qc/orders/calculate").at(-1).body.scheduledAt).toBe(firstSlot.value))
    }

    await userEvent.click(screen.getByRole("radio", { name: /Cash on delivery/ }))
    expect(screen.getByRole("radio", { name: /Cash on delivery/ })).toBeEnabled()
    await userEvent.click(screen.getByTestId("place-order"))
    expect(await screen.findByText(/placed Q1\?placed=1&m=dailyneeds/)).toBeInTheDocument()
    const placed = server.find("POST", "/qc/orders")[0].body
    expect(placed).toMatchObject({ paymentMethod: "cash", restaurantId: "S1", restaurantName: "Indore Mart" })
    expect(placed).not.toHaveProperty("sendCutlery")
    if (firstSlot) expect(placed.scheduledAt).toBe(firstSlot.value)
    expect(useCartStore.getState().cart("dailyneeds").lines).toEqual([])
  })
})

describe("delivery slots", () => {
  it("are hourly, start two hours out and stop before 9 pm", () => {
    const at = (h) => new Date(2026, 11, 18, h, 20)
    const morning = deliverySlots(at(10))
    expect(new Date(morning[0].at).getHours()).toBe(12)
    expect(new Date(morning.at(-1).at).getHours()).toBe(20)
    expect(deliverySlots(at(19))).toEqual([])
  })
})
