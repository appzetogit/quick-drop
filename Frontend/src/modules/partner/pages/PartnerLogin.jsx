import { useEffect, useState } from "react"
import { Link, Navigate, useNavigate, useParams } from "react-router-dom"
import { PARTNER_TYPES, partnerApi, partnerSession, errorMessage, openSellerDashboard } from "../partnerApi"
import { isSellerApp, SELLER_APP_READY_EVENT, WEB_USE_PASSWORD_MESSAGE } from "@food/utils/sellerApp"
import { clearModuleAuth } from "@food/utils/auth"
import AuthFrame, { Field, Notice, PasswordField, Resend, Submit } from "../../auth/AuthFrame"

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/*
 * Signing in and registering are separate pages:
 *
 *   login     /partner/login/:type -- a registered store. On the website, owner
 *             email + password then an OTP to the phone on file ("email" ->
 *             "emailOtp"), or phone + OTP for a store with no password yet.
 *             The phone path only takes numbers that already have a store.
 *   register  /partner/register/:type -- a new store: phone + OTP, then the
 *             application. Only takes numbers that have no store yet.
 *
 * Inside the partner app the login page keeps its one phone check that sorts
 * both (no purpose is sent), as the app has no separate sign-up screen.
 */
export default function PartnerLogin({ mode = "login" }) {
  const { type } = useParams()
  const navigate = useNavigate()
  const isRegister = mode === "register"
  const [inApp, setInApp] = useState(() => isSellerApp())
  const [phone, setPhone] = useState("")
  const [otp, setOtp] = useState("")
  const [step, setStep] = useState(() => (isRegister || isSellerApp() ? "phone" : "email"))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [devOtp, setDevOtp] = useState("")
  const [cooldown, setCooldown] = useState(0)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [web, setWeb] = useState(null) // { ticket, email, maskedPhone }

  useEffect(() => {
    if (cooldown <= 0) return undefined
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  useEffect(() => {
    const onBridgeReady = () => {
      setInApp(true)
      setStep((s) => (s === "email" ? "phone" : s))
    }
    window.addEventListener(SELLER_APP_READY_EVENT, onBridgeReady)
    return () => window.removeEventListener(SELLER_APP_READY_EVENT, onBridgeReady)
  }, [])

  if (type === "restaurant") {
    return <Navigate to={isRegister ? "/food/restaurant/signup" : "/food/restaurant/login"} replace />
  }
  if (!PARTNER_TYPES[type]) return <Navigate to="/partner" replace />

  const digits = phone.replace(/\D/g, "").slice(-10)
  // What the phone path is for; the backend refuses a number on the wrong page.
  const purpose = isRegister ? "register" : inApp ? undefined : "login"
  const label = PARTNER_TYPES[type].label
  const goTo = (next) => {
    setError("")
    setOtp("")
    setDevOtp("")
    setStep(next)
  }

  // ---------------------------------------------------------- email login ---

  const startWebLogin = async (e) => {
    e?.preventDefault()
    const normalized = email.trim().toLowerCase()
    if (!EMAIL_REGEX.test(normalized)) {
      setError("Enter a valid email address.")
      return
    }
    if (!password) {
      setError("Enter your password.")
      return
    }
    setBusy(true)
    setError("")
    try {
      // A new sign-in: drop any seller session already in this browser, so a
      // sign-in that ends elsewhere never lands in the previous seller's panel.
      clearModuleAuth("restaurant")
      const data = await partnerApi.webLoginRequestOtp(normalized, password, type)
      if (!data?.ticket) throw new Error("Could not start sign-in. Try again.")
      setWeb({ ticket: data.ticket, email: normalized, maskedPhone: data.maskedPhone || "" })
      setPassword("")
      setDevOtp(data?.otp ? String(data.otp) : "")
      setOtp("")
      setStep("emailOtp")
      setCooldown(30)
    } catch (err) {
      setError(errorMessage(err, "Could not sign you in. Try again."))
    } finally {
      setBusy(false)
    }
  }

  const resendWebOtp = async () => {
    if (!web) return goTo("email")
    setBusy(true)
    setError("")
    try {
      const data = await partnerApi.webLoginResendOtp(web.ticket, web.email)
      setDevOtp(data?.otp ? String(data.otp) : "")
      setCooldown(30)
    } catch (err) {
      setError(errorMessage(err, "Could not resend the code."))
    } finally {
      setBusy(false)
    }
  }

  const verifyWebOtp = async (e) => {
    e.preventDefault()
    if (otp.trim().length < 4) {
      setError("Enter the code we sent you.")
      return
    }
    setBusy(true)
    setError("")
    try {
      const data = await partnerApi.webLoginVerifyOtp(web.ticket, web.email, otp.trim(), type)
      if (!data?.session?.accessToken) throw new Error("Could not sign you in. Try again.")
      partnerSession.clear()
      openSellerDashboard(data.session, navigate)
    } catch (err) {
      setError(errorMessage(err, "That code did not work. Try again."))
    } finally {
      setBusy(false)
    }
  }

  // ---------------------------------------------------------- phone login ---

  const sendOtp = async (e) => {
    e?.preventDefault()
    if (digits.length !== 10) {
      setError("Enter your 10-digit mobile number.")
      return
    }
    setBusy(true)
    setError("")
    try {
      clearModuleAuth("restaurant") // see startWebLogin
      const data = await partnerApi.requestOtp(digits, type, purpose)
      setDevOtp(data?.otp ? String(data.otp) : "")
      setStep("otp")
      setCooldown(30)
    } catch (err) {
      setError(errorMessage(err, "Could not send the code. Try again."))
    } finally {
      setBusy(false)
    }
  }

  const verify = async (e) => {
    e.preventDefault()
    if (otp.trim().length < 4) {
      setError("Enter the code we sent you.")
      return
    }
    setBusy(true)
    setError("")
    try {
      const data = await partnerApi.verifyOtp(digits, otp.trim(), type, purpose)
      if (data.state === "other_type") {
        setError(data.message)
        return
      }
      // Approved: signed in, straight into the dashboard. On the website a store
      // with a portal password uses email + password instead; one without a
      // password yet still gets in by phone, so nobody is locked out.
      if (data.state === "approved" && data.session?.accessToken) {
        if (!inApp && data.session.user?.portalPasswordSetAt) {
          goTo("email")
          setError(WEB_USE_PASSWORD_MESSAGE)
          return
        }
        partnerSession.clear()
        openSellerDashboard(data.session, navigate)
        return
      }
      partnerSession.set({
        type,
        phone: digits,
        state: data.state,
        onboardingToken: data.onboardingToken || null,
        application: data.application || null,
        checklist: data.checklist || null,
      })
      navigate(data.state === "new" ? `/partner/apply/${type}` : "/partner/status", { replace: true })
    } catch (err) {
      setError(errorMessage(err, "That code did not work. Try again."))
    } finally {
      setBusy(false)
    }
  }

  // --------------------------------------------------------------- render ---

  const codeForm = (onSubmit, onResend) => (
    <form key="code" onSubmit={onSubmit} noValidate>
      <Field
        label="Code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        value={otp}
        onChange={(e) => setOtp(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
      />
      {devOtp && <p className="qd-auth-note">Test code: {devOtp}</p>}
      <Notice>{error}</Notice>
      <Submit busy={busy} disabled={busy}>Continue</Submit>
      <Resend seconds={cooldown} onClick={onResend} disabled={busy} />
    </form>
  )

  const onCode = step === "otp" || step === "emailOtp"
  const sentTo = step === "otp" ? `+91 ${digits}` : web?.maskedPhone ? `your registered mobile ${web.maskedPhone}` : "your registered mobile"
  const title = onCode ? "Enter your code" : isRegister ? `Register your ${label.toLowerCase()}` : `${label} sign in`
  const intro = onCode
    ? <>We sent a code to <b>{sentTo}</b>. <button type="button" className="qd-text-btn" onClick={() => goTo(step === "otp" ? "phone" : "email")}>Change</button></>
    : isRegister
      ? "We'll send a code to your mobile. This number becomes your sign-in."
      : step === "email"
        ? "Use your registered email and password. We'll send a code to your mobile."
        : inApp
          ? "Enter your mobile number. If it's new, we'll take you through registration."
          : "Enter your registered mobile number and we'll send you a code."

  return (
    <AuthFrame
      tone={type === "medical" ? "blue" : "green"}
      art={type === "medical" ? "medical" : "dailyneeds"}
      heading="Your shop, online."
      line={isRegister ? "We check every application before it goes live." : "Your products, stock and orders in one place."}
      progress={onCode ? 0.5 : 0}
      title={title}
      intro={intro}
      home={inApp ? "" : "/"}
      back={{ to: "/partner", label: inApp ? "Back" : "All partners" }}
    >
      {step === "email" && (
        <form key="email" onSubmit={startWebLogin} noValidate>
          <Field
            label="Email"
            type="email"
            autoComplete="username"
            placeholder="you@example.com"
            autoFocus
            value={email}
            onChange={(e) => { setEmail(e.target.value); if (error) setError("") }}
          />
          <PasswordField
            label="Password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => { setPassword(e.target.value); if (error) setError("") }}
          />
          <Notice>{error}</Notice>
          <Submit busy={busy} disabled={busy || !email.trim() || !password}>Continue</Submit>
          <p className="qd-auth-note">
            No password yet? <button type="button" className="qd-text-btn" onClick={() => goTo("phone")}>Use your mobile number</button>
          </p>
        </form>
      )}
      {step === "phone" && (
        <form key="phone" onSubmit={sendOtp} noValidate>
          <Field
            label="Mobile number"
            prefix="+91"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="10-digit number"
            autoFocus
            value={phone}
            onChange={(e) => setPhone(e.target.value.replace(/[^\d]/g, "").slice(0, 10))}
          />
          <Notice>{error}</Notice>
          <Submit busy={busy} disabled={busy}>Send code</Submit>
          {!inApp && !isRegister && (
            <p className="qd-auth-note">
              Have a password? <button type="button" className="qd-text-btn" onClick={() => goTo("email")}>Use your email</button>
            </p>
          )}
        </form>
      )}
      {step === "emailOtp" && codeForm(verifyWebOtp, resendWebOtp)}
      {step === "otp" && codeForm(verify, sendOtp)}
      {!inApp && !onCode && (
        <p className="qd-auth-note" style={{ marginTop: 18 }}>
          {isRegister ? "Already registered? " : `New ${label.toLowerCase()}? `}
          <Link to={isRegister ? `/partner/login/${type}` : `/partner/register/${type}`}>{isRegister ? "Sign in" : "Register"}</Link>
        </p>
      )}
    </AuthFrame>
  )
}
