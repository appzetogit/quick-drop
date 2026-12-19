import { apiBase } from "../lib/api"
import { addressLatLng } from "../lib/geo"

/** Rules for home services, kept in step with the app and the server (modules/serviceProvider). */

const money = (n) => Math.round((Number(n) || 0) * 100) / 100

/** Admin images are absolute URLs or paths on the API's own host. */
export const mediaUrl = (v) => {
  const s = String(v || "").trim()
  if (!s || /^(https?:|data:)/i.test(s)) return s
  return `${new URL(apiBase()).origin}/${s.replace(/^\//, "")}`
}

/**
 * The catalogue falls back to listing a brand itself when it has no services;
 * those rows have no service behind them and the server refuses to book them.
 */
export const isBookable = (s) =>
  /^[a-f0-9]{24}$/i.test(String(s?.id || "")) && String(s.id) !== String(s.brandId) && Number(s.basePrice) > 0

/**
 * What the booking costs. The server never charges less than the listed price
 * plus its GST, so that is the price shown. The visiting charge is the admin's
 * setting, and an unpaid cancellation fee is collected with the next booking.
 */
export function billFor(service, quantity = 1, { visiting = 0, penalty = 0 } = {}) {
  const items = money(Number(service?.basePrice || 0) * quantity)
  const tax = money((items * Number(service?.gstPercentage || 0)) / 100)
  const visitingCharges = money(visiting)
  const due = money(penalty)
  return { items, tax, visitingCharges, penalty: due, total: money(items + tax + visitingCharges + due) }
}

/** The app's two-hour arrival windows: [start, end, start hour]. */
export const SLOTS = [
  ["08:00 AM", "10:00 AM", 8],
  ["10:00 AM", "12:00 PM", 10],
  ["12:00 PM", "02:00 PM", 12],
  ["02:00 PM", "04:00 PM", 14],
  ["04:00 PM", "06:00 PM", 16],
  ["06:00 PM", "08:00 PM", 18],
]

/** A window that has already started can't be booked. */
export const slotOpen = (day, slot, now = new Date()) => {
  const start = new Date(day)
  start.setHours(slot[2], 0, 0, 0)
  return start > now
}

/** The next 14 days, leaving out today once its last window has started. */
export function bookableDays(now = new Date()) {
  const days = Array.from({ length: 14 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i))
  return days.filter((d) => SLOTS.some((s) => slotOpen(d, s, now)))
}

/** { day, slot } as the booking and reschedule endpoints want it. */
export const scheduleBody = ({ day, slot }) => ({
  scheduledDate: day.toISOString(),
  scheduledTime: slot[0],
  timeSlot: { start: slot[0], end: slot[1] },
})

/** A saved address in the shape services use (pincode, not zipCode). */
export function toServiceAddress(a, pincode) {
  return {
    type: String(a?.label || "home").toLowerCase(),
    addressLine1: a?.street || "",
    addressLine2: a?.additionalDetails || "",
    city: a?.city || "",
    state: a?.state || "",
    pincode: String(pincode || a?.zipCode || "").trim(),
    landmark: "",
    ...(addressLatLng(a) || {}),
  }
}

export const serviceAddressLine = (a) =>
  [a?.addressLine1, a?.addressLine2, a?.landmark && `near ${a.landmark}`, a?.city, a?.state, a?.pincode].filter(Boolean).join(", ")

const STATUS = {
  searching: ["Finding a professional", "warn"],
  requested: ["Waiting for confirmation", "warn"],
  awaiting_payment: ["Payment pending", "warn"],
  pending: ["Pending", "warn"],
  confirmed: ["Confirmed", "info"],
  accepted: ["Confirmed", "info"],
  assigned: ["Professional assigned", "info"],
  journey_started: ["On the way", "accent"],
  visited: ["Arrived", "accent"],
  in_progress: ["Work in progress", "accent"],
  work_done: ["Work done", "good"],
  completed: ["Completed", "good"],
  no_vendors: ["No professional available", "bad"],
  cancelled: ["Cancelled", "bad"],
  rejected: ["Rejected", "bad"],
}
export const bookingStatus = (s) => {
  const hit = STATUS[s]
  return hit ? { label: hit[0], tone: hit[1] } : { label: "Updating", tone: "neutral" }
}

const person = (v) => (v && typeof v === "object" && (v.name || v.businessName) ? v : null)
/** Whoever is coming: the worker if one is assigned, else the business. */
export const partnerOf = (b) => person(b?.workerId) || person(b?.vendorId)

export const isDead = (b) => ["cancelled", "rejected", "no_vendors"].includes(b?.status)
export const isSearching = (b) => ["searching", "requested"].includes(b?.status)
export const isPaid = (b) => ["success", "collected_by_vendor", "plan_covered"].includes(b?.paymentStatus)
/** Worth re-reading: something can still change without the customer. */
export const isOpen = (b) => !isDead(b) && b?.status !== "completed"
export const canCancel = (b) => !isDead(b) && !["work_done", "completed"].includes(b?.status)
/**
 * Not while "confirmed": the server drops a moved confirmed booking back to
 * "pending", which neither the partner search nor the worker picks up again.
 */
export const canReschedule = (b) => ["searching", "requested", "accepted", "assigned"].includes(b?.status)
export const canReview = (b) => ["work_done", "completed"].includes(b?.status) && !Number(b?.rating)

/**
 * When the website offers to take the money. Never before a professional has
 * the job: the booking can still end with nobody available, and the server
 * doesn't refund a payment that lands after that. Pay-after-service waits for
 * the finished bill.
 */
export function canPayNow(b) {
  if (!b || isPaid(b) || b.paymentStatus === "refunded" || isDead(b) || !(Number(b.finalAmount) > 0)) return false
  if (["work_done", "completed"].includes(b.status)) return true
  return !isSearching(b) && Boolean(partnerOf(b)) && ["razorpay", "online", "wallet"].includes(b.paymentMethod)
}

export const STEPS = ["Confirmed", "Professional assigned", "On the way", "Arrived", "Work in progress", "Completed"]
const STEP_OF = { assigned: 1, journey_started: 2, visited: 3, in_progress: 4, work_done: 5, completed: 5 }
export const stepIndex = (s) => STEP_OF[s] ?? 0

const dayLabel = (d) => {
  const date = new Date(d)
  return !d || Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })
}
export const whenLabel = (b) =>
  [dayLabel(b?.scheduledDate), b?.timeSlot?.start && `${b.timeSlot.start} – ${b.timeSlot.end}`].filter(Boolean).join(", ")
