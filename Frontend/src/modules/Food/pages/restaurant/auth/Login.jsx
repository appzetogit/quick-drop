import { useEffect, useState } from "react"
import { useNavigate, Link } from "react-router-dom"
import { toast } from "react-hot-toast"
import { extractRawPhone } from "../../../../../utils/phone.util"
import { restaurantAPI } from "@food/api"
import { isSellerApp, SELLER_APP_READY_EVENT } from "@food/utils/sellerApp"
import { clearModuleAuth } from "@food/utils/auth"
import AuthFrame, { Field, Notice, PasswordField, Submit } from "../../../../auth/AuthFrame"

const DEFAULT_COUNTRY_CODE = "+91"
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export default function RestaurantLogin() {
  const navigate = useNavigate()
  const [formData, setFormData] = useState(() => {
    const saved = sessionStorage.getItem("restaurantLoginPhone")
    return {
      phone: saved ? extractRawPhone(saved) : "",
      countryCode: DEFAULT_COUNTRY_CODE,
    }
  })
  const [error, setError] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [isWebPortal, setIsWebPortal] = useState(() => !isSellerApp())
  // A restaurant without a portal password yet signs in on the web with its
  // mobile number; once an admin sets one, OTP.jsx sends it back to the password.
  const [usePhoneOnWeb, setUsePhoneOnWeb] = useState(false)
  const showPasswordForm = isWebPortal && !usePhoneOnWeb
  const [webForm, setWebForm] = useState({ email: "", password: "" })

  useEffect(() => {
    const onBridgeReady = () => setIsWebPortal(false)
    window.addEventListener(SELLER_APP_READY_EVENT, onBridgeReady)
    return () => window.removeEventListener(SELLER_APP_READY_EVENT, onBridgeReady)
  }, [])

  const handleWebLogin = async (e) => {
    e?.preventDefault?.()
    const email = webForm.email.trim().toLowerCase()
    if (!EMAIL_REGEX.test(email)) {
      setError("Enter a valid email address")
      return
    }
    if (!webForm.password) {
      setError("Password is required")
      return
    }
    try {
      setIsSending(true)
      setError("")
      // A new sign-in is a different seller until proved otherwise: drop the
      // session already in this browser first. Left in place, an attempt that
      // ends without a new session (a new number sent to registration, or a
      // password holder sent back to email login) landed in the previous
      // seller's panel -- every login on a shared browser opened one outlet.
      clearModuleAuth("restaurant")
      const response = await restaurantAPI.webLoginRequestOtp(email, webForm.password)
      const data = response?.data?.data || response?.data || {}
      if (!data.ticket) throw new Error("Could not start login. Please try again.")
      sessionStorage.setItem("restaurantAuthData", JSON.stringify({
        method: "web",
        email,
        ticket: data.ticket,
        maskedPhone: data.maskedPhone || "",
        isSignUp: false,
        module: "restaurant",
      }))
      setWebForm((prev) => ({ ...prev, password: "" }))
      toast.success("OTP sent to your registered mobile number")
      navigate("/food/restaurant/otp")
    } catch (apiErr) {
      setError(apiErr?.response?.data?.message || apiErr?.response?.data?.error || apiErr?.message || "Login failed")
    } finally {
      setIsSending(false)
    }
  }
  const validatePhone = (phone) => {
    const digitsOnly = extractRawPhone(phone)
    if (!digitsOnly || digitsOnly.trim() === "") return "Phone number required"
    if (digitsOnly.length !== 10) return "Must be 10 digits"
    if (!["6", "7", "8", "9"].includes(digitsOnly[0])) return "Invalid number"
    return ""
  }

  const handlePhoneChange = (e) => {
    const value = e.target.value.replace(/\D/g, "").slice(0, 10)
    setFormData((prev) => ({ ...prev, phone: value }))
    sessionStorage.setItem("restaurantLoginPhone", value)
    if (error) setError(validatePhone(value))
  }

  const handleSendOTP = async (e) => {
    e?.preventDefault?.()
    const phoneError = validatePhone(formData.phone)
    if (phoneError) {
      setError(phoneError)
      return
    }

    const fullPhone = `${formData.countryCode} ${extractRawPhone(formData.phone)}`.trim()

    try {
      setIsSending(true)
      clearModuleAuth("restaurant") // see handleWebLogin
      await restaurantAPI.sendOTP(fullPhone, "login")
      sessionStorage.setItem("restaurantAuthData", JSON.stringify({
        method: "phone",
        phone: fullPhone,
        isSignUp: false,
        module: "restaurant",
      }))
      navigate("/food/restaurant/otp")
    } catch (apiErr) {
      setError(apiErr?.response?.data?.error || apiErr?.response?.data?.message || "Failed to send OTP")
    } finally {
      setIsSending(false)
    }
  }

  const swap = (phone) => {
    setError("")
    setUsePhoneOnWeb(phone)
  }

  return (
    <AuthFrame
      tone="green"
      art="food"
      heading="Your kitchen, online."
      line="Your orders and menu in one place."
      title="Restaurant sign in"
      intro={showPasswordForm ? "Use your registered email and password. We'll send a code to your mobile." : "Enter your registered mobile number and we'll send you a code."}
      home={isWebPortal ? "/" : ""}
      back={isWebPortal ? { to: "/partner", label: "All partners" } : undefined}
      legal="?role=restaurant"
    >
      {showPasswordForm ? (
        <form key="email" onSubmit={handleWebLogin} noValidate>
          <Field
            label="Email"
            type="email"
            autoComplete="username"
            placeholder="you@example.com"
            value={webForm.email}
            onChange={(e) => { setWebForm((prev) => ({ ...prev, email: e.target.value })); if (error) setError("") }}
          />
          <PasswordField
            label="Password"
            autoComplete="current-password"
            value={webForm.password}
            onChange={(e) => { setWebForm((prev) => ({ ...prev, password: e.target.value })); if (error) setError("") }}
          />
          <Notice>{error}</Notice>
          <Submit busy={isSending} disabled={isSending || !webForm.email.trim() || !webForm.password}>Continue</Submit>
          <p className="qd-auth-note">
            No password yet? <button type="button" className="qd-text-btn" onClick={() => swap(true)}>Use your mobile number</button>
          </p>
          <p className="qd-auth-note">New restaurant? <Link to="/food/restaurant/signup">Register</Link></p>
        </form>
      ) : (
        <form key="phone" onSubmit={handleSendOTP} noValidate>
          <Field
            label="Owner's mobile number"
            prefix="+91"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            placeholder="10-digit number"
            value={formData.phone}
            onChange={handlePhoneChange}
          />
          <Notice>{error}</Notice>
          <Submit busy={isSending} disabled={isSending || formData.phone.length !== 10}>Send code</Submit>
          {isWebPortal && (
            <p className="qd-auth-note">
              Have a password? <button type="button" className="qd-text-btn" onClick={() => swap(false)}>Use your email</button>
            </p>
          )}
        </form>
      )}
    </AuthFrame>
  )
}
