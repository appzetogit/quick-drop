import { useEffect, useState, useRef } from "react"
import { Link, useNavigate, useLocation } from "react-router-dom"
import { toast } from "sonner"
import apiClient, { authAPI } from "@food/api"
import { setUnifiedAuthData } from "@food/utils/auth"
import { loadRuntimeEnv, firebaseConfigFromEnv, env } from "../../../config/runtimeEnv"
import AuthFrame, { CodeField, Field, Notice, Resend, Submit } from "../AuthFrame"

export default function UnifiedOTPFastLogin() {
  const RESEND_COOLDOWN_SECONDS = 60
  const VERIFY_REQUEST_TIMEOUT_MS = 20000
  const [phoneNumber, setPhoneNumber] = useState("")
  const [otp, setOtp] = useState("")
  const [step, setStep] = useState(1) // 1: Phone, 2: OTP, 3: Name
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [resendTimer, setResendTimer] = useState(0)
  const [name, setName] = useState("")
  const [pendingAuthData, setPendingAuthData] = useState(null)
  const navigate = useNavigate()
  const location = useLocation()
  const submitting = useRef(false)

  const getWebFcmToken = async () => {
    if (typeof window === "undefined" || typeof navigator === "undefined") {
      throw new Error("Browser environment not available for FCM token generation")
    }
    if (!("serviceWorker" in navigator) || typeof Notification === "undefined") {
      throw new Error("This browser does not support push notifications")
    }

    // The admin's Firebase settings, served by the API; the build has no copy.
    await loadRuntimeEnv()
    const { databaseURL: _databaseURL, measurementId: _measurementId, ...firebaseConfig } = firebaseConfigFromEnv()
    const vapidKey = env("VITE_FIREBASE_VAPID_KEY")
    if (!Object.values(firebaseConfig).every(Boolean) || !vapidKey) {
      throw new Error("Web push is not configured")
    }

    if (Notification.permission === "denied") {
      throw new Error("Notifications are blocked in this browser")
    }
    if (Notification.permission !== "granted") {
      const permission = await Notification.requestPermission()
      if (permission !== "granted") {
        throw new Error("Notifications were not allowed")
      }
    }

    const [{ getApps, initializeApp }, { getMessaging, getToken, isSupported }] = await Promise.all([
      import("firebase/app"),
      import("firebase/messaging"),
    ])

    const supported = await isSupported().catch(() => false)
    if (!supported) {
      throw new Error("Firebase messaging is not supported in this browser")
    }

    const app = getApps()[0] || initializeApp(firebaseConfig)
    const registration = await navigator.serviceWorker.register("/firebase-messaging-sw.js")
    const messaging = getMessaging(app)
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: registration,
    })

    const normalizedToken = String(token || "").trim()
    if (!normalizedToken || normalizedToken.length < 20) {
      throw new Error("Failed to generate FCM token")
    }

    localStorage.setItem("fcm_web_registered_token_user", normalizedToken)
    return normalizedToken
  }

  /**
   * Turns on order updates for this browser once signed in. Runs in the
   * background and never affects signing in: people may say no to
   * notifications, or use a browser without them.
   */
  const enableWebPushAfterLogin = () => {
    if (typeof window === "undefined" || window.flutter_inappwebview) return
    getWebFcmToken()
      .then((token) => authAPI.saveLoginFcmToken(token, "web"))
      .catch((err) => console.warn("[Auth] Web push not enabled:", err?.message || err))
  }

  useEffect(() => {
    document.title = "Sign in | QuickDrops India"
  }, [])

  const normalizedPhone = () => {
    const digits = String(phoneNumber).replace(/\D/g, "").slice(-15)
    return digits.length >= 8 ? digits : ""
  }

  const withTimeout = async (promise, timeoutMs, label) => {
    let timeoutId
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new Error(`${label} timed out. Please try again.`))
      }, timeoutMs)
    })
    try {
      return await Promise.race([promise, timeoutPromise])
    } finally {
      clearTimeout(timeoutId)
    }
  }

  const waitForFlutterBridge = async (timeoutMs = 6000) => {
    if (typeof window === "undefined") return false
    if (window.flutter_inappwebview && typeof window.flutter_inappwebview.callHandler === "function") {
      return true
    }

    const startedAt = Date.now()
    while (Date.now() - startedAt < timeoutMs) {
      await new Promise((resolve) => setTimeout(resolve, 120))
      if (window.flutter_inappwebview && typeof window.flutter_inappwebview.callHandler === "function") {
        return true
      }
    }
    return false
  }

  const normalizeBridgeToken = (value) => {
    if (typeof value === "string") return value.trim()
    if (value && typeof value === "object") {
      const candidates = [value.token, value.fcmToken, value.data?.token, value.data?.fcmToken]
      for (const candidate of candidates) {
        const normalized = String(candidate || "").trim()
        if (normalized.length > 20) return normalized
      }
    }
    return String(value || "").trim()
  }

  const handleSendOTP = async (e) => {
    e.preventDefault()
    const phone = normalizedPhone()
    if (phone.length < 8) {
      setError("Please enter a valid phone number (at least 8 digits)")
      return
    }
    if (submitting.current) return
    submitting.current = true
    setLoading(true)
    setError("")
    try {
      await authAPI.sendUnifiedOTP(phoneNumber)
      setOtp("")
      setStep(2)
      setResendTimer(RESEND_COOLDOWN_SECONDS)
      toast.success("OTP sent! Check your phone.")
    } catch (err) {
      console.log("[Auth] OTP send error:", err?.response?.data || err)
      const msg = err?.response?.data?.message || err?.message || "Failed to send OTP."
      setError(msg)
    } finally {
      setLoading(false)
      submitting.current = false
    }
  }

  const handleResendOTP = async () => {
    const phone = normalizedPhone()
    if (phone.length < 8) {
      setError("Please enter a valid phone number (at least 8 digits)")
      return
    }
    if (resendTimer > 0 || submitting.current) return
    submitting.current = true
    setLoading(true)
    setError("")
    try {
      await authAPI.sendUnifiedOTP(phoneNumber)
      setOtp("")
      setResendTimer(RESEND_COOLDOWN_SECONDS)
      toast.success("OTP resent successfully.")
    } catch (err) {
      console.log("[Auth] OTP resend error:", err?.response?.data || err)
      const msg = err?.response?.data?.message || err?.message || "Failed to resend OTP."
      setError(msg)
    } finally {
      setLoading(false)
      submitting.current = false
    }
  }

  const handleEditNumber = () => {
    setError("")
    setStep(1)
    setOtp("")
    setName("")
    setPendingAuthData(null)
    setResendTimer(0)
  }

  const handleVerifyOTP = async (e) => {
    e.preventDefault()
    const phone = normalizedPhone()
    const otpDigits = String(otp).replace(/\D/g, "").slice(0, 4)
    if (otpDigits.length !== 4) {
      setError("Please enter the 4-digit OTP")
      return
    }
    if (submitting.current) return
    submitting.current = true
    setLoading(true)
    setError("")
    try {
      let fcmToken = ""
      let platform = "web"
      if (typeof window !== "undefined" && window.flutter_inappwebview) {
        platform = "mobile"
        await waitForFlutterBridge()
        const handlerNames = ["getFcmToken", "getFCMToken", "getPushToken", "getFirebaseToken"]
        for (const handlerName of handlerNames) {
          try {
            const t = await window.flutter_inappwebview.callHandler(handlerName, { module: "user" })
            const normalized = normalizeBridgeToken(t)
            if (normalized.length > 20) {
              fcmToken = normalized
              break
            }
          } catch (_) {}
        }
        if (!fcmToken) console.warn("[Auth] The app gave no push token; signing in without it")
      }

      const response = await withTimeout(
        authAPI.verifyUnifiedOTP(phoneNumber, otpDigits, null, null, fcmToken, platform),
        VERIFY_REQUEST_TIMEOUT_MS,
        "OTP verification request",
      )
      const data = response?.data?.data || response?.data || {}

      if (!data.accessToken || !data.user) {
        throw new Error("Invalid response from server")
      }

      const hasName =
        data.user?.name &&
        String(data.user.name).trim().length > 0 &&
        String(data.user.name).toLowerCase() !== "null"
      const needsName = data.isNewUser === true || data.needsNamePrompt === true || !hasName

      if (needsName) {
        setPendingAuthData({ ...data, fcmToken, platform })
        setName("")
        setStep(3)
        toast.success("OTP verified. Complete your profile to continue.")
        return
      }

      setUnifiedAuthData(data)
      if (fcmToken) {
        authAPI.saveLoginFcmToken(fcmToken, platform).catch((fcmSaveError) => {
          console.warn("[Auth] FCM save route failed after login:", fcmSaveError?.message || fcmSaveError)
        })
      }
      enableWebPushAfterLogin()
      toast.success("Authentication successful!")
      const from = location.state?.from?.pathname === "/" ? "/food/user" : (location.state?.from?.pathname || "/food/user");
      navigate(from, { replace: true })
    } catch (err) {
      const status = err?.response?.status
      let msg = err?.response?.data?.message || err?.response?.data?.error || err?.message || "Invalid OTP. Please try again."
      if (status === 401) {
        if (/deactivat(ed|e)/i.test(String(msg))) {
          msg = "Your account is deactivated. Please contact support."
        } else {
          msg = "Invalid or expired code, or account not active."
        }
      }
      console.log("[Auth] OTP verify error:", err?.response?.data || err)
      setError(msg)
    } finally {
      setLoading(false)
      submitting.current = false
    }
  }

  const handleCompleteProfile = async (e) => {
    e.preventDefault()
    const trimmedName = String(name || "").trim()
    if (trimmedName.length < 2) {
      setError("Please enter your full name")
      return
    }
    if (!pendingAuthData?.accessToken || !pendingAuthData?.user) {
      setError("Session expired. Please verify OTP again.")
      setStep(1)
      setOtp("")
      setPendingAuthData(null)
      return
    }

    if (submitting.current) return
    submitting.current = true
    setLoading(true)
    setError("")
    try {
      await apiClient.patch(
        "/food/user/profile",
        { name: trimmedName },
        {
          headers: {
            Authorization: `Bearer ${pendingAuthData.accessToken}`,
          },
        },
      )

      const nextData = {
        ...pendingAuthData,
        user: {
          ...pendingAuthData.user,
          name: trimmedName,
        },
      }

      setUnifiedAuthData(nextData)
      enableWebPushAfterLogin()
      toast.success("Profile completed successfully!")
      const from = location.state?.from?.pathname === "/" ? "/food/user" : (location.state?.from?.pathname || "/food/user");
      navigate(from, { replace: true })
    } catch (err) {
      const msg =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        "Failed to save your name."
      setError(msg)
    } finally {
      setLoading(false)
      submitting.current = false
    }
  }

  useEffect(() => {
    if (step !== 2 || resendTimer <= 0) return
    const intervalId = setInterval(() => {
      setResendTimer((prev) => (prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => clearInterval(intervalId)
  }, [step, resendTimer])

  const inApp = typeof window !== "undefined" && Boolean(window.flutter_inappwebview)
  const change = <button type="button" className="qd-text-btn" onClick={handleEditNumber}>Change</button>
  const STEPS = {
    1: { title: "Sign in or sign up", intro: "Enter your mobile number and we'll send you a code.", progress: 0 },
    2: { title: "Enter your code", intro: <>We sent a 4-digit code to <b>+91 {phoneNumber}</b>. {change}</>, progress: 0.5 },
    3: { title: "What's your name?", intro: <>This is a new account for <b>+91 {phoneNumber}</b>. {change}</>, progress: 0.85 },
  }

  return (
    <AuthFrame
      {...STEPS[step]}
      heading="One number for everything."
      line="Order, ride and send with the same account, here and in the app."
      home={inApp ? "" : "/"}
      back={inApp ? { to: "/food/user", label: "Back" } : { to: "/order", label: "Browse first" }}
    >
      <form onSubmit={step === 1 ? handleSendOTP : step === 2 ? handleVerifyOTP : handleCompleteProfile} noValidate>
        {step === 1 && (
          <Field
            label="Mobile number"
            prefix="+91"
            type="tel"
            inputMode="numeric"
            autoComplete="tel-national"
            autoFocus
            value={phoneNumber}
            onChange={(e) => setPhoneNumber(e.target.value.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "").slice(0, 10))}
            placeholder="10-digit number"
          />
        )}
        {step === 2 && <CodeField key="code" value={otp} onChange={setOtp} autoFocus />}
        {step === 3 && (
          <Field
            key="name"
            label="Full name"
            type="text"
            autoComplete="name"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
        <Notice>{error}</Notice>
        <Submit
          busy={loading}
          disabled={
            loading ||
            (step === 1 && phoneNumber.length < 10) ||
            (step === 2 && otp.length !== 4) ||
            (step === 3 && name.trim().length < 2)
          }
        >
          {step === 1 ? "Send code" : step === 2 ? "Sign in" : "Finish"}
        </Submit>
        {step === 2 && <Resend seconds={resendTimer} onClick={handleResendOTP} disabled={loading} />}
        {step === 1 && (
          <p className="qd-auth-note">
            By continuing, you agree to our <Link to="/terms">Terms</Link> and <Link to="/privacy">Privacy Policy</Link>.
          </p>
        )}
      </form>
    </AuthFrame>
  )
}
