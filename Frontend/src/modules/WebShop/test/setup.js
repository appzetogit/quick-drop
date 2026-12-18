import "@testing-library/jest-dom/vitest"
import { afterEach, vi } from "vitest"
import { cleanup } from "@testing-library/react"

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

// jsdom lacks these; the shop only uses them for smooth scrolling and layout.
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || function scrollIntoView() {}
window.scrollTo = window.scrollTo || (() => {})
if (!window.matchMedia) {
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
}
