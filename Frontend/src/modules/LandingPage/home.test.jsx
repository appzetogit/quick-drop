import { beforeEach, describe, expect, it, vi } from "vitest"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { fakeServer } from "../WebShop/test/server"
import { DEFAULT_HOME, SERVICE_TARGETS, withDefaults } from "./content/defaults"

const admin = vi.hoisted(() => ({
  getWebsiteHome: vi.fn(), saveWebsiteHomeDraft: vi.fn(), publishWebsiteHome: vi.fn(),
  discardWebsiteHomeDraft: vi.fn(), restoreWebsiteHome: vi.fn(), uploadWebsiteHomeImage: vi.fn(),
}))
vi.mock("@food/api", () => ({ adminAPI: admin }))
const { default: LandingPage } = await import("./LandingPage")
const { default: WebsiteHome, move, setAt } = await import("../Food/pages/admin/master/WebsiteHome")

const ALL_ON = { services: ["food", "quick", "medical", "taxi"].map((key) => ({ key, visible: true })) }
const server = (content = null, services = ALL_ON, video = "") => fakeServer({
  "GET /platform/website-home": { content },
  "GET /platform/app-services": services,
  "GET /taxi/common/landing-page/settings": { demo_video: { url: video } },
})
const show = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>)
const page = (over) => withDefaults({ ...structuredClone(DEFAULT_HOME), ...over })

beforeEach(() => {
  window.scrollTo = () => {}
  vi.clearAllMocks()
  localStorage.clear()
})

describe("home page", () => {
  it("shows the built-in page, each live service opening its own page", async () => {
    server()
    show(<LandingPage />)
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("Need it? Quick Drop it.")
    const dock = within(screen.getByRole("navigation", { name: "Choose a service" }))
    expect(dock.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/order/food", "/order/daily-needs", "/order/medical", "/order/rides", "/order/parcel"])
  })

  it("never shows the old names, places or empty links", async () => {
    server()
    const { container } = show(<LandingPage />)
    await screen.findByRole("heading", { level: 1 })
    expect(container.textContent).not.toMatch(/K9|Siliguri|24\/7|15\+|insured|App Store|Home services/i)
    for (const a of container.querySelectorAll("a")) expect(a.getAttribute("href")).toMatch(/^(\/|#|https:|tel:|mailto:)/)
    expect(screen.queryByText("Follow")).toBeNull()
  })

  it("hides a service that is off in App Services", async () => {
    server(null, { services: [{ key: "food", visible: true }, { key: "quick", visible: false }, { key: "medical", visible: true }, { key: "taxi", visible: false }] })
    show(<LandingPage />)
    await screen.findByRole("heading", { level: 1 })
    expect(screen.queryAllByText("Daily needs")).toHaveLength(0)
    expect(screen.queryAllByText("Parcel")).toHaveLength(0)
    expect(screen.getAllByText("Medical").length).toBeGreaterThan(0)
  })

  it("shows what the admin published: address, links, order, hidden sections", async () => {
    server(page({
      contact: { ...DEFAULT_HOME.contact, address: "Main Bazaar\nPalampur", map_url: "https://maps.app.goo.gl/x", whatsapp: "+91 98765 43210" },
      links: { ...DEFAULT_HOME.links, app_store: "https://apps.apple.com/app/id1", instagram: "https://instagram.com/q" },
      sections: [{ id: "faq", visible: true }, { id: "services", visible: true }, { id: "how", visible: false }, { id: "app", visible: true }],
    }))
    const { container } = show(<LandingPage />)
    expect((await screen.findByText(/Main Bazaar/)).closest("a")).toHaveAttribute("href", "https://maps.app.goo.gl/x")
    expect(screen.getByText(/WhatsApp/).closest("a")).toHaveAttribute("href", "https://wa.me/919876543210")
    expect(screen.getByText("Instagram")).toBeInTheDocument()
    expect(screen.getByText("Download on the App Store")).toBeInTheDocument()
    expect([...container.querySelectorAll("main > section[id]")].map((s) => s.id)).toEqual(["faq", "services", "app"])
    expect(screen.queryByText("How it works")).toBeNull()
  })

  it("still shows the page when the server is down", async () => {
    fakeServer({})
    show(<LandingPage />)
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument()
  })

  it("shows the video only when there is one", async () => {
    server(null, ALL_ON, "https://x/y.mp4")
    show(<LandingPage />)
    expect(await screen.findByRole("button", { name: "Play the video" })).toBeInTheDocument()
  })

  it("has a target for every service in the content", () => {
    expect(DEFAULT_HOME.services.items.map((s) => s.key).sort()).toEqual(Object.keys(SERVICE_TARGETS).sort())
  })
})

describe("Website Home Page editor", () => {
  const reply = (over = {}) => ({ data: { data: { published: null, draft: null, canGoBack: false, ...over } } })
  beforeEach(() => {
    vi.spyOn(window, "confirm").mockReturnValue(true)
    admin.getWebsiteHome.mockResolvedValue(reply())
    admin.saveWebsiteHomeDraft.mockImplementation(async (draft) => reply({ draft, draftAt: new Date().toISOString() }))
    admin.publishWebsiteHome.mockImplementation(async (published) => reply({ published, publishedAt: new Date().toISOString(), canGoBack: true }))
  })

  it("edits the address and publishes it", async () => {
    show(<WebsiteHome />)
    const publish = await screen.findByRole("button", { name: "Publish" })
    expect(publish).toBeDisabled()
    await userEvent.type(screen.getByLabelText("Address"), "Main Bazaar")
    expect(screen.getByText("You have changes that are not saved.")).toBeInTheDocument()
    await userEvent.click(publish)
    await waitFor(() => expect(admin.publishWebsiteHome).toHaveBeenCalled())
    expect(admin.publishWebsiteHome.mock.calls[0][0].contact.address).toBe("Main Bazaar")
    expect(await screen.findByText(/On the website since/)).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Go back" })).toBeInTheDocument()
  })

  it("hides and reorders sections, and saves a draft", async () => {
    show(<WebsiteHome />)
    await userEvent.click(await screen.findByRole("switch", { name: "Show FAQ" }))
    await userEvent.click(screen.getByRole("button", { name: "Move How it works up" }))
    await userEvent.click(screen.getByRole("button", { name: "Save draft" }))
    await waitFor(() => expect(admin.saveWebsiteHomeDraft).toHaveBeenCalled())
    const { sections } = admin.saveWebsiteHomeDraft.mock.calls[0][0]
    expect(sections[0].id).toBe("how")
    expect(sections.find((s) => s.id === "faq").visible).toBe(false)
    expect(await screen.findByText(/Showing your draft/)).toBeInTheDocument()
  })

  it("keeps the edits when the server refuses them", async () => {
    admin.publishWebsiteHome.mockRejectedValue({ response: { data: { message: "Map link: use a link" } } })
    show(<WebsiteHome />)
    await userEvent.type(await screen.findByLabelText(/^Map link/), "abc")
    await userEvent.click(screen.getByRole("button", { name: "Publish" }))
    await waitFor(() => expect(admin.publishWebsiteHome).toHaveBeenCalled())
    expect(screen.getByLabelText(/^Map link/)).toHaveValue("abc")
  })

  it("opens every panel", async () => {
    show(<WebsiteHome />)
    for (const name of ["App and social links", "Top of the page", "Services", "How it works", "One account", "Video", "Earn with us", "Get the app", "FAQ", "Name, logo and Google result"]) {
      const button = await screen.findByRole("button", { name: new RegExp(`^${name}`) })
      await userEvent.click(button)
      expect(button).toHaveAttribute("aria-expanded", "true")
    }
  })

  it("changes one value without touching the rest", () => {
    const a = { x: { y: [1, 2] }, z: {} }
    const b = setAt(a, ["x", "y", 1], 9)
    expect(b).toEqual({ x: { y: [1, 9] }, z: {} })
    expect(a.x.y[1]).toBe(2)
    expect(b.z).toBe(a.z)
    expect(move([1, 2, 3], 2, 0)).toEqual([3, 1, 2])
  })
})
