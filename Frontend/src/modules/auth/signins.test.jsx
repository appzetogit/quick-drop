import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"

const restaurant = vi.hoisted(() => ({ webLoginRequestOtp: vi.fn(), webLoginVerifyOtp: vi.fn(), webLoginResendOtp: vi.fn(), sendOTP: vi.fn(), verifyOTP: vi.fn() }))
const admin = vi.hoisted(() => ({ login: vi.fn(), requestForgotPasswordOtp: vi.fn(), resetPasswordWithOtp: vi.fn() }))
const session = vi.hoisted(() => ({ clearModuleAuth: vi.fn(), setAuthData: vi.fn(), setRestaurantPendingPhone: vi.fn() }))
const partner = vi.hoisted(() => ({ webLoginRequestOtp: vi.fn(), webLoginVerifyOtp: vi.fn(), requestOtp: vi.fn(), verifyOtp: vi.fn(), openSellerDashboard: vi.fn() }))
const get = vi.hoisted(() => vi.fn())
vi.mock("react-hot-toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@food/api", () => ({ default: { get }, restaurantAPI: restaurant, adminAPI: admin }))
vi.mock("@food/api/config", () => ({ API_BASE_URL: "", API_ENDPOINTS: { ADMIN: {} } }))
vi.mock("@food/utils/auth", () => session)
vi.mock("@food/utils/sellerApp", () => ({ isSellerApp: () => false, SELLER_APP_READY_EVENT: "ready", WEB_USE_PASSWORD_MESSAGE: "Use your password" }))
vi.mock("@food/utils/onboardingUtils", () => ({ checkOnboardingStatus: async () => null, isRestaurantOnboardingComplete: () => true }))
vi.mock("../partner/partnerApi", () => ({
  PARTNER_TYPES: { store: { label: "Store", blurb: "b" }, medical: { label: "Medical store", blurb: "b" } },
  partnerApi: partner,
  partnerSession: { clear: vi.fn(), set: vi.fn() },
  errorMessage: (e, d) => e?.response?.data?.message || d,
  openSellerDashboard: partner.openSellerDashboard,
}))

const { default: RestaurantLogin } = await import("../Food/pages/restaurant/auth/Login")
const { default: RestaurantOTP } = await import("../Food/pages/restaurant/auth/OTP")
const { default: RestaurantSignup } = await import("../Food/pages/restaurant/auth/Signup")
const { default: AdminLogin } = await import("../Food/pages/admin/auth/AdminLogin")
const { default: AdminForgot } = await import("../Food/pages/admin/auth/AdminForgotPassword")
const { default: PartnerLogin } = await import("../partner/pages/PartnerLogin")
const { default: Support } = await import("./pages/HelpSupportPage")
const { default: Terms } = await import("./pages/TermsPage")
const { default: CompanyPage, readPage } = await import("./pages/CompanyPage")

const Where = () => <output>{useLocation().pathname}</output>
const open = (path) => render(
  <MemoryRouter initialEntries={[path]}>
    <Where />
    <Routes>
      <Route path="/food/restaurant/login" element={<RestaurantLogin />} />
      <Route path="/food/restaurant/otp" element={<RestaurantOTP />} />
      <Route path="/food/restaurant/signup" element={<RestaurantSignup />} />
      <Route path="/admin/login" element={<AdminLogin />} />
      <Route path="/admin/forgot-password" element={<AdminForgot />} />
      <Route path="/partner/login/:type" element={<PartnerLogin />} />
      <Route path="/partner/register/:type" element={<PartnerLogin mode="register" />} />
      <Route path="/support" element={<Support />} />
      <Route path="/terms" element={<Terms />} />
      <Route path="/careers" element={<CompanyPage page="careers" />} />
      <Route path="/about" element={<CompanyPage page="about" />} />
      <Route path="*" element={null} />
    </Routes>
  </MemoryRouter>,
)
const type = (label, text) => userEvent.type(screen.getByLabelText(label), text)
const press = (name) => userEvent.click(screen.getByRole("button", { name }))
const at = (path) => waitFor(() => expect(screen.getAllByRole("status", { hidden: true })[0]).toHaveTextContent(path), { timeout: 2500 })

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  localStorage.clear()
})

describe("restaurant sign-in", () => {
  it("goes from email and password, to one check of the code, to the dashboard", async () => {
    restaurant.webLoginRequestOtp.mockResolvedValue({ data: { data: { ticket: "t1", maskedPhone: "******1234" } } })
    restaurant.webLoginVerifyOtp.mockResolvedValue({ data: { data: { accessToken: "a", refreshToken: "r", user: { id: 1 } } } })
    open("/food/restaurant/login")
    await type("Email", "Cook@Example.com")
    await type("Password", "secret1")
    await press("Continue")
    expect(restaurant.webLoginRequestOtp).toHaveBeenCalledWith("cook@example.com", "secret1")
    expect(await screen.findByText(/\*{6}1234/)).toBeInTheDocument()
    await type("Code", "4821")
    await at("/food/restaurant")
    expect(restaurant.webLoginVerifyOtp).toHaveBeenCalledTimes(1)
    expect(restaurant.webLoginVerifyOtp).toHaveBeenCalledWith("t1", "cook@example.com", "4821")
    expect(session.setAuthData).toHaveBeenCalledWith("restaurant", "a", { id: 1 }, "r")
  })

  it("lets a wrong code be typed again", async () => {
    sessionStorage.setItem("restaurantAuthData", JSON.stringify({ method: "phone", phone: "+91 9876543210" }))
    restaurant.verifyOTP.mockRejectedValue({ response: { data: { message: "Wrong code" } } })
    open("/food/restaurant/otp")
    await type("Code", "1111")
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong code")
    expect(screen.getByLabelText("Code")).toHaveValue("")
    await type("Code", "2222")
    await waitFor(() => expect(restaurant.verifyOTP).toHaveBeenCalledTimes(2))
    expect(restaurant.verifyOTP.mock.calls[1]).toEqual(["+91 9876543210", "2222", "login", null, null])
  })

  it("shows why an application was refused and opens it again", async () => {
    sessionStorage.setItem("restaurantAuthData", JSON.stringify({ method: "phone", phone: "+91 9876543210" }))
    restaurant.verifyOTP.mockResolvedValue({ data: { data: { pendingApproval: true, isRejected: true, message: "Please fix this", rejectionReason: "Photo is blurred", phone: "9876543210", restaurant: { restaurantName: "Asha Kitchen" } } } })
    open("/food/restaurant/otp")
    await type("Code", "4821")
    expect(await screen.findByText("Photo is blurred")).toBeInTheDocument()
    await press("Fix and apply again")
    await at("/food/restaurant/onboarding")
    expect(JSON.parse(localStorage.getItem("restaurant_onboarding_data")).step1.restaurantName).toBe("Asha Kitchen")
  })

  it("registers a new restaurant with its name and number", async () => {
    restaurant.sendOTP.mockResolvedValue({})
    open("/food/restaurant/signup")
    await type("Restaurant name", "Asha Kitchen")
    await type("Owner's mobile number", "9876543210")
    await press("Send code")
    await at("/food/restaurant/otp")
    expect(restaurant.sendOTP).toHaveBeenCalledWith("+91 9876543210", "register")
  })
})

describe("store sign-in", () => {
  it("signs in with email, password and code", async () => {
    partner.webLoginRequestOtp.mockResolvedValue({ ticket: "t", maskedPhone: "***99" })
    partner.webLoginVerifyOtp.mockResolvedValue({ session: { accessToken: "a" } })
    open("/partner/login/store")
    await type("Email", "shop@example.com")
    await type("Password", "secret1")
    await press("Continue")
    await type("Code", "4821")
    await press("Continue")
    await waitFor(() => expect(partner.openSellerDashboard).toHaveBeenCalled())
    expect(partner.webLoginVerifyOtp).toHaveBeenCalledWith("t", "shop@example.com", "4821", "store")
  })

  it("registers a store by phone", async () => {
    partner.requestOtp.mockResolvedValue({})
    open("/partner/register/store")
    await type("Mobile number", "9876543210")
    await press("Send code")
    expect(partner.requestOtp).toHaveBeenCalledWith("9876543210", "store", "register")
    expect(await screen.findByLabelText("Code")).toBeInTheDocument()
  })
})

describe("admin sign-in", () => {
  it("signs in, and says why when it cannot", async () => {
    admin.login.mockRejectedValueOnce({ response: { data: { message: "Wrong password" } } })
    admin.login.mockResolvedValueOnce({ data: { data: { accessToken: "a", refreshToken: "r", user: { id: 1 } } } })
    open("/admin/login")
    await type("Email", "boss@example.com")
    await type("Password", "secret1")
    await press("Sign in")
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong password")
    await press("Sign in")
    await at("/admin/food")
    expect(session.setAuthData).toHaveBeenCalledWith("admin", "a", { id: 1 }, "r")
  })

  it("resets a password with the emailed code", async () => {
    admin.requestForgotPasswordOtp.mockResolvedValue({})
    admin.resetPasswordWithOtp.mockResolvedValue({})
    open("/admin/forgot-password")
    await type("Email", "boss@example.com")
    await press("Send code")
    await userEvent.type(await screen.findByLabelText("Code"), "482113")
    await press("Continue")
    await type("New password", "newpass1")
    await type("Type it again", "newpass1")
    await press("Save new password")
    await at("/admin/login")
    expect(admin.resetPasswordWithOtp).toHaveBeenCalledWith("boss@example.com", "482113", "newpass1")
    expect(await screen.findByText(/password reset successfully/i)).toBeInTheDocument()
  })
})

describe("support and policies", () => {
  it("shows the site's own contact details when nothing is saved", async () => {
    get.mockResolvedValue({ data: { success: true, data: null } })
    open("/support")
    expect(await screen.findByText("How can I pay?")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "+91 8091970707" })).toHaveAttribute("href", "tel:+918091970707")
    expect(screen.queryByText(/99999 88888/)).not.toBeInTheDocument()
    await type("Search", "prescription")
    expect(screen.queryByText("How can I pay?")).not.toBeInTheDocument()
  })

  it("shows the saved policy under one page heading", async () => {
    get.mockResolvedValue({ data: { success: true, data: { content: "<h1>Our terms</h1><p>Text</p>" } } })
    open("/terms")
    expect(await screen.findByRole("heading", { level: 2, name: "Our terms" })).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  })
})

describe("company pages", () => {
  const serve = (pages) => vi.stubGlobal("fetch", vi.fn(async (url) => ({
    ok: true,
    json: async () => ({ data: String(url).includes("landing-page/settings") ? { pages } : String(url).includes("app-services") ? { services: [{ key: "medical", visible: false }] } : { content: null } }),
  })))

  it("shows the admin's text, with its heading as the page's own", async () => {
    serve({ careers: "<h1>Join us</h1><p>Cook wanted</p>" })
    open("/careers")
    expect(await screen.findByText("Cook wanted")).toBeInTheDocument()
    expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual(["Join us"])
  })

  it("lists no jobs of its own when nothing is saved", async () => {
    serve({ careers: "" })
    open("/careers")
    expect(await screen.findByText(/none listed right now/i)).toBeInTheDocument()
    expect(screen.queryByText(/developer|engineer|siliguri/i)).not.toBeInTheDocument()
  })

  it("shows only services that are on", async () => {
    serve({})
    open("/about")
    const list = await screen.findByRole("navigation", { name: "Choose a service" })
    await waitFor(() => expect(list).not.toHaveTextContent("Medical"))
    expect(list).toHaveTextContent("Food")
  })

  it("reads text that was saved escaped", () => {
    expect(readPage("&lt;h1&gt;Hi&lt;/h1&gt;&lt;p&gt;There&lt;/p&gt;", { title: "x", html: "y" })).toEqual({ title: "Hi", html: "<p>There</p>" })
    expect(readPage("<p> </p>", { title: "x", html: "y" })).toEqual({ title: "x", html: "y" })
  })
})
