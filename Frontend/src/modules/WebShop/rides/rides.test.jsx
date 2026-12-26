import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Outlet, Route, Routes, useLocation } from "react-router-dom"
import { useLocationStore } from "../lib/stores"
import { fakeServer, signIn } from "../test/server"
import { canBoost, findTaxiZone, needsOnlinePayment, phaseOf, scheduleError, serviceLocationOf, vehiclesFor } from "./taxi"

// Google Maps can't run here: the address box becomes two buttons that pick a
// fixed place, and the map draws nothing.
vi.mock("../components/PlaceInput", () => ({
  default: ({ label, onChange, testId }) => (
    <button type="button" data-testid={testId} onClick={() => onChange(label.startsWith("Pick") ? { lat: 32.11, lng: 76.53, address: "Bus stand" } : { lat: 32.09, lng: 76.55, address: "University" })}>
      {label}
    </button>
  ),
}))
vi.mock("../components/RouteMap", () => ({ default: () => <div data-testid="map" /> }))
const razorpay = vi.hoisted(() => ({ initRazorpayPayment: vi.fn() }))
vi.mock("@food/utils/razorpay", () => razorpay)

const { default: RidesHome } = await import("./RidesHome")
const { default: ParcelHome } = await import("./ParcelHome")

const bike = { id: "V1", name: "Bike", transport_type: "both", active: true, status: 1, capacity: 1 }
const sedan = { id: "V2", name: "Sedan", transport_type: "taxi", active: true, status: 1, capacity: 4 }
const truck = { id: "V3", name: "Truck", transport_type: "delivery", active: true, status: 1 }
const off = { id: "V4", name: "Old cab", transport_type: "taxi", active: false, status: 0 }
const fare = (total) => ({ total, baseFare: 30, surgePercent: 0 })

const ride = (over = {}) => ({
  rideId: "R1",
  status: "searching",
  liveStatus: "searching",
  fare: 67,
  paymentMethod: "cash",
  pickupAddress: "Bus stand",
  dropAddress: "University",
  pickupLocation: { coordinates: [76.53, 32.11] },
  dropLocation: { coordinates: [76.55, 32.09] },
  ...over,
})

function Where() {
  const { search } = useLocation()
  return <span data-testid="url">{search}</span>
}

const renderAt = (path, Page, services = {}) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<Outlet context={{ openLocation: () => {}, services }} />}>
          <Route path="/order/rides" element={<><Page /><Where /></>} />
          <Route path="/order/parcel" element={<><Page /><Where /></>} />
        </Route>
        <Route path="/login" element={<p>login page</p>} />
      </Routes>
    </MemoryRouter>,
  )

const bookingRoutes = (over = {}) => ({
  "GET /taxi/users/vehicle-types": { results: [bike, sedan, truck, off] },
  "POST /taxi/rides/quote": (body) => ({
    quotes: body.vehicleTypeIds.map((id) => ({ vehicleTypeId: id, available: id !== "V2" || body.transport_type === "taxi", fare: id === "V2" ? fare(75) : fare(67), measuredDurationMinutes: 10 })),
  }),
  "GET /taxi/rides/active/me": null,
  "GET /taxi/deliveries/active/me": null,
  "GET /taxi/rides": { results: [] },
  ...over,
})

describe("ride rules", () => {
  it("keeps the right vehicles for rides and parcels", () => {
    expect(vehiclesFor([bike, sedan, truck, off], "ride").map((v) => v.id)).toEqual(["V1", "V2"])
    expect(vehiclesFor([bike, sedan, truck, off], "parcel").map((v) => v.id)).toEqual(["V1", "V3"])
    expect(vehiclesFor([bike, sedan, truck], "parcel", { goods_types_for: "Truck" }).map((v) => v.id)).toEqual(["V3"])
  })

  it("offers only vehicles of the ride modules that are switched on", () => {
    const modules = [{ _id: "bikeTaxi", transport_type: "taxi", active: 1 }, { _id: "carTaxi", transport_type: "taxi", active: 0 }, { _id: "porter", transport_type: "delivery", active: 1 }]
    const b = { ...bike, app_modules: ["bikeTaxi", "porter"] }
    const s = { ...sedan, app_modules: ["carTaxi"] }
    expect(vehiclesFor([b, s], "ride", null, modules).map((v) => v.id)).toEqual(["V1"])
    expect(vehiclesFor([b, s], "parcel", null, modules).map((v) => v.id)).toEqual(["V1"])
    // In no module, or the modules couldn't be read: as before.
    expect(vehiclesFor([b, sedan], "ride", null, modules)).toHaveLength(2)
    expect(vehiclesFor([b, s], "ride", null, null)).toHaveLength(2)
  })

  it("reads the phase from status and live status", () => {
    expect(phaseOf({ status: "searching" })).toBe("searching")
    expect(phaseOf({ status: "accepted", liveStatus: "arriving" })).toBe("driver")
    expect(phaseOf({ status: "ongoing", liveStatus: "arrived" })).toBe("trip")
    expect(phaseOf({ status: "completed" })).toBe("completed")
    expect(phaseOf({ status: "cancelled" })).toBe("cancelled")
  })

  it("asks for payment only for unpaid online trips", () => {
    expect(needsOnlinePayment({ status: "completed", paymentMethod: "online" })).toBe(true)
    expect(needsOnlinePayment({ status: "completed", paymentMethod: "online", driverPaymentCollection: { status: "paid" } })).toBe(false)
    expect(needsOnlinePayment({ status: "completed", paymentMethod: "cash" })).toBe(false)
    expect(canBoost({ status: "searching", pricingNegotiationMode: "user_increment_only", bidStepAmount: 10 })).toBe(true)
    expect(canBoost({ status: "searching", pricingNegotiationMode: "driver_bid", bidStepAmount: 10 })).toBe(false)
  })
})

describe("rides page", () => {
  beforeEach(() => useLocationStore.setState({ lat: 32.11, lng: 76.53, label: "Palampur", address: null }))

  it("prices the ride vehicles and sends a signed-out visitor to sign in", async () => {
    const server = fakeServer(bookingRoutes())
    renderAt("/order/rides", RidesHome)
    await userEvent.click(screen.getByTestId("ride-pickup"))
    await userEvent.click(screen.getByTestId("ride-drop"))
    expect(await screen.findByText("₹75")).toBeInTheDocument()
    expect(screen.getAllByTestId("vehicle-option")).toHaveLength(2)
    expect(screen.queryByText("Truck")).not.toBeInTheDocument()
    const [quote] = server.find("POST", "/taxi/rides/quote")
    expect(quote.body).toMatchObject({ pickup: [76.53, 32.11], drop: [76.55, 32.09], vehicleTypeIds: ["V1", "V2"], transport_type: "taxi" })
    await userEvent.click(screen.getByTestId("book-ride"))
    expect(await screen.findByText("login page")).toBeInTheDocument()
  })

  it("hides a switched-off module's vehicles and shows the chosen ride's bill", async () => {
    const full = { baseFare: 30, distanceFare: 48.56, timeFare: 0, weightCharge: 0, serviceTax: 3.93, serviceTaxPercent: 5, platformFee: 7.86, platformFeeGst: 1.41, platformFeeGstPercent: 18, roundOff: 0.24, surge: 0, surgePercent: 0, total: 92 }
    const server = fakeServer(bookingRoutes({
      "GET /taxi/users/vehicle-types": { results: [{ ...bike, app_modules: ["M1"] }, { ...sedan, app_modules: ["M2"] }] },
      "GET /taxi/users/app-modules": { results: [{ _id: "M1", transport_type: "taxi", active: 1 }, { _id: "M2", transport_type: "taxi", active: 0 }] },
      "POST /taxi/rides/quote": { quotes: [{ vehicleTypeId: "V1", available: true, fare: full }] },
    }))
    renderAt("/order/rides", RidesHome)
    await userEvent.click(screen.getByTestId("ride-pickup"))
    await userEvent.click(screen.getByTestId("ride-drop"))
    await userEvent.click(await screen.findByRole("radio", { name: "Bike" }))
    expect(screen.queryByText("Sedan")).not.toBeInTheDocument()
    expect(server.find("POST", "/taxi/rides/quote")[0].body.vehicleTypeIds).toEqual(["V1"])
    const bill = screen.getByTestId("fare-bill")
    for (const text of ["Base fare", "₹30", "Distance charge", "₹48.56", "Service tax (5%)", "₹3.93", "₹7.86 + 18% GST", "₹9.27", "₹0.24"]) expect(bill).toHaveTextContent(text)
    expect(bill).not.toHaveTextContent("Time charge")
    expect(screen.getByTestId("fare-bill-total")).toHaveTextContent("₹92")
  })

  it("books a ride and follows it", async () => {
    signIn()
    const server = fakeServer(bookingRoutes({
      "POST /taxi/rides": { ride: { _id: "R1" }, realtime: { room: "ride_R1", rideId: "R1" } },
      "GET /taxi/rides/R1": ride(),
    }))
    renderAt("/order/rides", RidesHome)
    await userEvent.click(screen.getByTestId("ride-pickup"))
    await userEvent.click(screen.getByTestId("ride-drop"))
    await userEvent.click(await screen.findByRole("radio", { name: "Sedan" }))
    await userEvent.click(screen.getByRole("radio", { name: "Pay online" }))
    await userEvent.click(screen.getByTestId("book-ride"))
    expect(await screen.findByText("Finding your driver…")).toBeInTheDocument()
    expect(screen.getByTestId("url")).toHaveTextContent("?ride=R1")
    const [sent] = server.find("POST", "/taxi/rides")
    expect(sent.body).toMatchObject({ pickup: [76.53, 32.11], drop: [76.55, 32.09], pickupAddress: "Bus stand", dropAddress: "University", vehicleTypeId: "V2", paymentMethod: "online", serviceType: "ride" })
    expect(sent.headers.Authorization).toBe("Bearer test-token")
  })

  it("needs a vehicle before booking", async () => {
    signIn()
    const server = fakeServer(bookingRoutes())
    renderAt("/order/rides", RidesHome)
    await userEvent.click(screen.getByTestId("ride-pickup"))
    await userEvent.click(screen.getByTestId("ride-drop"))
    await screen.findByText("₹75")
    await userEvent.click(screen.getByTestId("book-ride"))
    expect(screen.getByRole("alert")).toHaveTextContent("Choose a vehicle.")
    expect(server.find("POST", "/taxi/rides")).toHaveLength(0)
  })

  it("reopens a ride that is already live", async () => {
    signIn()
    fakeServer(bookingRoutes({ "GET /taxi/rides/active/me": ride({ status: "accepted", liveStatus: "arriving", otp: "4321", driver: { name: "Ajay", vehicleNumber: "HP37 8628", phone: "9000000000" } }), "GET /taxi/rides/R1": ride({ status: "accepted", liveStatus: "arriving", otp: "4321", driver: { name: "Ajay", vehicleNumber: "HP37 8628", phone: "9000000000" } }) }))
    renderAt("/order/rides", RidesHome)
    expect(await screen.findByText("Driver is on the way")).toBeInTheDocument()
    expect(screen.getByTestId("ride-otp")).toHaveTextContent("4321")
    expect(screen.getByText("Ajay")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /call/i })).toHaveAttribute("href", "tel:9000000000")
  })
})

describe("ride tracker", () => {
  beforeEach(() => signIn())

  it("moves on as the ride changes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    let state = ride()
    fakeServer(bookingRoutes({ "GET /taxi/rides/R1": () => state }))
    renderAt("/order/rides?ride=R1", RidesHome)
    expect(await screen.findByText("Finding your driver…")).toBeInTheDocument()
    state = ride({ status: "ongoing", liveStatus: "started", driver: { name: "Ajay" }, lastDriverLocation: { coordinates: [76.54, 32.1] } })
    await act(() => vi.advanceTimersByTimeAsync(4100))
    expect(await screen.findByText("On your trip")).toBeInTheDocument()
    vi.useRealTimers()
  })

  it("shows a booked ride's bill, but not on a cancelled one", async () => {
    const bill = { tripFare: 118, surge: 0, serviceTax: 5.88, platformFee: 11.77, platformFeeGst: 2.12, rounding: -0.77, waiting: 6, additional: 0, insurance: 0, previousCancellation: 0, promo: 40, total: 103 }
    fakeServer(bookingRoutes({ "GET /taxi/rides/R1": ride({ status: "completed", fare: 103, bill }) }))
    const { unmount } = renderAt("/order/rides?ride=R1", RidesHome)
    const shown = await screen.findByTestId("fare-bill")
    for (const text of ["Trip fare", "₹118", "₹5.88", "−₹0.77", "Waiting charge", "Promo discount", "−₹40"]) expect(shown).toHaveTextContent(text)
    expect(screen.getByTestId("fare-bill-total")).toHaveTextContent("₹103")
    unmount()
    fakeServer(bookingRoutes({ "GET /taxi/rides/R1": ride({ status: "cancelled", bill }) }))
    renderAt("/order/rides?ride=R1", RidesHome)
    expect(await screen.findByText("Cancelled")).toBeInTheDocument()
    expect(screen.queryByTestId("fare-bill")).not.toBeInTheDocument()
  })

  it("cancels with a reason", async () => {
    let state = ride()
    const server = fakeServer(bookingRoutes({
      "GET /taxi/rides/R1": () => state,
      "PATCH /taxi/rides/R1/cancel": () => {
        state = ride({ status: "cancelled", liveStatus: "cancelled" })
        return { rideId: "R1", status: "cancelled" }
      },
    }))
    renderAt("/order/rides?ride=R1", RidesHome)
    await userEvent.click(await screen.findByRole("button", { name: "Cancel ride" }))
    await userEvent.click(screen.getByRole("radio", { name: "Changed my plans" }))
    await userEvent.click(screen.getByRole("button", { name: "Yes, cancel" }))
    expect(await screen.findByText("Cancelled")).toBeInTheDocument()
    expect(server.find("PATCH", "/taxi/rides/R1/cancel")[0].body).toEqual({ reason: "Changed my plans" })
    await userEvent.click(screen.getByRole("button", { name: "Book another ride" }))
    expect(screen.getByTestId("url")).toHaveTextContent("")
  })

  it("raises the fare while searching", async () => {
    const server = fakeServer(bookingRoutes({
      "GET /taxi/rides/R1": ride({ pricingNegotiationMode: "user_increment_only", bidStepAmount: 10 }),
      "PATCH /taxi/rides/R1/bids/ceiling": {},
    }))
    renderAt("/order/rides?ride=R1", RidesHome)
    await userEvent.click(await screen.findByRole("button", { name: /Raise fare by ₹10/ }))
    expect(server.find("PATCH", "/taxi/rides/R1/bids/ceiling")[0].body).toEqual({ incrementSteps: 1 })
  })

  it("rates a finished cash ride", async () => {
    let state = ride({ status: "completed", liveStatus: "completed" })
    const server = fakeServer(bookingRoutes({
      "GET /taxi/rides/R1": () => state,
      "PATCH /taxi/rides/R1/feedback": (body) => {
        state = ride({ status: "completed", feedback: { rating: body.rating } })
        return state
      },
    }))
    renderAt("/order/rides?ride=R1", RidesHome)
    await userEvent.click(await screen.findByRole("radio", { name: "4 stars" }))
    await userEvent.type(screen.getByPlaceholderText("Add a comment (optional)"), "Smooth")
    await userEvent.click(screen.getByRole("button", { name: "Submit rating" }))
    expect(await screen.findByText(/You rated this 4★/)).toBeInTheDocument()
    expect(server.find("PATCH", "/taxi/rides/R1/feedback")[0].body).toEqual({ rating: 4, comment: "Smooth" })
  })

  it("pays a finished online ride with Razorpay", async () => {
    let state = ride({ status: "completed", paymentMethod: "online" })
    razorpay.initRazorpayPayment.mockImplementation(async (opts) => opts.handler({ razorpay_order_id: "o1", razorpay_payment_id: "p1", razorpay_signature: "s" }))
    const server = fakeServer(bookingRoutes({
      "GET /taxi/rides/R1": () => state,
      "POST /taxi/rides/R1/complete-payment/razorpay/order": { keyId: "rzp_test", orderId: "o1", amount: 6700, currency: "INR" },
      "POST /taxi/rides/R1/complete-payment/razorpay/verify": () => {
        state = ride({ status: "completed", paymentMethod: "online", driverPaymentCollection: { status: "paid" }, feedback: { rating: 5 } })
        return state
      },
    }))
    renderAt("/order/rides?ride=R1", RidesHome)
    await userEvent.click(await screen.findByRole("button", { name: "Pay ₹67 online" }))
    expect(await screen.findByText(/You rated this 5★/)).toBeInTheDocument()
    expect(razorpay.initRazorpayPayment.mock.calls[0][0]).toMatchObject({ key: "rzp_test", order_id: "o1", amount: 6700 })
    expect(server.find("POST", "/taxi/rides/R1/complete-payment/razorpay/verify")[0].body).toMatchObject({ razorpay_payment_id: "p1", rating: 5 })
  })

  it("shows a load error", async () => {
    fakeServer(bookingRoutes({ "GET /taxi/rides/R1": { status: 403, body: { success: false, message: "Not your ride" } } }))
    renderAt("/order/rides?ride=R1", RidesHome)
    expect(await screen.findByRole("alert")).toHaveTextContent("Not your ride")
  })
})

describe("parcel page", () => {
  const goods = [
    { _id: "G1", name: "Documents", goods_types_for: "Bike,Truck", active: 1, weight_slots: [{ id: "W1", label: "up to 2 kg", price: 0, active: true }, { id: "W2", label: "up to 5 kg", price: 50, active: true }] },
    { _id: "G2", name: "Medicines", active: 0, weight_slots: [] },
  ]
  const parcelRoutes = (over = {}) =>
    bookingRoutes({
      "GET /taxi/users/goods-types": { status: 200, body: { success: true, results: goods } },
      "POST /taxi/users/parcel-photo": { secureUrl: "https://cdn.test/p.jpg" },
      ...over,
    })

  beforeEach(() => {
    signIn({ name: "Sender Sam", phone: "+91 98765 43210" })
    useLocationStore.setState({ lat: 32.11, lng: 76.53, label: "Palampur", address: null })
  })

  it("sends a parcel with goods, weight, contacts and a photo", async () => {
    const server = fakeServer(parcelRoutes({
      "POST /taxi/deliveries": { deliveryId: "D1", rideId: "R9", room: "ride_R9", type: "parcel" },
      "GET /taxi/rides/R9": ride({ rideId: "R9" }),
    }))
    renderAt("/order/parcel", ParcelHome)
    expect(screen.queryByRole("option", { name: "Medicines" })).not.toBeInTheDocument()
    await userEvent.click(screen.getByTestId("parcel-pickup"))
    await userEvent.click(screen.getByTestId("parcel-drop"))
    await userEvent.selectOptions(await screen.findByLabelText("Goods type"), "G1")
    await userEvent.selectOptions(screen.getByLabelText("Weight"), "W2")
    await userEvent.upload(screen.getByLabelText("Parcel photo"), new File(["x"], "box.jpg", { type: "image/jpeg" }))
    expect(await screen.findByAltText("Parcel")).toHaveAttribute("src", "https://cdn.test/p.jpg")
    expect(screen.getByLabelText("Sender phone")).toHaveValue("9876543210")
    await userEvent.type(screen.getByLabelText("Receiver name"), "Riya")
    await userEvent.type(screen.getByLabelText("Receiver phone"), "9123456780")
    await userEvent.click(await screen.findByRole("radio", { name: "Truck" }))
    expect(screen.queryByRole("radio", { name: "Sedan" })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole("radio", { name: "Receiver" }))
    await userEvent.click(screen.getByTestId("book-parcel"))
    expect(await screen.findByText("Finding your driver…")).toBeInTheDocument()
    const [sent] = server.find("POST", "/taxi/deliveries")
    expect(sent.body).toMatchObject({
      vehicleTypeId: "V3",
      paidBy: "receiver",
      paymentMethod: "cash",
      parcel: { category: "Documents", goodsTypeId: "G1", weightSlotId: "W2", weight: "up to 5 kg", photos: ["https://cdn.test/p.jpg"], senderName: "Sender Sam", senderMobile: "9876543210", receiverName: "Riya", receiverMobile: "9123456780" },
    })
    const quote = server.find("POST", "/taxi/rides/quote").at(-1)
    expect(quote.body).toMatchObject({ transport_type: "delivery", goodsTypeId: "G1", weightSlotId: "W2", vehicleTypeIds: ["V1", "V3"] })
    expect(server.find("POST", "/taxi/users/parcel-photo")[0].body.dataUrl).toMatch(/^data:image\/jpeg;base64,/)
  })

  it("checks the receiver before sending", async () => {
    const server = fakeServer(parcelRoutes())
    renderAt("/order/parcel", ParcelHome)
    await userEvent.click(screen.getByTestId("parcel-pickup"))
    await userEvent.click(screen.getByTestId("parcel-drop"))
    await userEvent.selectOptions(await screen.findByLabelText("Goods type"), "G1")
    await userEvent.selectOptions(screen.getByLabelText("Weight"), "W1")
    await userEvent.type(screen.getByLabelText("Receiver phone"), "12345")
    await userEvent.click(screen.getByTestId("book-parcel"))
    expect(screen.getByRole("alert")).toHaveTextContent("Enter the receiver's name and 10-digit phone.")
    expect(server.find("POST", "/taxi/deliveries")).toHaveLength(0)
  })

  it("reopens a live delivery", async () => {
    fakeServer(parcelRoutes({ "GET /taxi/deliveries/active/me": { rideId: "R9", deliveryId: "D1" }, "GET /taxi/rides/R9": ride({ rideId: "R9", status: "completed", feedback: { rating: 5 } }) }))
    renderAt("/order/parcel", ParcelHome)
    expect(await screen.findByText("Trip completed")).toBeInTheDocument()
    await waitFor(() => expect(screen.getByTestId("url")).toHaveTextContent("?ride=R9"))
    expect(screen.getByRole("button", { name: "Send another parcel" })).toBeInTheDocument()
  })
})

describe("zones, scheduling and promos", () => {

  const square = { _id: "Z1", active: true, status: "active", boundary_mode: "polygon", service_location_id: "SL1", coordinates: [{ lat: 32, lng: 76.4 }, { lat: 32, lng: 76.7 }, { lat: 32.3, lng: 76.7 }, { lat: 32.3, lng: 76.4 }] }
  const zoneRoutes = (over = {}) =>
    bookingRoutes({
      "GET /taxi/admin/zones": { results: [square] },
      "GET /taxi/promos/available": [{ _id: "P1", code: "FIRST50", discount_percentage: 50, maximum_discount_amount: 40 }],
      "GET /taxi/rides": (_b, url) => ({ results: url.searchParams.get("category") === "scheduled" ? [ride({ rideId: "R5", scheduledAt: "2099-01-01T10:00:00Z", dropAddress: "Airport" })] : [] }),
      ...over,
    })

  beforeEach(() => {
    signIn()
    useLocationStore.setState({ lat: 32.11, lng: 76.53, label: "Palampur", address: null })
  })

  it("finds the zone and its service location", () => {
    expect(serviceLocationOf(findTaxiZone([square], { lat: 32.11, lng: 76.53 }))).toBe("SL1")
    expect(findTaxiZone([square], { lat: 22.7, lng: 75.8 })).toBeNull()
    expect(findTaxiZone([{ ...square, active: false }], { lat: 32.11, lng: 76.53 })).toBeNull()
    const circle = { _id: "Z2", boundary_mode: "circle", circle_center: { lat: 32.1, lng: 76.5 }, circle_radius_meters: 5000, service_location_id: { _id: "SL2" } }
    expect(serviceLocationOf(findTaxiZone([circle], { lat: 32.11, lng: 76.53 }))).toBe("SL2")
  })

  it("keeps scheduled times between 1 hour and 7 days ahead", () => {
    const now = new Date(2026, 11, 18, 10, 0)
    expect(scheduleError("2026-12-18T10:30", now)).toBe("Book at least 1 hour ahead.")
    expect(scheduleError("2026-12-26T10:30", now)).toBe("You can book up to 7 days ahead.")
    expect(scheduleError("2026-12-19T09:00", now)).toBe("")
  })

  it("applies a promo and schedules the ride with it", async () => {
    const server = fakeServer(zoneRoutes({
      "POST /taxi/promos/validate": (body) => ({ eligible: true, promo: { code: body.code }, breakdown: { fare_before_discount: 75, discount_amount: 37.5, fare_after_discount: 37.5 } }),
      "POST /taxi/rides": { ride: { _id: "R7" } },
      "GET /taxi/rides/R7": ride({ rideId: "R7", scheduledAt: "2099-01-01T10:00:00Z", fare: 37.5 }),
    }))
    renderAt("/order/rides", RidesHome)
    expect(await screen.findByText("Upcoming rides")).toBeInTheDocument()
    expect(screen.getByText("Airport")).toBeInTheDocument()
    await userEvent.click(screen.getByRole("radio", { name: "Schedule" }))
    const time = screen.getByLabelText("Pickup time")
    const later = new Date(Date.now() + 3 * 3600 * 1000)
    const p = (n) => String(n).padStart(2, "0")
    const value = `${later.getFullYear()}-${p(later.getMonth() + 1)}-${p(later.getDate())}T${p(later.getHours())}:${p(later.getMinutes())}`
    await userEvent.clear(time)
    await userEvent.type(time, value)
    await userEvent.click(screen.getByTestId("ride-pickup"))
    await userEvent.click(screen.getByTestId("ride-drop"))
    await userEvent.click(await screen.findByRole("radio", { name: "Sedan" }))
    await userEvent.click(await screen.findByRole("button", { name: /FIRST50/ }))
    expect(await screen.findByTestId("promo-applied")).toHaveTextContent("you save ₹37.50")
    expect(server.find("POST", "/taxi/promos/validate")[0].body).toEqual({ code: "FIRST50", fare: 75, service_location_id: "SL1", transport_type: "taxi" })
    expect(screen.getByTestId("book-ride")).toHaveTextContent("Schedule · ₹37.50")
    await userEvent.click(screen.getByTestId("book-ride"))
    expect(await screen.findByText(/^Scheduled for/)).toBeInTheDocument()
    const [sent] = server.find("POST", "/taxi/rides")
    expect(sent.body).toMatchObject({ service_location_id: "SL1", promo_code: "FIRST50", vehicleTypeId: "V2" })
    expect(new Date(sent.body.scheduledAt).getTime()).toBe(new Date(value).getTime())
    expect(server.find("POST", "/taxi/rides/quote")[0].body.service_location_id).toBe("SL1")
  })

  it("shows why a promo can't be used and drops it when the vehicle changes", async () => {
    let ok = false
    fakeServer(zoneRoutes({ "POST /taxi/promos/validate": () => (ok ? { eligible: true, breakdown: { discount_amount: 10, fare_after_discount: 65 } } : { eligible: false, message: "Minimum trip is ₹100" }) }))
    renderAt("/order/rides", RidesHome)
    await userEvent.click(screen.getByTestId("ride-pickup"))
    await userEvent.click(screen.getByTestId("ride-drop"))
    await userEvent.click(await screen.findByRole("radio", { name: "Sedan" }))
    await userEvent.type(screen.getByLabelText("Promo code"), "big100{Enter}")
    expect(await screen.findByText("Minimum trip is ₹100")).toBeInTheDocument()
    ok = true
    await userEvent.click(screen.getByRole("button", { name: "Apply" }))
    expect(await screen.findByTestId("promo-applied")).toHaveTextContent("BIG100")
    await userEvent.click(screen.getByRole("radio", { name: "Bike" }))
    await waitFor(() => expect(screen.queryByTestId("promo-applied")).not.toBeInTheDocument())
  })

  it("refuses a time too soon", async () => {
    const server = fakeServer(zoneRoutes())
    renderAt("/order/rides", RidesHome)
    await userEvent.click(screen.getByRole("radio", { name: "Schedule" }))
    const soon = new Date(Date.now() + 10 * 60 * 1000)
    const p = (n) => String(n).padStart(2, "0")
    const time = screen.getByLabelText("Pickup time")
    await userEvent.clear(time)
    await userEvent.type(time, `${soon.getFullYear()}-${p(soon.getMonth() + 1)}-${p(soon.getDate())}T${p(soon.getHours())}:${p(soon.getMinutes())}`)
    await userEvent.click(screen.getByTestId("ride-pickup"))
    await userEvent.click(screen.getByTestId("ride-drop"))
    await userEvent.click(await screen.findByRole("radio", { name: "Bike" }))
    await userEvent.click(screen.getByTestId("book-ride"))
    expect(screen.getByRole("alert")).toHaveTextContent("Book at least 1 hour ahead.")
    expect(server.find("POST", "/taxi/rides")).toHaveLength(0)
  })
})
