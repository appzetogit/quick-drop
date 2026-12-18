import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import OrderDetail from "./OrderDetail"
import { fakeServer, signIn } from "../test/server"

const order = (over = {}) => ({
  _id: "O1", order_id: "FOD-123", orderStatus: "confirmed", createdAt: "2026-12-18T10:00:00Z",
  restaurantId: { _id: "R1", restaurantName: "Sri Nangli" },
  items: [{ name: "Kombucha", quantity: 2, price: 168, isVeg: true }],
  pricing: { subtotal: 336, deliveryFee: 30, total: 366 },
  payment: { method: "cash" },
  deliveryAddress: { street: "Flat 1, MG Road", city: "Palampur", state: "HP" },
  ...over,
})

const renderOrder = (url = "/order/orders/O1") =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/order/orders/:id" element={<OrderDetail />} />
      </Routes>
    </MemoryRouter>,
  )

describe("order page", () => {
  it("shows progress, items, bill and address", async () => {
    signIn()
    fakeServer({ "GET /food/orders/O1": { order: order() } })
    renderOrder("/order/orders/O1?placed=1")
    expect(await screen.findByText("Order placed!")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Accepted by the restaurant" })).toBeInTheDocument()
    expect(screen.getByText("2 × Kombucha")).toBeInTheDocument()
    expect(screen.getByText("₹366")).toBeInTheDocument()
    expect(screen.getByText(/Flat 1, MG Road, Palampur/)).toBeInTheDocument()
  })

  it("shows the delivery code once the rider is on the way", async () => {
    signIn()
    fakeServer({
      "GET /food/orders/O1": { order: order({ orderStatus: "picked_up", dispatch: { deliveryPartnerId: { name: "Ravi", phone: "9000000000" } } }) },
      "GET /food/orders/O1/drop-otp": { otp: "4821" },
    })
    renderOrder()
    expect(await screen.findByText("4821")).toBeInTheDocument()
    expect(screen.getByText("Ravi")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Call/ })).toHaveAttribute("href", "tel:9000000000")
  })

  it("cancels an order the restaurant hasn't started", async () => {
    signIn()
    let status = "confirmed"
    const server = fakeServer({
      "GET /food/orders/O1": () => ({ order: order({ orderStatus: status }) }),
      "PATCH /food/orders/O1/cancel": () => {
        status = "cancelled_by_user"
        return { order: order({ orderStatus: status }) }
      },
    })
    renderOrder()
    await userEvent.click(await screen.findByRole("button", { name: "Cancel order" }))
    await userEvent.click(screen.getByRole("button", { name: "Yes, cancel" }))
    expect(await screen.findByRole("heading", { name: "Cancelled by you" })).toBeInTheDocument()
    expect(server.find("PATCH", "/food/orders/O1/cancel")[0].body.reason).toBeTruthy()
  })

  it("doesn't offer cancelling once the food is on its way", async () => {
    signIn()
    fakeServer({ "GET /food/orders/O1": { order: order({ orderStatus: "picked_up" }) }, "GET /food/orders/O1/drop-otp": { otp: "" } })
    renderOrder()
    await screen.findByRole("heading", { name: "On the way" })
    expect(screen.queryByRole("button", { name: "Cancel order" })).not.toBeInTheDocument()
  })
})
