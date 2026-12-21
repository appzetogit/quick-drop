import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"

const api = vi.hoisted(() => ({ sendUnifiedOTP: vi.fn(), verifyUnifiedOTP: vi.fn(), saveLoginFcmToken: vi.fn() }))
const push = vi.hoisted(() => ({ getToken: vi.fn(), initializeApp: vi.fn(() => ({})) }))
const auth = vi.hoisted(() => ({ setUnifiedAuthData: vi.fn(), isUnifiedAuthenticated: () => false }))
const runtime = vi.hoisted(() => ({ values: {} }))
vi.mock("@food/api", () => ({ default: { patch: vi.fn() }, authAPI: api }))
vi.mock("@food/utils/auth", () => auth)
vi.mock("../../Taxi/shared/context/SettingsContext", () => ({ useSettings: () => ({ activeLogo: "" }) }))
vi.mock("firebase/app", () => ({ getApps: () => [], initializeApp: push.initializeApp }))
vi.mock("firebase/messaging", () => ({ getMessaging: () => ({}), isSupported: async () => true, getToken: push.getToken }))
vi.mock("../../../config/runtimeEnv", () => ({
  loadRuntimeEnv: async () => {},
  env: (k) => runtime.values[k] || "",
  firebaseConfigFromEnv: () => ({ apiKey: runtime.values.key || "", authDomain: "a", projectId: "p", storageBucket: "s", messagingSenderId: "1", appId: "x", databaseURL: "", measurementId: "" }),
}))

const { default: Login } = await import("./Login")
const TOKEN = "t".repeat(40)

const signIn = async () => {
  const { container } = render(
    <MemoryRouter initialEntries={[{ pathname: "/login", state: { from: { pathname: "/order/food/checkout" } } }]}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/order/food/checkout" element={<p>checkout page</p>} />
      </Routes>
    </MemoryRouter>,
  )
  await userEvent.type(container.querySelector("input"), "9999999999")
  await userEvent.click(container.querySelector('button[type="submit"]'))
  await screen.findByText("Verify & Login")
  const boxes = container.querySelectorAll("input")
  await userEvent.click(boxes[0])
  await userEvent.keyboard("4821")
  await userEvent.click(screen.getByText("Verify & Login"))
}
const permission = (value, answer = value) => {
  vi.stubGlobal("Notification", { permission: value, requestPermission: vi.fn(async () => answer) })
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register: vi.fn(async () => ({})) } })
}

describe("customer sign-in", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    runtime.values = { key: "k", VITE_FIREBASE_VAPID_KEY: "v" }
    api.sendUnifiedOTP.mockResolvedValue({ data: {} })
    api.verifyUnifiedOTP.mockResolvedValue({ data: { data: { accessToken: "a", refreshToken: "r", user: { name: "Asha" } } } })
    api.saveLoginFcmToken.mockResolvedValue({})
    push.getToken.mockResolvedValue(TOKEN)
  })

  it("signs in when push is not configured", async () => {
    runtime.values = {}
    permission("granted")
    await signIn()
    expect(await screen.findByText("checkout page")).toBeInTheDocument()
    expect(auth.setUnifiedAuthData).toHaveBeenCalled()
    expect(api.saveLoginFcmToken).not.toHaveBeenCalled()
  })

  it("signs in when the customer says no to notifications", async () => {
    permission("default", "denied")
    await signIn()
    expect(await screen.findByText("checkout page")).toBeInTheDocument()
    expect(api.saveLoginFcmToken).not.toHaveBeenCalled()
  })

  it("does not wait for the notification question to be answered", async () => {
    permission("default")
    Notification.requestPermission.mockReturnValue(new Promise(() => {}))
    await signIn()
    expect(await screen.findByText("checkout page")).toBeInTheDocument()
  })

  it("saves the push token with the server's settings once signed in", async () => {
    permission("granted")
    await signIn()
    await waitFor(() => expect(api.saveLoginFcmToken).toHaveBeenCalledWith(TOKEN, "web"))
    expect(push.initializeApp.mock.calls[0][0]).toMatchObject({ apiKey: "k", projectId: "p" })
    expect(push.getToken.mock.calls[0][1]).toMatchObject({ vapidKey: "v" })
  })

  it("stays on the page when the code is wrong", async () => {
    permission("granted")
    api.verifyUnifiedOTP.mockRejectedValue({ response: { status: 401, data: { message: "Invalid OTP" } } })
    await signIn()
    await waitFor(() => expect(api.verifyUnifiedOTP).toHaveBeenCalled())
    expect(screen.queryByText("checkout page")).not.toBeInTheDocument()
    expect(auth.setUnifiedAuthData).not.toHaveBeenCalled()
  })
})
