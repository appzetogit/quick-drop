import { describe, expect, it } from "vitest"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import Orders from "../account/Orders"
import { fakeServer, signIn } from "../test/server"

function Where() {
  const { pathname, search } = useLocation()
  return <p>at {pathname}{search}</p>
}

describe("trips in My orders", () => {
  it("lists rides (not parcels) and opens one", async () => {
    signIn()
    const server = fakeServer({
      "GET /taxi/rides": (_b, url) => ({
        results:
          url.searchParams.get("category") === "parcels"
            ? [{ rideId: "P1", serviceType: "parcel", status: "completed", dropAddress: "Shop", fare: 40 }]
            : [
                { rideId: "R1", serviceType: "ride", status: "completed", dropAddress: "University", pickupAddress: "Bus stand", fare: 67, driver: { name: "Ajay" }, createdAt: "2026-12-18T10:00:00Z" },
                { rideId: "P1", serviceType: "parcel", status: "completed", dropAddress: "Shop", fare: 40 },
              ],
        pagination: { totalPages: 1 },
      }),
    })
    render(
      <MemoryRouter initialEntries={["/order/orders?m=rides"]}>
        <Routes>
          <Route path="/order/orders" element={<Orders />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    )
    const rows = await screen.findAllByTestId("order-row")
    expect(rows).toHaveLength(1)
    expect(within(rows[0]).getByText("University")).toBeInTheDocument()
    expect(within(rows[0]).getByText("Completed")).toBeInTheDocument()
    expect(within(rows[0]).getByText(/Ajay/)).toBeInTheDocument()
    expect(server.find("GET", "/taxi/rides")[0].query).toMatchObject({ category: "all" })
    await userEvent.click(screen.getByRole("tab", { name: "Parcels" }))
    expect(await screen.findByText("Shop")).toBeInTheDocument()
    await userEvent.click(screen.getByText("Shop"))
    expect(await screen.findByText("at /order/parcel?ride=P1")).toBeInTheDocument()
  })
})
