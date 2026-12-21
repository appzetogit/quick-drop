import { useState, useEffect, useRef } from "react"
import { useNavigate } from "react-router-dom"
import { restaurantAPI } from "@food/api"
import {
  clearModuleAuth,
  setAuthData as setRestaurantAuthData,
  setRestaurantPendingPhone,
} from "@food/utils/auth"
import { checkOnboardingStatus, isRestaurantOnboardingComplete } from "@food/utils/onboardingUtils"
import { formatDisplayPhone } from "../../../../../utils/phone.util"
import { isSellerApp, WEB_USE_PASSWORD_MESSAGE } from "@food/utils/sellerApp"
import AuthFrame, { CodeField, Notice, Resend, Submit } from "../../../../auth/AuthFrame"

export default function RestaurantOTP() {
  const navigate = useNavigate()

  const [otp, setOtp] = useState(["", "", "", ""])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState("")
  const [resendTimer, setResendTimer] = useState(0)
  const [authData, setAuthData] = useState(null)
  const [contactInfo, setContactInfo] = useState("") 
  const [pendingMessage, setPendingMessage] = useState("")
  const [isRejected, setIsRejected] = useState(false)
  const [rejectionReason, setRejectionReason] = useState("")
  const inputRefs = useRef([])
  const hasSubmittedRef = useRef(false)

  useEffect(() => {
    const stored = sessionStorage.getItem("restaurantAuthData")
    if (stored) {
      const data = JSON.parse(stored)
      setAuthData(data)
      if (data.method === "web") {
        // The OTP went to the phone on file, not to anything typed here.
        setContactInfo(data.maskedPhone ? `your registered mobile ${data.maskedPhone}` : "your registered mobile")
      } else if (data.method === "email" && data.email) {
        setContactInfo(data.email)
      } else if (data.phone) {
        const phoneMatch = data.phone?.match(/(\+\d+)\s*(.+)/)
        setContactInfo(phoneMatch ? `${phoneMatch[1]} ${phoneMatch[2].replace(/\D/g, "")}` : (data.phone || ""))
      }
    } else {
      navigate("/food/restaurant/login")
      return
    }

    setResendTimer(60)
    const timer = setInterval(() => {
      setResendTimer((prev) => {
        if (prev <= 1) {
          clearInterval(timer)
          return 0
        }
        return prev - 1
      })
    }, 1000)

    return () => clearInterval(timer)
  }, [navigate])

  useEffect(() => {
    if (otp.every(d => d !== "") && otp.join("").length === 4 && !hasSubmittedRef.current) {
      handleVerify(otp.join(""))
    }
  }, [otp])

  useEffect(() => {
    if (inputRefs.current[0]) inputRefs.current[0].focus()
  }, [])

  const handleCode = (value) => {
    setOtp([0, 1, 2, 3].map((i) => value[i] || ""))
    setError("")
  }

  const handleVerify = async (otpValue = null) => {
    const code = otpValue || otp.join("")
    /*
     * One verification per code, whichever path asks for it.
     *
     * The ref was never set to true anywhere, so this guard could not block
     * anything, and the auto-submit effect below was additionally exempted by
     * `&& !otpValue` -- which is the path it actually fires through. A verified
     * OTP is deleted server-side, being single-use, so the first request
     * succeeded and every repeat came back 401 "OTP not found". The logs show
     * three calls for one login: a 200 from the OTP screen, then two 401s
     * referred from the page it had already navigated to.
     */
    if (hasSubmittedRef.current) return
    if (code.length !== 4) {
      setError("Please enter the complete 4-digit code")
      hasSubmittedRef.current = false
      return
    }

    hasSubmittedRef.current = true
    setIsLoading(true)
    setError("")

    try {
      if (!authData) throw new Error("Session expired.")
      const phone = authData.method === "phone" ? authData.phone : null
      const email = authData.method === "email" ? authData.email : null
      const purpose = authData.isSignUp ? "register" : "login"

      const response = authData.method === "web"
        ? await restaurantAPI.webLoginVerifyOtp(authData.ticket, authData.email, code)
        : await restaurantAPI.verifyOTP(phone, code, purpose, null, email)
      const data = response?.data?.data || response?.data
      const needsRegistration = data?.needsRegistration === true
      const normalizedPhone = data?.phone || phone

      if (data?.pendingApproval === true) {
        setIsLoading(false)
        setPendingMessage(data.message)
        setIsRejected(data.isRejected || false)
        setRejectionReason(data.rejectionReason || "")
        if (data.isRejected) {
          setRestaurantPendingPhone(data.phone || phone)
          if (data.restaurant) {
            try {
              sessionStorage.setItem("rejectedRestaurantData", JSON.stringify(data.restaurant))
            } catch (e) {
              console.error("Error storing rejectedRestaurantData:", e)
            }
          }
        }
        return
      }

      if (needsRegistration) {
        // A new number: no previous seller's session may carry into onboarding.
        clearModuleAuth("restaurant")
        setRestaurantPendingPhone(normalizedPhone)
        sessionStorage.removeItem("restaurantAuthData")
        sessionStorage.removeItem("restaurantLoginPhone")
        navigate("/food/restaurant/onboarding", { replace: true })
        return
      }

      const accessToken = data?.accessToken
      const refreshToken = data?.refreshToken ?? null
      const restaurant = data?.user ?? data?.restaurant

      // On the website a restaurant with a portal password signs in with email +
      // password (then OTP); the phone path stays open to restaurants an admin
      // has not given a password yet, so nobody is locked out of the panel.
      if (accessToken && restaurant && restaurant.portalPasswordSetAt && authData.method !== "web" && !isSellerApp()) {
        // Back to the login page signed out, not into whoever was signed in before.
        clearModuleAuth("restaurant")
        sessionStorage.removeItem("restaurantAuthData")
        setError(WEB_USE_PASSWORD_MESSAGE)
        setTimeout(() => navigate("/food/restaurant/login", { replace: true }), 2500)
        return
      }

      if (accessToken && restaurant) {
        setRestaurantAuthData("restaurant", accessToken, restaurant, refreshToken)
        window.dispatchEvent(new Event("restaurantAuthChanged"))
        sessionStorage.removeItem("restaurantAuthData")
        sessionStorage.removeItem("restaurantLoginPhone")

        setTimeout(async () => {
          if (authData?.isSignUp) {
            navigate("/food/restaurant/onboarding", { replace: true })
          } else {
            try {
              if (!isRestaurantOnboardingComplete(restaurant)) {
                const incompleteStep = await checkOnboardingStatus()
                if (incompleteStep) {
                  navigate(`/food/restaurant/onboarding?step=${incompleteStep}`, { replace: true })
                  return
                }
              }
              navigate("/food/restaurant", { replace: true })
            } catch (err) { navigate("/food/restaurant", { replace: true }) }
          }
        }, 500)
      }
    } catch (err) {
      const message = err?.response?.data?.message || err?.response?.data?.error || err?.message || "Invalid OTP."
      if (/pending approval/i.test(message)) {
        const pendingPhone = authData?.phone || authData?.email || contactInfo
        if (pendingPhone) setRestaurantPendingPhone(pendingPhone)
        sessionStorage.removeItem("restaurantAuthData")
        sessionStorage.removeItem("restaurantLoginPhone")
        navigate("/food/restaurant/pending-verification", {
          replace: true, state: { phone: pendingPhone || "" },
        })
        return
      }
      setError(message)
      setOtp(["", "", "", ""])
      hasSubmittedRef.current = false
      inputRefs.current[0]?.focus()
    } finally { setIsLoading(false) }
  }

  const handleResend = async () => {
    if (resendTimer > 0) return
    setIsLoading(true)
    setError("")
    try {
      if (!authData) throw new Error("Session expired.")
      const purpose = authData.isSignUp ? "register" : "login"
      const phone = authData.method === "phone" ? authData.phone : null
      const email = authData.method === "email" ? authData.email : null
      if (authData.method === "web") {
        await restaurantAPI.webLoginResendOtp(authData.ticket, authData.email)
      } else {
        await restaurantAPI.sendOTP(phone, purpose, email)
      }
      setResendTimer(60)
    } catch (err) {
      setError(err?.response?.data?.message || "Failed to resend OTP.")
    }
    setIsLoading(false)
    // A resend issues a new code, so the one-submission-per-code guard has to
    // reopen -- otherwise the first attempt latches it and the fresh code can
    // never be submitted.
    hasSubmittedRef.current = false
    setOtp(["", "", "", ""])
    inputRefs.current[0]?.focus()
  }

  const handleReapply = () => {
    try {
      const rawData = sessionStorage.getItem("rejectedRestaurantData")
      if (rawData) {
        const r = JSON.parse(rawData)
        const mapped = {
          step1: {
            restaurantName: r.restaurantName || "",
            pureVegRestaurant: typeof r.pureVegRestaurant === 'boolean' ? r.pureVegRestaurant : null,
            ownerName: r.ownerName || "",
            ownerEmail: r.ownerEmail || "",
            ownerPhone: formatDisplayPhone(r.ownerPhone || contactInfo || ""),
            primaryContactNumber: formatDisplayPhone(r.primaryContactNumber || ""),
            zoneId: r.zoneId || "",
            location: {
              formattedAddress: r.location?.formattedAddress || r.location?.address || "",
              addressLine1: r.location?.addressLine1 || r.addressLine1 || "",
              addressLine2: r.location?.addressLine2 || r.addressLine2 || "",
              area: r.location?.area || r.area || "",
              city: r.location?.city || r.city || "",
              state: r.location?.state || r.state || "",
              pincode: r.location?.pincode || r.pincode || "",
              landmark: r.location?.landmark || r.landmark || "",
              latitude: r.location?.latitude || (r.location?.coordinates ? r.location.coordinates[1] : ""),
              longitude: r.location?.longitude || (r.location?.coordinates ? r.location.coordinates[0] : "")
            }
          },
          step2: {
            menuImages: r.menuImages || [],
            profileImage: r.profileImage || null,
            cuisines: r.cuisines || [],
            estimatedDeliveryTime: r.estimatedDeliveryTime || "",
            openingTime: r.openingTime || "",
            closingTime: r.closingTime || "",
            openDays: r.openDays || []
          },
          step3: {
            panNumber: r.panNumber || "",
            nameOnPan: r.nameOnPan || "",
            panImage: r.panImage || null,
            gstRegistered: typeof r.gstRegistered === 'boolean' ? r.gstRegistered : false,
            gstNumber: r.gstNumber || "",
            gstLegalName: r.gstLegalName || "",
            gstAddress: r.gstAddress || "",
            gstImage: r.gstImage || null,
            fssaiNumber: r.fssaiNumber || "",
            fssaiExpiry: r.fssaiExpiry ? String(r.fssaiExpiry).split("T")[0] : "",
            fssaiImage: r.fssaiImage || null,
            accountNumber: r.accountNumber || "",
            confirmAccountNumber: r.accountNumber || "",
            ifscCode: r.ifscCode || "",
            accountHolderName: r.accountHolderName || "",
            accountType: r.accountType || ""
          },
          currentStep: 1,
          timestamp: Date.now()
        }
        localStorage.setItem("restaurant_onboarding_data", JSON.stringify(mapped))
      }
    } catch (e) {
      console.error("Error setting onboarding local storage:", e)
    }
    navigate("/food/restaurant/onboarding", { replace: true, state: { phone: (authData?.method === "web" ? "" : contactInfo) || authData?.phone || authData?.email || "", isRejected: true, rejectionReason } })
  }

  if (!authData) return null

  const frame = {
    tone: "green",
    art: "food",
    heading: "Your kitchen, online.",
    line: "Your orders and menu in one place.",
    home: isSellerApp() ? "" : "/",
    legal: "?role=restaurant",
  }
  const toSignIn = () => navigate("/food/restaurant/login")

  if (pendingMessage) {
    return (
      <AuthFrame
        {...frame}
        progress={isRejected ? 0.5 : 0.85}
        title={isRejected ? "Your application needs changes" : "We're reviewing your application"}
        intro={pendingMessage}
      >
        <div className="qd-stack">
          {isRejected && <Notice>{rejectionReason}</Notice>}
          {isRejected && <button type="button" className="qd-btn qd-auth-submit" onClick={handleReapply}>Fix and apply again</button>}
          <p className="qd-auth-note"><button type="button" className="qd-text-btn" onClick={toSignIn}>Back to sign in</button></p>
        </div>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame
      {...frame}
      progress={0.5}
      title="Enter your code"
      intro={<>We sent a 4-digit code to <b>{contactInfo}</b>. <button type="button" className="qd-text-btn" onClick={toSignIn}>Change</button></>}
    >
      <form onSubmit={(e) => { e.preventDefault(); handleVerify() }} noValidate>
        <CodeField inputRef={(el) => { inputRefs.current[0] = el }} value={otp.join("")} onChange={handleCode} readOnly={isLoading} autoFocus />
        <Notice>{error}</Notice>
        <Submit busy={isLoading} disabled={isLoading || otp.some((d) => !d)}>Sign in</Submit>
        <Resend seconds={resendTimer} onClick={handleResend} disabled={isLoading} />
      </form>
    </AuthFrame>
  )
}
