import { beforeEach, describe, expect, it } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Outlet, Route, Routes, useLocation, useParams } from "react-router-dom"
import MedicalHome from "./MedicalHome"
import { useLocationStore } from "../lib/stores"
import { fakeServer, signIn } from "../test/server"

const home = { _id: "ad1", label: "Home", street: "Housing Board Colony", city: "Palampur", state: "HP", isDefault: true, location: { type: "Point", coordinates: [76.53, 32.11] } }
const pharmacy = (over = {}) => ({ id: "P1", name: "Dev Surgicals", city: "Palampur", distanceKm: 1.2, isWithinRequestRadius: true, isAcceptingOrders: true, is24x7: false, ...over })

function Placed() {
  const { id } = useParams()
  const { search } = useLocation()
  return <p>order page {id}{search}</p>
}

const renderPage = (services = {}) =>
  render(
    <MemoryRouter initialEntries={["/order/medical"]}>
      <Routes>
        <Route element={<Outlet context={{ openLocation: () => {}, services }} />}>
          <Route path="/order/medical" element={<MedicalHome />} />
        </Route>
        <Route path="/order/orders/:id" element={<Placed />} />
      </Routes>
    </MemoryRouter>,
  )

const signedInRoutes = (over = {}) => ({
  "GET /food/user/addresses": { addresses: [home] },
  "GET /qc/medical/pharmacies": { pharmacies: [pharmacy(), pharmacy({ id: "P2", name: "Far Chemist", isWithinRequestRadius: false })], broadcastEnabled: false, broadcastCount: 0, radiusKm: 5 },
  "GET /qc/medical/requests": { requests: [] },
  "POST /qc/uploads/document": { url: "https://cdn.test/rx.jpg" },
  ...over,
})

const upload = async () => {
  const file = new File(["rx"], "rx.jpg", { type: "image/jpeg" })
  await userEvent.upload(screen.getByTestId("prescription-input"), file)
  await screen.findByText("rx.jpg")
}

describe("medical", () => {
  beforeEach(() => useLocationStore.setState({ lat: 32.11, lng: 76.53, label: "Palampur", address: null }))

  it("shows nearby pharmacies to a signed-out visitor and asks them to sign in to upload", async () => {
    fakeServer({ "GET /qc/restaurant/restaurants": { restaurants: [{ _id: "P1", restaurantName: "Dev Surgicals", location: { city: "Palampur" } }] } })
    renderPage()
    expect(await screen.findByText("Dev Surgicals")).toBeInTheDocument()
    expect(screen.getByText("Sign in to upload a prescription and order medicines.")).toBeInTheDocument()
  })

  it("sends a prescription to the chosen pharmacy and opens the order", async () => {
    signIn()
    const server = fakeServer(signedInRoutes({ "POST /qc/orders/prescription": { order: { _id: "M1" } } }))
    renderPage()
    await upload()
    expect(screen.getByRole("radio", { name: "Far Chemist" })).toBeDisabled()
    await userEvent.click(screen.getByRole("radio", { name: "Dev Surgicals" }))
    await userEvent.click(screen.getByTestId("send-prescription"))
    expect(await screen.findByText("order page M1?m=medical&placed=1")).toBeInTheDocument()
    const [sent] = server.find("POST", "/qc/orders/prescription")
    expect(sent.body).toMatchObject({ restaurantId: "P1", prescriptionImage: "https://cdn.test/rx.jpg", address: { street: "Housing Board Colony", location: { coordinates: [76.53, 32.11] } } })
    expect(server.find("POST", "/qc/uploads/document")[0].headers.Authorization).toBe("Bearer test-token")
  })

  it("needs a prescription and a pharmacy before sending", async () => {
    signIn()
    fakeServer(signedInRoutes())
    renderPage()
    await screen.findByText("Dev Surgicals")
    await userEvent.click(screen.getByTestId("send-prescription"))
    expect(screen.getByText("Upload your prescription first.")).toBeInTheDocument()
    await upload()
    await userEvent.click(screen.getByTestId("send-prescription"))
    expect(screen.getByText(/Choose a pharmacy/)).toBeInTheDocument()
  })

  it("refuses a file that isn't a photo or PDF", async () => {
    signIn()
    fakeServer(signedInRoutes())
    renderPage()
    await screen.findByText("Dev Surgicals")
    await userEvent.upload(screen.getByTestId("prescription-input"), new File(["x"], "notes.docx", { type: "application/msword" }), { applyAccept: false })
    expect(screen.getByText("Upload a photo or a PDF of the prescription.")).toBeInTheDocument()
  })

  it("broadcasts to every nearby pharmacy when the admin allows it, then lists the request", async () => {
    signIn()
    let requests = []
    const server = fakeServer(
      signedInRoutes({
        "GET /qc/medical/pharmacies": { pharmacies: [pharmacy()], broadcastEnabled: true, broadcastCount: 3, radiusKm: 5 },
        "GET /qc/medical/requests": () => ({ requests }),
        "POST /qc/medical/requests": () => {
          requests = [{ id: "R1", status: "open", invitedCount: 3, createdAt: "2026-12-18T10:00:00Z" }]
          return { request: requests[0], invitedCount: 3 }
        },
        "POST /qc/medical/requests/R1/cancel": () => {
          requests = [{ ...requests[0], status: "cancelled" }]
          return {}
        },
      }),
    )
    renderPage()
    expect(await screen.findByRole("radio", { name: /All nearby pharmacies/ })).toHaveAttribute("aria-checked", "true")
    expect(screen.getByText(/Sent to 3 open pharmacies within 5 km/)).toBeInTheDocument()
    await upload()
    await userEvent.click(screen.getByTestId("send-prescription"))
    expect(await screen.findByText("Waiting for a pharmacy")).toBeInTheDocument()
    expect(server.find("POST", "/qc/medical/requests")[0].body).not.toHaveProperty("restaurantId")
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }))
    await waitFor(() => expect(screen.getByText("Cancelled")).toBeInTheDocument())
  })

  it("explains when medicine delivery isn't offered here", async () => {
    signIn()
    fakeServer(signedInRoutes())
    renderPage({ medical: { inZone: false, disabledMessage: "Medicine delivery is not available in your area." } })
    expect(await screen.findByText("Medicine delivery is not available in your area.")).toBeInTheDocument()
    expect(screen.getByTestId("send-prescription")).toBeDisabled()
  })
})
