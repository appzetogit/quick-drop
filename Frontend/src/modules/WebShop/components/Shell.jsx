import { useEffect, useState } from "react"
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom"
import * as Menu from "@radix-ui/react-dropdown-menu"
import { CalendarClock, ChevronDown, Home, LogOut, MapPin, Receipt, Search, ShoppingBag, User } from "lucide-react"
import logo from "@food/assets/quickdrop-logo.png"
import { MODULES, moduleFromPath, moduleVars } from "../lib/modules"
import { cartCount, useCartStore, useLocationStore } from "../lib/stores"
import { signOut, useSession, useSignIn } from "../lib/session"
import { appServicesAt } from "../lib/geo"
import LocationDialog from "./LocationDialog"
import { Button, cx } from "./ui"

/** Which services run where the customer is (the app's tab gating). */
function useServices() {
  const { lat, lng } = useLocationStore()
  const [services, setServices] = useState({})
  useEffect(() => {
    if (lat == null) return undefined
    let alive = true
    appServicesAt(lat, lng).then((s) => alive && setServices(s))
    return () => {
      alive = false
    }
  }, [lat, lng])
  return services
}

function LocationButton({ onOpen, compact = false }) {
  const { label } = useLocationStore()
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cx("flex min-w-0 items-center gap-2 rounded-xl text-left hover:bg-slate-100 dark:hover:bg-slate-800", compact ? "px-2 py-1" : "px-3 py-2")}
      aria-label="Change delivery location"
    >
      <MapPin className="h-5 w-5 shrink-0 text-[var(--ws-accent)]" />
      <span className="min-w-0">
        {!compact && <span className="block text-[11px] font-medium uppercase tracking-wide text-slate-400">Deliver to</span>}
        <span className="flex items-center gap-1 truncate text-sm font-semibold text-slate-900 dark:text-white">
          <span className="truncate">{label || "Set your location"}</span>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
        </span>
      </span>
    </button>
  )
}

function AccountMenu() {
  const { signedIn, user } = useSession()
  const signIn = useSignIn()
  const navigate = useNavigate()
  if (!signedIn) {
    return (
      <Button variant="outline" size="sm" onClick={signIn}>
        <User className="h-4 w-4" /> Sign in
      </Button>
    )
  }
  const name = user?.name || "Account"
  return (
    <Menu.Root>
      <Menu.Trigger className="flex items-center gap-2 rounded-xl px-2 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Account menu">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--ws-accent-soft)] text-sm font-bold text-[var(--ws-accent-ink)]">
          {name.trim()[0]?.toUpperCase() || "U"}
        </span>
        <span className="hidden max-w-[8rem] truncate text-sm font-semibold text-slate-800 lg:block dark:text-slate-100">{name}</span>
        <ChevronDown className="hidden h-4 w-4 text-slate-400 lg:block" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content align="end" sideOffset={8} className="z-[70] min-w-[200px] rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <Menu.Item onSelect={() => navigate("/order/orders")} className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm text-slate-700 outline-none data-[highlighted]:bg-slate-100 dark:text-slate-200 dark:data-[highlighted]:bg-slate-800">
            <Receipt className="h-4 w-4" /> My orders
          </Menu.Item>
          <Menu.Item onSelect={() => navigate("/food/user/profile")} className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm text-slate-700 outline-none data-[highlighted]:bg-slate-100 dark:text-slate-200 dark:data-[highlighted]:bg-slate-800">
            <User className="h-4 w-4" /> Profile & wallet
          </Menu.Item>
          <Menu.Separator className="my-1 h-px bg-slate-100 dark:bg-slate-800" />
          <Menu.Item onSelect={() => signOut()} className="flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm text-red-600 outline-none data-[highlighted]:bg-red-50 dark:data-[highlighted]:bg-red-950">
            <LogOut className="h-4 w-4" /> Sign out
          </Menu.Item>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  )
}

function ModuleTabs({ services, className = "" }) {
  return (
    <nav aria-label="Services" className={cx("flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden", className)}>
      {MODULES.map((m) => {
        const svc = m.service ? services[m.service] : null
        const off = svc && (svc.visible === false || svc.inZone === false)
        const Icon = m.icon
        return (
          <NavLink
            key={m.key}
            to={m.path}
            title={off ? svc.disabledMessage || `${m.label} isn't available at your location` : m.tagline}
            className={({ isActive }) =>
              cx(
                "flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold transition",
                isActive ? "bg-[var(--ws-accent)] text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800",
                off && "opacity-50",
              )
            }
          >
            <Icon className="h-4 w-4" aria-hidden />
            {m.label}
          </NavLink>
        )
      })}
    </nav>
  )
}

/** The cart of the module being browsed (each module keeps its own). */
const CART_OF = { food: { key: "food", path: "/order/food/checkout" }, dailyneeds: { key: "dailyneeds", path: "/order/daily-needs/checkout" } }
const cartFor = (mod) => CART_OF[mod.key] || CART_OF.food

/** Where a trip module's bottom-bar button goes in place of the cart. */
const TRIPS = { rides: "/order/orders?m=rides", parcel: "/order/orders?m=parcel", services: "/order/orders?m=services" }

/** Modules that book trips rather than fill a cart show no cart button. */
const NO_CART = new Set(["rides", "parcel", "services"])

function CartButton({ mod }) {
  const { key, path } = cartFor(mod)
  const cart = useCartStore((s) => s.carts[key])
  const n = cartCount(cart)
  if (NO_CART.has(mod.key)) return null
  return (
    <Link to={path} className="relative flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800" aria-label={`Cart, ${n} items`}>
      <ShoppingBag className="h-5 w-5" />
      <span className="hidden sm:inline">Cart</span>
      {n > 0 && (
        <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--ws-accent)] px-1 text-[11px] font-bold text-white">{n}</span>
      )}
    </Link>
  )
}

export default function Shell() {
  const { pathname, search } = useLocation()
  const navigate = useNavigate()
  const mod = moduleFromPath(pathname)
  const services = useServices()
  const { lat } = useLocationStore()
  const [locOpen, setLocOpen] = useState(false)
  const [q, setQ] = useState(() => new URLSearchParams(search).get("q") || "")

  // First visit: ask where to deliver, like the app's location prompt.
  useEffect(() => {
    if (lat == null) setLocOpen(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  // Dialogs and menus render in a portal outside this tree, so the module's
  // colours go on the document root as well, not only on the shell's own div.
  useEffect(() => {
    const vars = moduleVars(mod)
    const root = document.documentElement
    for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v)
    return () => {
      for (const k of Object.keys(vars)) root.style.removeProperty(k)
    }
  }, [mod])

  const submitSearch = (e) => {
    e.preventDefault()
    const base = mod.key === "dailyneeds" ? "/order/daily-needs" : "/order/food"
    navigate(`${base}${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`)
  }

  return (
    <div className="ws min-h-screen bg-[#F7F8FA] font-[Poppins,ui-sans-serif,system-ui] text-slate-900 dark:bg-[#0B0F14] dark:text-slate-100" style={moduleVars(mod)}>
      <header className="sticky top-0 z-50 border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-slate-800 dark:bg-slate-950/90">
        <div className="mx-auto flex h-16 max-w-7xl items-center gap-3 px-4 lg:px-6">
          <Link to="/order/food" className="flex shrink-0 items-center gap-2" aria-label="QuickDrops India home">
            <img src={logo} alt="" className="h-9 w-9 rounded-xl object-contain" />
            <span className="hidden text-lg font-bold tracking-tight sm:block">QuickDrops India</span>
          </Link>
          <div className="hidden min-w-0 max-w-[16rem] md:block">
            <LocationButton onOpen={() => setLocOpen(true)} />
          </div>
          <form onSubmit={submitSearch} className={cx("ml-auto hidden max-w-md flex-1", ["food", "dailyneeds"].includes(mod.key) && "md:block")} role="search">
            <label className="relative block">
              <span className="sr-only">Search restaurants and dishes</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={mod.key === "dailyneeds" ? "Search groceries and essentials" : "Search restaurants or dishes"}
                className="h-10 w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 text-sm outline-none focus:border-[var(--ws-accent)] focus:bg-white focus:ring-2 focus:ring-[var(--ws-accent-soft)] dark:border-slate-700 dark:bg-slate-900"
              />
            </label>
          </form>
          <div className="ml-auto flex items-center gap-1">
            <div className="md:hidden">
              <LocationButton compact onOpen={() => setLocOpen(true)} />
            </div>
            <Link to="/order/orders" className="hidden items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 lg:flex dark:text-slate-100 dark:hover:bg-slate-800">
              <Receipt className="h-5 w-5" /> Orders
            </Link>
            <CartButton mod={mod} />
            <div className="hidden md:block">
              <AccountMenu />
            </div>
          </div>
        </div>
        <div className="mx-auto max-w-7xl px-4 pb-2 lg:px-6">
          <ModuleTabs services={services} />
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 pb-28 pt-6 lg:px-6 md:pb-16">
        <Outlet context={{ services, openLocation: () => setLocOpen(true) }} />
      </main>

      <footer className="hidden border-t border-slate-200 bg-white md:block dark:border-slate-800 dark:bg-slate-950">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-8 text-sm text-slate-500">
          <span>© {new Date().getFullYear()} QuickDrops India</span>
          <nav className="flex gap-6">
            <Link to="/support" className="hover:text-slate-800 dark:hover:text-white">Help & support</Link>
            <Link to="/terms" className="hover:text-slate-800 dark:hover:text-white">Terms</Link>
            <Link to="/privacy" className="hover:text-slate-800 dark:hover:text-white">Privacy</Link>
          </nav>
        </div>
      </footer>

      {/* Phone navigation, as in the app */}
      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-4 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] md:hidden dark:border-slate-800 dark:bg-slate-950">
        {[
          { to: mod.path, label: "Home", icon: Home, end: false },
          { to: "/order/orders", label: "Orders", icon: Receipt },
          TRIPS[mod.key] ? { to: TRIPS[mod.key], label: mod.key === "services" ? "Bookings" : "Trips", icon: mod.key === "services" ? CalendarClock : MapPin } : { to: cartFor(mod).path, label: "Cart", icon: ShoppingBag },
          { to: "/order/account", label: "Account", icon: User },
        ].map(({ to, label, icon: Icon }) => (
          <NavLink key={label} to={to} className={({ isActive }) => cx("flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold", isActive ? "text-[var(--ws-accent)]" : "text-slate-500")}>
            <Icon className="h-5 w-5" aria-hidden />
            {label}
          </NavLink>
        ))}
      </nav>

      <LocationDialog open={locOpen} onOpenChange={setLocOpen} />
    </div>
  )
}
