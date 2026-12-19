import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { fakeServer, signIn } from "../test/server"
import { SLOTS, billFor, bookableDays, canPayNow, canReschedule, isBookable, slotOpen, toServiceAddress } from "./sp"

vi.mock("../components/AddressForm", () => ({ default: () => <div>address form</div> }))
vi.mock("../components/RouteMap", () => ({ default: () => <div /> }))
const razorpay = vi.hoisted(() => ({ initRazorpayPayment: vi.fn() }))
vi.mock("@food/utils/razorpay", () => razorpay)

const { default: ServicesHome } = await import("./ServicesHome")
const { default: CategoryPage } = await import("./CategoryPage")
const { default: BookService } = await import("./BookService")
const { default: BookingDetail } = await import("./BookingDetail")
const { default: Orders } = await import("../account/Orders")

const hex = (c) => c.repeat(24)
const BRAND = hex("b")
const CAT = hex("c")
const service = { id: hex("a"), title: "AC repair", basePrice: 500, gstPercentage: 18, pricingUnit: "visit", categoryId: CAT, brandId: BRAND, brandName: "CoolCare" }
const brandOnly = { id: BRAND, title: "CoolCare", basePrice: 300, brandId: BRAND }
const address = { _id: "A1", label: "Home", street: "12 Bus stand road", city: "Palampur", state: "Himachal Pradesh", zipCode: "176061", isDefault: true, location: { coordinates: [76.53, 32.11] } }
const worker = { _id: "W1", name: "Ravi", phone: "9000000001", rating: 4.5 }

const booking = (over = {}) => ({
  _id: "B1", bookingNumber: "BK1", serviceName: "AC repair", status: "searching", paymentStatus: "pending", paymentMethod: "pay_at_home",
  basePrice: 500, tax: 90, visitingCharges: 0, finalAmount: 590, scheduledDate: "2026-12-25T18:30:00.000Z",
  timeSlot: { start: "10:00 AM", end: "12:00 PM" }, address: { addressLine1: "12 Bus stand road", city: "Palampur" }, ...over,
})

const routes = (over = {}) => ({
  "GET /sp/public/home-data": { categories: [{ id: CAT, title: "Appliances" }, { id: hex("d"), title: "Hidden", showOnHome: false }], homeContent: {} },
  "GET /sp/public/categories": { categories: [{ id: CAT, title: "Appliances" }] },
  "GET /sp/public/services": { services: [service, brandOnly] },
  "GET /sp/public/config": { settings: { visitedCharges: 0, isOnlinePaymentEnabled: true } },
  "GET /sp/users/profile": { user: { wallet: { balance: 0, penalty: 0 } } },
  "GET /food/user/addresses": { addresses: [address] },
  "POST /sp/users/bookings": { _id: "B1" },
  "GET /sp/users/bookings/B1": booking(),
  ...over,
})

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/order/services" element={<ServicesHome />} />
        <Route path="/order/services/c/:id" element={<CategoryPage />} />
        <Route path="/order/services/book" element={<BookService />} />
        <Route path="/order/services/booking/:id" element={<BookingDetail />} />
        <Route path="/order/orders" element={<Orders />} />
        <Route path="/login" element={<p>login page</p>} />
      </Routes>
    </MemoryRouter>,
  )
const bookUrl = `/order/services/book?b=${BRAND}&s=${service.id}`
const pickTime = async (slot = /^10:00 AM/) => {
  await userEvent.click((await screen.findAllByTestId("day"))[2])
  await userEvent.click(screen.getByRole("radio", { name: slot }))
}

beforeEach(() => {
  razorpay.initRazorpayPayment.mockReset()
})

describe("service rules", () => {
  it("prices with GST, the admin's visiting charge and any earlier fee", () => {
    expect(billFor(service, 2, { visiting: 49, penalty: 20 })).toEqual({ items: 1000, tax: 180, visitingCharges: 49, penalty: 20, total: 1249 })
  })
  it("leaves out rows the server can't book", () => {
    expect([service, brandOnly, { ...service, id: "x-1" }].filter(isBookable)).toEqual([service])
  })
  it("closes windows that have started, and today once the last one has", () => {
    const now = new Date(2026, 11, 19, 10, 30)
    expect(SLOTS.filter((s) => slotOpen(now, s, now)).map((s) => s[0])).toEqual(["12:00 PM", "02:00 PM", "04:00 PM", "06:00 PM"])
    expect(bookableDays(now)).toHaveLength(14)
    expect(bookableDays(new Date(2026, 11, 19, 19))[0].getDate()).toBe(20)
  })
  it("maps a saved address with its pin", () => {
    expect(toServiceAddress(address)).toMatchObject({ type: "home", addressLine1: "12 Bus stand road", pincode: "176061", lat: 32.11, lng: 76.53 })
  })
  it("does not move a confirmed booking, which the server would strand", () => {
    expect(["searching", "confirmed", "accepted", "journey_started"].map((status) => canReschedule({ status }))).toEqual([true, false, true, false])
  })
  it("only takes money once someone has the job", () => {
    expect(canPayNow(booking({ paymentMethod: "razorpay" }))).toBe(false)
    expect(canPayNow(booking({ paymentMethod: "razorpay", status: "confirmed" }))).toBe(false)
    expect(canPayNow(booking({ paymentMethod: "razorpay", status: "no_vendors" }))).toBe(false)
    expect(canPayNow(booking({ paymentMethod: "razorpay", status: "accepted", workerId: worker }))).toBe(true)
    expect(canPayNow(booking({ status: "accepted", workerId: worker }))).toBe(false)
    expect(canPayNow(booking({ status: "work_done", workerId: worker }))).toBe(true)
    expect(canPayNow(booking({ status: "work_done", paymentStatus: "success" }))).toBe(false)
  })
})

describe("browsing", () => {
  it("opens a category, hiding what can't be booked", async () => {
    const server = fakeServer(routes())
    renderAt("/order/services")
    expect(await screen.findAllByTestId("category")).toHaveLength(1)
    await userEvent.click(screen.getByText("Appliances"))
    expect(await screen.findAllByTestId("service-row")).toHaveLength(1)
    expect(screen.getByRole("heading", { name: "CoolCare" })).toBeInTheDocument()
    expect(server.find("GET", "/sp/public/services")[0].query).toEqual({ categoryId: CAT })
  })
  it("searches inside names", async () => {
    fakeServer(routes())
    renderAt("/order/services")
    await userEvent.type(await screen.findByPlaceholderText("Search a service"), "repair")
    expect(await screen.findByTestId("service-row")).toHaveTextContent("AC repair")
  })
  it("says so when nothing is set up", async () => {
    fakeServer(routes({ "GET /sp/public/home-data": { categories: [], homeContent: { banners: [] } } }))
    renderAt("/order/services")
    expect(await screen.findByText("Home services are coming soon")).toBeInTheDocument()
    expect(screen.queryByPlaceholderText("Search a service")).toBeNull()
  })
})

describe("booking", () => {
  it("sends a signed-out visitor to sign in", async () => {
    fakeServer(routes())
    renderAt(bookUrl)
    await userEvent.click(await screen.findByTestId("book-service"))
    expect(await screen.findByText("login page")).toBeInTheDocument()
  })
  it("books with the bill shown, then follows the booking", async () => {
    signIn()
    const server = fakeServer(routes({ "GET /sp/users/profile": { user: { wallet: { penalty: 49 } } } }))
    renderAt(bookUrl)
    await userEvent.click(await screen.findByRole("button", { name: "Add one more AC repair" }))
    await screen.findByText(/12 Bus stand road/)
    await waitFor(() => expect(screen.getByTestId("total")).toHaveTextContent("₹1,229"))
    await userEvent.click(screen.getByTestId("book-service"))
    expect(await screen.findByRole("alert")).toHaveTextContent("Pick a day")
    await pickTime()
    await userEvent.click(screen.getByTestId("book-service"))
    expect(await screen.findByText("Finding a professional")).toBeInTheDocument()
    const sent = server.find("POST", "/sp/users/bookings")
    expect(sent).toHaveLength(1)
    expect(sent[0].body).toMatchObject({
      serviceId: service.id, amount: 1229, basePrice: 1000, tax: 180, visitingCharges: 0, discount: 0, paymentMethod: "pay_at_home",
      scheduledTime: "10:00 AM", timeSlot: { start: "10:00 AM", end: "12:00 PM" },
      address: { addressLine1: "12 Bus stand road", pincode: "176061", lat: 32.11 }, bookedItems: [{ serviceId: service.id, quantity: 2 }],
    })
  })
  it("asks for a missing pincode and shows the server's refusal", async () => {
    signIn()
    const server = fakeServer(routes({
      "GET /food/user/addresses": { addresses: [{ ...address, zipCode: "" }] },
      "POST /sp/users/bookings": { status: 409, body: { success: false, message: "Your pending cancellation fee changed while booking. Please try again." } },
    }))
    renderAt(bookUrl)
    const pin = await screen.findByLabelText("Pincode")
    await pickTime()
    await userEvent.click(screen.getByTestId("book-service"))
    expect(await screen.findByRole("alert")).toHaveTextContent("6-digit pincode")
    await userEvent.type(pin, "176061")
    await userEvent.click(screen.getByTestId("book-service"))
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("cancellation fee changed"))
    expect(server.find("POST", "/sp/users/bookings")[0].body.address.pincode).toBe("176061")
  })
  it("hides online payment when the admin turns it off", async () => {
    fakeServer(routes({ "GET /sp/public/config": { settings: { isOnlinePaymentEnabled: false } } }))
    renderAt(bookUrl)
    expect(await screen.findByText("Pay after service")).toBeInTheDocument()
    expect(screen.queryByText("Pay online")).toBeNull()
  })
})

describe("following a booking", () => {
  const open = (b, over = {}) => {
    signIn()
    const server = fakeServer(routes({ "GET /sp/users/bookings/B1": () => b, ...over }))
    renderAt("/order/services/booking/B1")
    return server
  }
  it("shows who is coming and the door code", async () => {
    open(booking({ status: "journey_started", workerId: worker, visitOtp: "4821" }))
    expect(await screen.findByText("Ravi")).toBeInTheDocument()
    expect(screen.getByText("4821")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: /Call/ })).toHaveAttribute("href", "tel:9000000001")
    expect(screen.queryByText("Change day or time")).toBeNull()
  })
  it("doesn't take payment while searching", async () => {
    open(booking({ paymentMethod: "razorpay" }))
    expect(await screen.findByText(/pay online as soon as a professional accepts/)).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /^Pay/ })).toBeNull()
  })
  it("pays online in paise and confirms with the server", async () => {
    const b = booking({ status: "accepted", paymentMethod: "razorpay", workerId: worker })
    const server = open(b, {
      "POST /sp/payments/create-order": { orderId: "order_1", amount: 590, key: "rzp" },
      "POST /sp/payments/verify": () => { b.paymentStatus = "success"; return {} },
    })
    razorpay.initRazorpayPayment.mockImplementation(async (o) => o.handler({ razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: "sig" }))
    await userEvent.click(await screen.findByRole("button", { name: "Pay ₹590 online" }))
    expect(await screen.findByText("Paid")).toBeInTheDocument()
    expect(razorpay.initRazorpayPayment.mock.calls[0][0]).toMatchObject({ amount: 59000, order_id: "order_1" })
    expect(server.find("POST", "/sp/payments/verify")[0].body).toEqual({ razorpay_order_id: "order_1", razorpay_payment_id: "pay_1", razorpay_signature: "sig" })
  })
  it("cancels with a reason", async () => {
    const b = booking()
    const server = open(b, { "POST /sp/users/bookings/B1/cancel": () => { b.status = "cancelled"; return {} } })
    await userEvent.click(await screen.findByRole("button", { name: "Cancel booking" }))
    await userEvent.click(await screen.findByLabelText("Booked by mistake"))
    await userEvent.click(screen.getByRole("button", { name: "Yes, cancel" }))
    expect(await screen.findByText("Cancelled")).toBeInTheDocument()
    expect(server.find("POST", "/sp/users/bookings/B1/cancel")[0].body).toEqual({ cancellationReason: "Booked by mistake" })
  })
  it("moves the booking", async () => {
    const server = open(booking(), { "PUT /sp/users/bookings/B1/reschedule": {} })
    await userEvent.click(await screen.findByRole("button", { name: "Change day or time" }))
    await pickTime(/04:00 PM – 06:00 PM/)
    await userEvent.click(screen.getByRole("button", { name: "Move booking" }))
    expect(await screen.findByText("Your booking has been moved.")).toBeInTheDocument()
    expect(server.find("PUT", "/sp/users/bookings/B1/reschedule")[0].body).toMatchObject({ scheduledTime: "04:00 PM", timeSlot: { start: "04:00 PM", end: "06:00 PM" } })
  })
  it("rates finished work", async () => {
    const b = booking({ status: "completed", paymentStatus: "success" })
    const server = open(b, { "POST /sp/users/bookings/B1/review": () => { b.rating = 4; return {} } })
    await userEvent.click(await screen.findByRole("radio", { name: "4 stars" }))
    await userEvent.click(screen.getByRole("button", { name: "Submit rating" }))
    expect(await screen.findByText("You rated this 4★.")).toBeInTheDocument()
    expect(server.find("POST", "/sp/users/bookings/B1/review")[0].body).toEqual({ rating: 4 })
  })
  it("lists bookings in My orders", async () => {
    signIn()
    fakeServer(routes({ "GET /sp/users/bookings": [booking({ status: "assigned", workerId: worker })] }))
    renderAt("/order/orders?m=services")
    const row = await screen.findByTestId("order-row")
    expect(within(row).getByText("Professional assigned")).toBeInTheDocument()
    expect(row).toHaveTextContent("Ravi")
    expect(row).toHaveAttribute("href", "/order/services/booking/B1")
    expect(screen.queryByText("Show older orders")).toBeNull()
  })
})
