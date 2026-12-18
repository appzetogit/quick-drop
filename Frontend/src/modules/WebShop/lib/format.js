export const rupees = (n, { decimals } = {}) => {
  const v = Number(n)
  if (!Number.isFinite(v)) return "₹0"
  const d = decimals ?? (Number.isInteger(Math.round(v * 100) / 100) ? 0 : 2)
  return `₹${v.toLocaleString("en-IN", { minimumFractionDigits: d, maximumFractionDigits: d })}`
}

export const imageUrl = (v) => {
  if (!v) return ""
  if (typeof v === "string") return v
  return v.url || v.secure_url || ""
}

const STATUS = {
  pending_payment: { label: "Awaiting payment", tone: "warn" },
  created: { label: "Order placed", tone: "info" },
  confirmed: { label: "Accepted by the {store}", tone: "info" },
  preparing: { label: "Being prepared", tone: "info" },
  ready_for_pickup: { label: "Ready for pickup", tone: "info" },
  reached_pickup: { label: "Rider at the {store}", tone: "info" },
  picked_up: { label: "On the way", tone: "info" },
  reached_drop: { label: "Rider has arrived", tone: "info" },
  delivered: { label: "Delivered", tone: "good" },
  cancelled_by_user: { label: "Cancelled by you", tone: "bad" },
  cancelled_by_restaurant: { label: "Cancelled by the {store}", tone: "bad" },
  cancelled_by_admin: { label: "Cancelled", tone: "bad" },
}
/** Status label; `store` is "restaurant" for food and "store" for daily needs. */
export const orderStatus = (s, store = "restaurant") => {
  const hit = STATUS[s]
  if (!hit) return { label: String(s || "").replace(/_/g, " ") || "Unknown", tone: "info" }
  return { ...hit, label: hit.label.replace("{store}", store) }
}

/** The steps of a food order, in order, for the tracking timeline. */
export const ORDER_STEPS = [
  { key: "created", label: "Placed" },
  { key: "confirmed", label: "Accepted" },
  { key: "preparing", label: "Preparing" },
  { key: "picked_up", label: "On the way" },
  { key: "delivered", label: "Delivered" },
]
const STEP_OF = {
  pending_payment: -1, created: 0, confirmed: 1, preparing: 2, ready_for_pickup: 2, reached_pickup: 2,
  picked_up: 3, reached_drop: 3, delivered: 4,
}
export const orderStepIndex = (s) => (s in STEP_OF ? STEP_OF[s] : -1)
export const isCancelled = (s) => String(s || "").startsWith("cancelled")
export const isActiveOrder = (s) => !isCancelled(s) && s !== "delivered" && s !== "pending_payment"

export const dateTime = (iso) => {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
}
