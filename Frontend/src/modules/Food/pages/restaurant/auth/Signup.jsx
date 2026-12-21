import { useState } from "react"
import { Link, useNavigate } from "react-router-dom"
import { restaurantAPI } from "@food/api"
import { clearModuleAuth } from "@food/utils/auth"
import { isSellerApp } from "@food/utils/sellerApp"
import AuthFrame, { Field, Notice, Submit } from "../../../../auth/AuthFrame"

export default function RestaurantSignup() {
  const navigate = useNavigate()

  const [formData, setFormData] = useState({
    phone: "",
    countryCode: "+91",
    name: "",
  })
  const [errors, setErrors] = useState({
    phone: "",
    name: "",
  })
  const [isLoading, setIsLoading] = useState(false)
  const [apiError, setApiError] = useState("")
  const validatePhone = (phone) => {
    if (!phone || phone.trim() === "") return "Phone number required"
    const digitsOnly = phone.replace(/\D/g, "")
    if (digitsOnly.length !== 10) return "Must be 10 digits"
    if (!["6", "7", "8", "9"].includes(digitsOnly[0])) return "Invalid number"
    return ""
  }

  const validateName = (name) => {
    if (!name.trim()) return "Restaurant name is required"
    if (name.trim().length < 2) return "Must be at least 2 characters"
    if (name.trim().length > 50) return "Must be less than 50 characters"
    return ""
  }

  const handlePhoneChange = (e) => {
    const value = e.target.value.replace(/\D/g, "").slice(0, 10)
    setFormData((prev) => ({ ...prev, phone: value }))
    if (errors.phone) setErrors((prev) => ({ ...prev, phone: validatePhone(value) }))
  }

  const handleNameChange = (e) => {
    const value = e.target.value
    setFormData((prev) => ({ ...prev, name: value }))
    if (errors.name) setErrors((prev) => ({ ...prev, name: validateName(value) }))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    setIsLoading(true)
    setApiError("")

    // Validate
    let hasErrors = false
    const newErrors = { phone: "", name: "" }

    const phoneError = validatePhone(formData.phone)
    newErrors.phone = phoneError
    if (phoneError) hasErrors = true

    const nameError = validateName(formData.name)
    newErrors.name = nameError
    if (nameError) hasErrors = true

    setErrors(newErrors)

    if (hasErrors) {
      setIsLoading(false)
      return
    }

    const fullPhone = `${formData.countryCode} ${formData.phone}`.trim()

    try {
      // Registering is a new seller: drop any session already in this browser,
      // or onboarding opens inside the previous seller's panel.
      clearModuleAuth("restaurant")
      await restaurantAPI.sendOTP(fullPhone, "register")
      const authData = {
        method: "phone",
        phone: fullPhone,
        name: formData.name,
        isSignUp: true,
        module: "restaurant",
      }
      sessionStorage.setItem("restaurantAuthData", JSON.stringify(authData))
      navigate("/food/restaurant/otp")
    } catch (error) {
      setApiError(error?.response?.data?.message || error?.response?.data?.error || "Failed to send OTP.")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <AuthFrame
      tone="green"
      art="food"
      heading="Your kitchen, online."
      line="We check every application before it goes live."
      title="Register your restaurant"
      intro="We'll send a code to your mobile. This number becomes your sign-in."
      home={isSellerApp() ? "" : "/"}
      legal="?role=restaurant"
    >
      <form onSubmit={handleSubmit} noValidate>
        <Field label="Restaurant name" type="text" name="name" autoComplete="organization" value={formData.name} onChange={handleNameChange} error={errors.name} />
        <Field
          label="Owner's mobile number"
          prefix="+91"
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          placeholder="10-digit number"
          value={formData.phone}
          onChange={handlePhoneChange}
          error={errors.phone}
        />
        <Notice>{apiError}</Notice>
        <Submit busy={isLoading} disabled={isLoading || formData.phone.length !== 10 || formData.name.trim().length < 2}>Send code</Submit>
        <p className="qd-auth-note">Already registered? <Link to="/food/restaurant/login">Sign in</Link></p>
      </form>
    </AuthFrame>
  )
}
