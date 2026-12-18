import { Bike, Package, Pill, ShoppingBasket, UtensilsCrossed, Wrench } from "lucide-react"

/**
 * The shop's modules, in the app's tab order, with the app's colours
 * (design_system/tokens/module_accent.dart and module_theme_config.dart).
 *
 * `service` is the key /platform/app-services reports for that module, so a tab
 * can say "not available here" exactly as the app does. `ready` marks the ones the
 * website already serves; the rest point to the app until they are built.
 */
export const MODULES = [
  {
    key: "food", label: "Food", path: "/order/food", icon: UtensilsCrossed, service: "food", ready: true,
    accent: "#FF7A00", accentInk: "#9A3F00", soft: "#FFF1E4", heroFrom: "#013B24", heroTo: "#025434", tagline: "Restaurants near you, delivered hot",
  },
  {
    key: "dailyneeds", label: "Daily needs", path: "/order/daily-needs", icon: ShoppingBasket, service: "quick", ready: false,
    accent: "#069291", accentInk: "#035756", soft: "#E6F5F5", heroFrom: "#033D3C", heroTo: "#04524F", tagline: "Groceries and essentials in minutes",
  },
  {
    key: "medical", label: "Medical", path: "/order/medical", icon: Pill, service: "medical", ready: false,
    accent: "#069291", accentInk: "#035756", soft: "#E6F5F5", heroFrom: "#033D3C", heroTo: "#04524F", tagline: "Medicines from pharmacies near you",
  },
  {
    key: "rides", label: "Rides", path: "/order/rides", icon: Bike, service: "taxi", ready: false,
    accent: "#FF5C2B", accentInk: "#9C2D0A", soft: "#FFF3EC", heroFrom: "#8A2B00", heroTo: "#AA3700", tagline: "Bikes, autos and cabs on demand",
  },
  {
    key: "parcel", label: "Parcel", path: "/order/parcel", icon: Package, service: "taxi", ready: false,
    accent: "#A855F7", accentInk: "#5A177D", soft: "#F9F0FC", heroFrom: "#42105C", heroTo: "#5A177D", tagline: "Send anything across town",
  },
  {
    key: "services", label: "Services", path: "/order/services", icon: Wrench, service: null, ready: false,
    accent: "#0D9488", accentInk: "#0F5F59", soft: "#E6F6F4", heroFrom: "#000000", heroTo: "#1F2937", tagline: "Trusted pros for home services",
  },
]

export const moduleByKey = (key) => MODULES.find((m) => m.key === key) || MODULES[0]

export const moduleFromPath = (pathname) =>
  MODULES.find((m) => pathname === m.path || pathname.startsWith(`${m.path}/`)) || MODULES[0]

/** CSS variables the design kit reads, for one module. */
export const moduleVars = (m) => ({
  "--ws-accent": m.accent,
  "--ws-accent-ink": m.accentInk,
  "--ws-accent-soft": m.soft,
  "--ws-hero-from": m.heroFrom,
  "--ws-hero-to": m.heroTo,
})
