import { describe, expect, it } from "vitest"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import Orders from "./Orders"
import OrderDetail from "./OrderDetail"
import { fakeServer, signIn } from "../test/server"

const order = (id, over = {}) => ({ _id: id, order_id: `ID-${id}`, orderStatus: "confirmed", items: [{ name: "Thing", quantity: 1, price: 10 }], pricing: { total: 10 }, ...over })

const renderAt = (url) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/order/orders" element={<Orders />} />
        <Route path="/order/orders/:id" element={<OrderDetail />} />
      </Routes>
    </MemoryRouter>,
  )

describe("my orders", () => {
  it("lists food orders, and daily-needs orders on their own tab", async () => {
    signIn()
    fakeServer({
      "GET /food/orders": { data: [order("F1", { restaurantId: { restaurantName: "Sri Nangli" } })], meta: { totalPages: 1 } },
      "GET /qc/orders": { data: [order("Q1", { restaurantId: { restaurantName: "Indore Mart" } })], meta: { totalPages: 1 } },
    })
    renderAt("/order/orders")
    expect(await screen.findByText("Sri Nangli")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("tab", { name: "Daily needs" }))
    expect(await screen.findByText("Indore Mart")).toBeInTheDocument()
    expect(screen.getByText("Accepted by the store")).toBeInTheDocument()
    expect(screen.getByTestId("order-row")).toHaveAttribute("href", "/order/orders/Q1?m=dailyneeds")
  })

  it("opens a daily-needs order from the quick-commerce server", async () => {
    signIn()
    const server = fakeServer({ "GET /qc/orders/Q1": { order: order("Q1", { orderStatus: "cancelled_by_restaurant" }) } })
    renderAt("/order/orders/Q1?m=dailyneeds")
    expect(await screen.findByRole("heading", { name: "Cancelled by the store" })).toBeInTheDocument()
    expect(server.find("GET", "/qc/orders/Q1")).toHaveLength(1)
  })

  it("asks a signed-out visitor to sign in", () => {
    fakeServer({})
    renderAt("/order/orders")
    expect(screen.getByText("Sign in to see your orders")).toBeInTheDocument()
  })
})
