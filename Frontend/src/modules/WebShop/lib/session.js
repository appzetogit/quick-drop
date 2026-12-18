import { useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { clearModuleAuth } from "@food/utils/auth"
import { api, isSignedIn } from "./api"

export const storedUser = () => {
  try {
    return JSON.parse(localStorage.getItem("user_user") || localStorage.getItem("userInfo") || "null")
  } catch {
    return null
  }
}

/** Signed-in state, kept in step with other tabs signing in or out. */
export function useSession() {
  const [state, setState] = useState(() => ({ signedIn: isSignedIn(), user: storedUser() }))
  useEffect(() => {
    const sync = () => setState({ signedIn: isSignedIn(), user: storedUser() })
    window.addEventListener("storage", sync)
    window.addEventListener("ws-session", sync)
    return () => {
      window.removeEventListener("storage", sync)
      window.removeEventListener("ws-session", sync)
    }
  }, [])
  return state
}

/** Send the customer to the shared OTP sign-in, and back here afterwards. */
export function useSignIn() {
  const navigate = useNavigate()
  const location = useLocation()
  return () => navigate("/login", { state: { from: { pathname: location.pathname + location.search } } })
}

export async function signOut() {
  try {
    const refreshToken = localStorage.getItem("user_refreshToken")
    if (refreshToken) await api("/food/auth/logout", { method: "POST", body: { refreshToken } })
  } catch {
    // Signing out locally is what matters.
  }
  clearModuleAuth("user")
  for (const k of ["userToken", "userInfo", "role", "chatRole"]) {
    try {
      localStorage.removeItem(k)
    } catch {
      // ignore
    }
  }
  window.dispatchEvent(new Event("ws-session"))
}
