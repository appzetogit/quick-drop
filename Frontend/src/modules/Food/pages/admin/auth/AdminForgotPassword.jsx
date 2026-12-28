import { useState } from "react"
import { useNavigate } from "react-router-dom"
import AuthFrame, { CodeField, Field, Notice, PasswordField, Resend, Submit } from "../../../../auth/AuthFrame"
import { adminAPI } from "@food/api"

export default function AdminForgotPassword() {
  const navigate = useNavigate()
  const [step, setStep] = useState(1) // 1: email, 2: OTP, 3: new password
  const [email, setEmail] = useState("")
  const [otp, setOtp] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState("")
  const [resendTimer, setResendTimer] = useState(0)

  const handleEmailSubmit = async (e) => {
    e.preventDefault()
    setError("")

    const trimmedEmail = email.trim().toLowerCase()
    if (!trimmedEmail) {
      setError("Email is required")
      return
    }

    setIsLoading(true)
    try {
      await adminAPI.requestForgotPasswordOtp(trimmedEmail)
      setEmail(trimmedEmail)
      setStep(2)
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
    } catch (err) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        "This email is not registered as an admin account or something went wrong."
      setError(message)
    } finally {
      setIsLoading(false)
    }
  }

  const handleOtpSubmit = (e) => {
    e.preventDefault()
    setError("")

    if (otp.length !== 6) {
      setError("Please enter the complete 6-digit OTP")
      return
    }
    setStep(3)
  }

  const handleResendOtp = async () => {
    if (resendTimer > 0) return

    setIsLoading(true)
    setError("")
    try {
      await adminAPI.requestForgotPasswordOtp(email)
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
    } catch (err) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        "Failed to resend OTP. Please try again."
      setError(message)
    } finally {
      setIsLoading(false)
    }
  }

  const handlePasswordSubmit = async (e) => {
    e.preventDefault()
    setError("")

    if (!newPassword || !confirmPassword) {
      setError("Please fill in all fields")
      return
    }

    if (newPassword.length < 6) {
      setError("Password must be at least 6 characters long")
      return
    }

    if (newPassword !== confirmPassword) {
      setError("Passwords do not match")
      return
    }

    setIsLoading(true)
    try {
      await adminAPI.resetPasswordWithOtp(email, otp, newPassword)

      navigate("/admin/login", {
        state: { message: "Password reset successfully. Please login with your new password." },
      })
    } catch (err) {
      const message =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        err?.message ||
        "Failed to reset password. Please try again."
      setError(message)
    } finally {
      setIsLoading(false)
    }
  }

  const STEPS = {
    1: { title: "Reset your password", intro: "Enter your admin email and we'll send you a code.", progress: 0 },
    2: {
      title: "Enter your code",
      intro: <>We sent a 6-digit code to <b>{email}</b>. <button type="button" className="qd-text-btn" onClick={() => { setError(""); setStep(1) }}>Change</button></>,
      progress: 0.4,
    },
    3: { title: "Choose a new password", intro: "Use at least 6 characters.", progress: 0.8 },
  }

  return (
    <AuthFrame
      {...STEPS[step]}
      tone="blue"
      art="parcel"
      heading="Run QuickDrops India."
      line="Orders, partners, money and settings."
      back={{ to: "/admin/login", label: "Back to sign in" }}
    >
      <form onSubmit={step === 1 ? handleEmailSubmit : step === 2 ? handleOtpSubmit : handlePasswordSubmit} noValidate>
        {step === 1 && (
          <Field label="Email" type="email" autoComplete="email" placeholder="admin@example.com" value={email} onChange={(e) => setEmail(e.target.value)} disabled={isLoading} />
        )}
        {step === 2 && <CodeField length={6} value={otp} onChange={setOtp} readOnly={isLoading} autoFocus />}
        {step === 3 && (
          <>
            <PasswordField label="New password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} disabled={isLoading} />
            <PasswordField label="Type it again" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} disabled={isLoading} />
          </>
        )}
        <Notice>{error}</Notice>
        <Submit busy={isLoading} disabled={isLoading || (step === 2 && otp.length !== 6)}>
          {step === 1 ? "Send code" : step === 2 ? "Continue" : "Save new password"}
        </Submit>
        {step === 2 && <Resend seconds={resendTimer} onClick={handleResendOtp} disabled={isLoading} />}
      </form>
    </AuthFrame>
  )
}
