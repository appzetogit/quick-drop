import { lazy, Suspense } from "react"
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom"
import { Loader2 } from "lucide-react"
import { BrandLoader, Lockup } from "../LandingPage/brand/Logo"
import { useSiteContent } from "../LandingPage/content/useHome"
import "../auth/auth.css"

const ChoosePartner = lazy(() => import("./pages/ChoosePartner"))
const PartnerLogin = lazy(() => import("./pages/PartnerLogin"))
const PartnerApply = lazy(() => import("./pages/PartnerApply"))
const PartnerStatus = lazy(() => import("./pages/PartnerStatus"))

// The brand's blue where these pages use Tailwind's emerald. The status page keeps
// its green, which means "approved" there.
const BRAND = {
  "--color-emerald-50": "#f3f6fd", "--color-emerald-100": "#dfeaff", "--color-emerald-200": "#c3d4fb", "--color-emerald-300": "#9db8f5",
  "--color-emerald-500": "#0259c7", "--color-emerald-600": "#02208e", "--color-emerald-700": "#02208e", "--color-emerald-800": "#011468", "--color-emerald-900": "#0b1440",
}

/**
 * /partner -- one door for everyone who sells on QuickDrops India.
 *
 *   /partner                 choose Restaurant, Store or Medical store
 *   /partner/login/:type     sign in: email + password, or phone and OTP
 *   /partner/register/:type  register a new store: phone and OTP, then apply
 *                            (restaurants go to their own login and sign-up)
 *   /partner/apply/:type     the application, new or being fixed
 *   /partner/status          waiting for review, rejected, or approved
 */
export default function PartnerApp() {
  const { brand } = useSiteContent()
  const { pathname } = useLocation()
  const onStatus = /^\/partner\/status/.test(pathname)
  const signingIn = /^\/partner\/(login|register)\//.test(pathname)

  const pages = (
    <Routes>
      <Route index element={<ChoosePartner />} />
      <Route path="login/:type" element={<PartnerLogin mode="login" />} />
      <Route path="register/:type" element={<PartnerLogin mode="register" />} />
      <Route path="apply/:type" element={<PartnerApply />} />
      <Route path="status" element={<PartnerStatus />} />
      <Route path="*" element={<Navigate to="/partner" replace />} />
    </Routes>
  )
  // Signing in is a whole page of its own.
  if (signingIn) return <Suspense fallback={<BrandLoader />}>{pages}</Suspense>

  return (
    <div className="qd-partner min-h-screen overflow-x-clip bg-white text-[#0b1440]" style={onStatus ? undefined : BRAND}>
      <div className="qd">
        <header className="qd-header">
          <div className="qd-wrap qd-header-row">
            <Link to="/" className="qd-home" aria-label={`${brand.name}, home`}><Lockup name={brand.name} logoUrl={brand.logo_url} /></Link>
            <Link to="/support" className="qd-auth-back">Need help?</Link>
          </div>
        </header>
      </div>
      <main className="mx-auto max-w-[1240px] px-5 py-10 md:py-14">
        <Suspense
          fallback={
            <div className="flex items-center gap-2 text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading
            </div>
          }
        >
          {pages}
        </Suspense>
      </main>
    </div>
  )
}
