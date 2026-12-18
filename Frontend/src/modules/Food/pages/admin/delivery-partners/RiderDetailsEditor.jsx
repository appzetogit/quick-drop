import { useState } from "react"
import { Loader2, Pencil, Upload, X } from "lucide-react"
import { adminAPI, uploadAPI } from "@food/api"

/**
 * Correct a rider's own details after sign-up: name, contact, address, ID
 * numbers, payout details and document photos. Vehicle and services have their
 * own editor (VehicleServicesEditor). Accepts the admin details shape
 * (getDeliveryPartnerById) and reports the saved raw record to onSaved.
 */

const fromPartner = (p = {}) => ({
  name: p.name || "",
  phone: String(p.phone || "").replace(/\D/g, "").slice(-10),
  email: p.email || "",
  address: p.location?.addressLine1 || p.address || "",
  city: p.location?.city || p.city || "",
  state: p.location?.state || p.state || "",
  panNumber: p.documents?.pan?.number || p.panNumber || "",
  aadharNumber: p.documents?.aadhar?.number || p.aadharNumber || "",
  drivingLicenseNumber: p.documents?.drivingLicense?.number || p.drivingLicenseNumber || "",
  bankAccountHolderName: p.documents?.bankDetails?.accountHolderName || p.bankAccountHolderName || "",
  bankAccountNumber: p.documents?.bankDetails?.accountNumber || p.bankAccountNumber || "",
  bankIfscCode: p.documents?.bankDetails?.ifscCode || p.bankIfscCode || "",
  bankName: p.documents?.bankDetails?.bankName || p.bankName || "",
  upiId: p.upiId || "",
  profilePhoto: p.profileImage?.url || p.profilePhoto || "",
  aadharPhoto: p.documents?.aadhar?.document || p.aadharPhoto || "",
  panPhoto: p.documents?.pan?.document || p.panPhoto || "",
  drivingLicensePhoto: p.documents?.drivingLicense?.document || p.drivingLicensePhoto || "",
})

const SECTIONS = [
  {
    title: "Personal",
    fields: [
      ["name", "Full name"],
      ["phone", "Phone (used to sign in)", "tel"],
      ["email", "Email", "email"],
      ["address", "Address"],
      ["city", "City"],
      ["state", "State"],
    ],
  },
  {
    title: "ID numbers",
    fields: [
      ["panNumber", "PAN number"],
      ["aadharNumber", "Aadhaar number"],
      ["drivingLicenseNumber", "Driving licence number"],
    ],
  },
  {
    title: "Payout details",
    note: "Changing these pauses the rider's withdrawals for 24 hours, the same as when they change them.",
    fields: [
      ["bankAccountHolderName", "Account holder name"],
      ["bankAccountNumber", "Account number"],
      ["bankIfscCode", "IFSC code"],
      ["bankName", "Bank name"],
      ["upiId", "UPI ID"],
    ],
  },
]

const PHOTOS = [
  ["profilePhoto", "Profile photo"],
  ["aadharPhoto", "Aadhaar card"],
  ["panPhoto", "PAN card"],
  ["drivingLicensePhoto", "Driving licence"],
]

const input = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100"

export default function RiderDetailsEditor({ partner, onSaved }) {
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(() => fromPartner(partner))
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState("")
  const [error, setError] = useState("")
  const [done, setDone] = useState("")

  const start = () => {
    setForm(fromPartner(partner))
    setError("")
    setDone("")
    setOpen(true)
  }

  const upload = async (field, file) => {
    if (!file) return
    setUploading(field)
    setError("")
    try {
      const res = await uploadAPI.uploadMedia(file, { folder: "delivery/documents" })
      const url = res?.data?.data?.url || res?.data?.url
      if (!url) throw new Error("Upload failed")
      setForm((f) => ({ ...f, [field]: url }))
    } catch (e) {
      setError(e?.response?.data?.message || e.message || "Upload failed")
    } finally {
      setUploading("")
    }
  }

  const save = async (e) => {
    e.preventDefault()
    const before = fromPartner(partner)
    const changed = Object.fromEntries(Object.entries(form).filter(([k, v]) => String(v).trim() !== String(before[k]).trim()))
    if (!Object.keys(changed).length) {
      setOpen(false)
      return
    }
    setSaving(true)
    setError("")
    try {
      const res = await adminAPI.updateDeliveryPartnerDetails(partner._id, changed)
      const saved = res?.data?.data || {}
      setDone("Details saved.")
      setOpen(false)
      onSaved?.(saved, changed)
    } catch (err) {
      setError(err?.response?.data?.message || err.message || "Could not save the details")
    } finally {
      setSaving(false)
    }
  }

  if (!open) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
        <div>
          <p className="text-sm font-semibold text-slate-800">Rider details</p>
          <p className="text-xs text-slate-500">{done || "Name, phone, address, ID numbers, payout details and documents."}</p>
        </div>
        <button type="button" onClick={start} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">
          <Pencil className="h-4 w-4" /> Edit details
        </button>
      </div>
    )
  }

  return (
    <form onSubmit={save} className="space-y-5 rounded-xl border border-blue-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold text-slate-800">Edit rider details</p>
        <button type="button" onClick={() => setOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100" aria-label="Close editor">
          <X className="h-4 w-4" />
        </button>
      </div>

      {SECTIONS.map((section) => (
        <fieldset key={section.title}>
          <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{section.title}</legend>
          {section.note && <p className="mb-2 text-xs text-amber-700">{section.note}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            {section.fields.map(([field, label, type]) => (
              <label key={field} className="text-xs font-medium text-slate-600">
                {label}
                <input
                  type={type || "text"}
                  value={form[field]}
                  onChange={(e) => setForm((f) => ({ ...f, [field]: e.target.value }))}
                  className={`${input} mt-1`}
                  inputMode={field === "phone" || field === "aadharNumber" || field === "bankAccountNumber" ? "numeric" : undefined}
                />
              </label>
            ))}
          </div>
        </fieldset>
      ))}

      <fieldset>
        <legend className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Documents</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {PHOTOS.map(([field, label]) => (
            <div key={field} className="flex items-center gap-3 rounded-lg border border-slate-200 p-2">
              {form[field] ? (
                <a href={form[field]} target="_blank" rel="noreferrer">
                  <img src={form[field]} alt={label} className="h-12 w-12 rounded object-cover" />
                </a>
              ) : (
                <div className="h-12 w-12 rounded bg-slate-100" />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-slate-700">{label}</p>
                <label className="mt-1 inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-blue-600 hover:underline">
                  {uploading === field ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />}
                  {form[field] ? "Replace" : "Upload"}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => upload(field, e.target.files?.[0])} disabled={!!uploading} />
                </label>
              </div>
            </div>
          ))}
        </div>
      </fieldset>

      {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100">Cancel</button>
        <button type="submit" disabled={saving || !!uploading} className="inline-flex items-center gap-1.5 rounded-lg bg-green-600 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-50">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />} Save details
        </button>
      </div>
    </form>
  )
}
