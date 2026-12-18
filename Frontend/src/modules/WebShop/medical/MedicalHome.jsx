import { useEffect, useMemo, useRef, useState } from "react"
import { Link, useNavigate, useOutletContext } from "react-router-dom"
import { Clock, FileText, MapPin, MapPinOff, Phone, Pill, Plus, Radio, Star, Upload, X } from "lucide-react"
import { api, apiUpload, errorText } from "../lib/api"
import { dateTime } from "../lib/format"
import { addressLatLng, addressLine, toOrderAddress } from "../lib/geo"
import { useLocationStore } from "../lib/stores"
import { storedUser, useSession, useSignIn } from "../lib/session"
import { Badge, Button, Card, EmptyState, ErrorState, Modal, Skeleton, Spinner, cx } from "../components/ui"
import { useSavedAddresses } from "../components/LocationDialog"
import AddressForm from "../components/AddressForm"

const MAX_MB = 10
const REQUEST_STATUS = {
  open: { label: "Waiting for a pharmacy", tone: "warn" },
  claimed: { label: "Accepted by a pharmacy", tone: "good" },
  expired: { label: "No pharmacy accepted", tone: "bad" },
  cancelled: { label: "Cancelled", tone: "neutral" },
}

/** Pick a file, upload it at once, show what was sent. */
function PrescriptionPicker({ value, onChange }) {
  const input = useRef(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [name, setName] = useState("")

  const choose = async (file) => {
    if (!file) return
    setError("")
    if (!/^image\//.test(file.type) && file.type !== "application/pdf") return setError("Upload a photo or a PDF of the prescription.")
    if (file.size > MAX_MB * 1024 * 1024) return setError(`That file is over ${MAX_MB} MB. Take a smaller photo.`)
    setBusy(true)
    try {
      const url = await apiUpload("/qc/uploads/document", file)
      setName(file.name)
      onChange(url)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
      if (input.current) input.current.value = ""
    }
  }

  const isPdf = /\.pdf(\?|$)/i.test(value || "") || /\.pdf$/i.test(name)
  return (
    <div>
      {value ? (
        <div className="flex items-center gap-4 rounded-2xl border border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] p-3">
          {isPdf ? (
            <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-white text-[var(--ws-accent-ink)]"><FileText className="h-8 w-8" /></div>
          ) : (
            <img src={value} alt="Your prescription" className="h-16 w-16 rounded-xl object-cover" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">{name || "Prescription uploaded"}</p>
            <a href={value} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[var(--ws-accent-ink)] underline">View</a>
          </div>
          <Button variant="ghost" size="sm" onClick={() => { onChange(""); setName("") }} aria-label="Remove prescription"><X className="h-4 w-4" /></Button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
          className="flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 px-6 py-10 text-center transition hover:border-[var(--ws-accent)] hover:bg-[var(--ws-accent-soft)] dark:border-slate-700"
          data-testid="prescription-pick"
        >
          {busy ? <Spinner className="h-8 w-8" /> : <Upload className="h-8 w-8 text-[var(--ws-accent)]" />}
          <span className="font-semibold">{busy ? "Uploading…" : "Upload your prescription"}</span>
          <span className="text-sm text-slate-500">A clear photo or PDF, up to {MAX_MB} MB</span>
        </button>
      )}
      <input ref={input} type="file" accept="image/*,application/pdf" className="hidden" aria-label="Prescription file" onChange={(e) => choose(e.target.files?.[0])} data-testid="prescription-input" />
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  )
}

function PharmacyCard({ p, selected, onSelect, selectable }) {
  const usable = selectable && p.isWithinRequestRadius !== false && p.isAcceptingOrders !== false
  return (
    <label
      className={cx(
        "flex items-start gap-3 rounded-2xl border p-4 transition",
        usable ? "cursor-pointer hover:border-slate-300" : "cursor-default",
        selected ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 dark:border-slate-700",
        !usable && selectable && "opacity-60",
      )}
      data-testid="pharmacy-card"
    >
      {selectable && <input type="radio" name="pharmacy" className="mt-1 h-4 w-4 accent-[var(--ws-accent)]" checked={selected} disabled={!usable} onChange={onSelect} aria-label={p.name} />}
      {p.profileImage ? (
        <img src={typeof p.profileImage === "string" ? p.profileImage : p.profileImage?.url} alt="" className="h-12 w-12 shrink-0 rounded-xl object-cover" />
      ) : (
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]"><Pill className="h-6 w-6" /></div>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{p.name}</span>
          {p.is24x7 && <Badge tone="good">24×7</Badge>}
          {p.isAcceptingOrders === false && <Badge tone="bad">Closed now</Badge>}
          {selectable && p.isAcceptingOrders !== false && p.isWithinRequestRadius === false && <Badge>Too far</Badge>}
        </span>
        <span className="mt-0.5 block text-sm text-slate-500">
          {[p.area, p.city].filter(Boolean).join(", ")}
          {Number.isFinite(Number(p.distanceKm)) && p.distanceKm !== null ? ` · ${Number(p.distanceKm).toFixed(1)} km` : ""}
        </span>
        <span className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
          {Number(p.rating) > 0 && <span className="flex items-center gap-1"><Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />{Number(p.rating).toFixed(1)}</span>}
          {p.estimatedDeliveryTimeMinutes ? <span className="flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{p.estimatedDeliveryTimeMinutes} min</span> : null}
          {p.phone && <a href={`tel:${p.phone}`} className="flex items-center gap-1 font-semibold text-[var(--ws-accent-ink)]"><Phone className="h-3.5 w-3.5" /> Call</a>}
        </span>
      </span>
    </label>
  )
}

function Requests({ list, onCancel, cancelling }) {
  if (!list.length) return null
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="mb-4 text-lg font-semibold">Your prescription requests</h2>
      <ul className="space-y-3">
        {list.map((r) => {
          const s = REQUEST_STATUS[r.status] || { label: r.status, tone: "neutral" }
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 p-3 dark:border-slate-700" data-testid="request-row">
              <FileText className="h-5 w-5 text-slate-400" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">Sent to {r.invitedCount || 0} pharmacies <Badge tone={s.tone}>{s.label}</Badge></span>
                <span className="block text-xs text-slate-500">{dateTime(r.createdAt)}{r.status === "open" && r.expiresAt ? ` · waits until ${dateTime(r.expiresAt)}` : ""}</span>
              </span>
              {r.status === "open" && <Button variant="outline" size="sm" loading={cancelling === r.id} onClick={() => onCancel(r.id)}>Cancel</Button>}
              {r.status === "claimed" && r.orderId && <Link to={`/order/orders/${r.orderId}?m=medical`} className="text-sm font-semibold text-[var(--ws-accent-ink)] underline">View order</Link>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

export default function MedicalHome() {
  const { openLocation, services } = useOutletContext()
  const navigate = useNavigate()
  const { signedIn } = useSession()
  const signIn = useSignIn()
  const { lat, lng, address: shopAddress } = useLocationStore()
  const saved = useSavedAddresses(signedIn)
  const [info, setInfo] = useState({ loading: true, error: "", pharmacies: [], broadcastEnabled: false, broadcastCount: 0, radiusKm: null })
  const [prescription, setPrescription] = useState("")
  const [mode, setMode] = useState("")
  const [pharmacyId, setPharmacyId] = useState("")
  const [addressId, setAddressId] = useState(shopAddress?._id || "")
  const [addOpen, setAddOpen] = useState(false)
  const [note, setNote] = useState("")
  const [openOnly, setOpenOnly] = useState(false)
  const [only24, setOnly24] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState("")
  const [requests, setRequests] = useState([])
  const [cancelling, setCancelling] = useState("")
  const svc = services?.medical

  const loadPharmacies = async () => {
    if (lat == null) return
    setInfo((s) => ({ ...s, loading: true, error: "" }))
    try {
      if (signedIn) {
        const d = await api("/qc/medical/pharmacies", { query: { lat, lng } })
        setInfo({ loading: false, error: "", pharmacies: d?.pharmacies || [], broadcastEnabled: !!d?.broadcastEnabled, broadcastCount: Number(d?.broadcastCount) || 0, radiusKm: d?.radiusKm ?? null })
      } else {
        const d = await api("/qc/restaurant/restaurants", { query: { storeType: "pharmacy", lat, lng, limit: 30 }, auth: false })
        const pharmacies = (d?.restaurants || []).map((r) => ({
          id: r._id, name: r.restaurantName, area: r.location?.area, city: r.location?.city, rating: r.rating,
          profileImage: r.profileImage, isAcceptingOrders: r.isAcceptingOrders !== false && r.isOpenNow !== false,
          estimatedDeliveryTimeMinutes: r.estimatedDeliveryTimeMinutes,
        }))
        setInfo({ loading: false, error: "", pharmacies, broadcastEnabled: false, broadcastCount: 0, radiusKm: null })
      }
    } catch (e) {
      setInfo((s) => ({ ...s, loading: false, error: errorText(e) }))
    }
  }

  const loadRequests = async () => {
    if (!signedIn) return
    try {
      const d = await api("/qc/medical/requests", { query: { limit: 10 } })
      setRequests(d?.requests || [])
    } catch {
      // The list is a convenience; the page works without it.
    }
  }

  useEffect(() => {
    loadPharmacies()
    loadRequests()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lat, lng, signedIn])

  // Keep an open request's status live (a pharmacy may accept it any moment).
  const anyOpen = requests.some((r) => r.status === "open")
  useEffect(() => {
    if (!anyOpen) return undefined
    const t = setInterval(loadRequests, 15000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyOpen])

  useEffect(() => {
    if (addressId || !saved.list.length) return
    const pick = saved.list.find((a) => a._id === shopAddress?._id) || saved.list.find((a) => a.isDefault) || saved.list[0]
    if (pick) setAddressId(pick._id)
  }, [saved.list, addressId, shopAddress])

  // Default to sending to everyone when the admin allows it, else to one pharmacy.
  useEffect(() => {
    if (!mode && !info.loading) setMode(info.broadcastEnabled && info.broadcastCount > 0 ? "all" : "one")
  }, [info.loading, info.broadcastEnabled, info.broadcastCount, mode])

  const shown = useMemo(
    () => info.pharmacies.filter((p) => (!openOnly || p.isAcceptingOrders !== false) && (!only24 || p.is24x7)),
    [info.pharmacies, openOnly, only24],
  )
  const address = saved.list.find((a) => a._id === addressId) || null

  const send = async () => {
    setError("")
    if (!prescription) return setError("Upload your prescription first.")
    if (!address) return setError("Choose a delivery address.")
    if (!addressLatLng(address)) return setError("This address has no map pin. Add it again with the pin on the map.")
    if (mode === "one" && !pharmacyId) return setError("Choose a pharmacy, or send it to all nearby pharmacies.")
    const user = storedUser() || {}
    const body = {
      prescriptionImage: prescription,
      address: { ...toOrderAddress(address), name: user.name || "", fullName: user.name || "", phone: address.phone || user.phone || "" },
      note: note.trim() || undefined,
      customerName: user.name || "",
      customerPhone: address.phone || user.phone || "",
    }
    setSending(true)
    try {
      if (mode === "all") {
        await api("/qc/medical/requests", { method: "POST", body })
        setPrescription("")
        setNote("")
        await loadRequests()
      } else {
        const d = await api("/qc/orders/prescription", { method: "POST", body: { ...body, restaurantId: pharmacyId } })
        const order = d?.order || d
        navigate(`/order/orders/${order?._id || order?.id}?m=medical&placed=1`)
      }
    } catch (e) {
      setError(errorText(e))
    } finally {
      setSending(false)
    }
  }

  const cancelRequest = async (id) => {
    setCancelling(id)
    try {
      await api(`/qc/medical/requests/${id}/cancel`, { method: "POST" })
      await loadRequests()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setCancelling("")
    }
  }

  if (lat == null) {
    return <EmptyState icon={MapPinOff} title="Where should we deliver?" text="Set your location to see pharmacies near you." action={<Button onClick={openLocation}>Set location</Button>} />
  }

  const notHere = svc && (svc.inZone === false || svc.visible === false)

  return (
    <div className="space-y-8">
      <div className="rounded-[28px] bg-gradient-to-r from-[var(--ws-hero-from)] to-[var(--ws-hero-to)] px-6 py-10 text-white sm:px-10">
        <Pill className="h-9 w-9 text-white/80" aria-hidden />
        <h1 className="mt-3 text-3xl font-bold sm:text-4xl">Medicines, delivered</h1>
        <p className="mt-2 max-w-xl text-white/80">Upload your prescription. A pharmacy near you prepares the bill, you approve it, and we deliver.</p>
      </div>

      {notHere && (
        <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {svc.disabledMessage || "Medicine delivery isn't available at your location yet."}
        </p>
      )}

      {signedIn && <Requests list={requests} onCancel={cancelRequest} cancelling={cancelling} />}

      <div className={cx("grid gap-6", signedIn && "lg:grid-cols-[1fr_380px]")}>
        <div className="space-y-6">
          <Card className="p-5 sm:p-6">
            <h2 className="mb-4 text-lg font-semibold">1. Your prescription</h2>
            {signedIn ? (
              <PrescriptionPicker value={prescription} onChange={setPrescription} />
            ) : (
              <div className="flex flex-col items-start gap-3 rounded-2xl bg-slate-50 p-5 dark:bg-slate-800">
                <p className="text-sm text-slate-600 dark:text-slate-300">Sign in to upload a prescription and order medicines.</p>
                <Button onClick={signIn}>Sign in</Button>
              </div>
            )}
          </Card>

          <Card className="p-5 sm:p-6">
            <h2 className="mb-4 text-lg font-semibold">2. Who should prepare it?</h2>
            {signedIn && info.broadcastEnabled && info.broadcastCount > 0 && (
              <div className="mb-4 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Send to">
                <button type="button" role="radio" aria-checked={mode === "all"} onClick={() => setMode("all")} className={cx("rounded-2xl border p-4 text-left", mode === "all" ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 dark:border-slate-700")}>
                  <span className="flex items-center gap-2 font-semibold"><Radio className="h-4 w-4" /> All nearby pharmacies</span>
                  <span className="mt-1 block text-sm text-slate-500">Sent to {info.broadcastCount} open {info.broadcastCount === 1 ? "pharmacy" : "pharmacies"}{info.radiusKm ? ` within ${info.radiusKm} km` : ""}; the first to accept prepares it.</span>
                </button>
                <button type="button" role="radio" aria-checked={mode === "one"} onClick={() => setMode("one")} className={cx("rounded-2xl border p-4 text-left", mode === "one" ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 dark:border-slate-700")}>
                  <span className="flex items-center gap-2 font-semibold"><Pill className="h-4 w-4" /> A pharmacy I choose</span>
                  <span className="mt-1 block text-sm text-slate-500">Pick one from the list below.</span>
                </button>
              </div>
            )}

            {(mode === "one" || !signedIn) && (
              <>
                <div className="mb-3 flex flex-wrap gap-2">
                  {[["Open now", openOnly, setOpenOnly], ["24×7", only24, setOnly24]].map(([label, on, set]) => (
                    <button key={label} type="button" aria-pressed={on} onClick={() => set(!on)} className={cx("rounded-full border px-3.5 py-1.5 text-sm font-semibold", on ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]" : "border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300")}>{label}</button>
                  ))}
                </div>
                {info.error ? (
                  <ErrorState text={info.error} onRetry={loadPharmacies} />
                ) : info.loading ? (
                  <div className="space-y-3">{Array.from({ length: 3 }, (_, n) => <Skeleton key={n} className="h-20" />)}</div>
                ) : shown.length === 0 ? (
                  <EmptyState icon={Pill} title="No pharmacies near you yet" text="We're adding pharmacies in your area. Try another address." />
                ) : (
                  <div className="space-y-3" role="radiogroup" aria-label="Pharmacy">
                    {shown.map((p) => <PharmacyCard key={p.id} p={p} selectable={signedIn} selected={pharmacyId === String(p.id)} onSelect={() => setPharmacyId(String(p.id))} />)}
                  </div>
                )}
              </>
            )}
          </Card>
        </div>

        {signedIn && (
          <aside className="space-y-4 lg:sticky lg:top-36 lg:self-start">
            <Card className="p-5">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-lg font-semibold"><MapPin className="h-5 w-5 text-[var(--ws-accent)]" /> 3. Deliver to</h2>
                <Button variant="ghost" size="sm" onClick={() => setAddOpen(true)}><Plus className="h-4 w-4" /> Add</Button>
              </div>
              {saved.loading ? (
                <div className="flex justify-center py-4"><Spinner /></div>
              ) : saved.list.length === 0 ? (
                <p className="text-sm text-slate-500">No saved addresses. <button type="button" className="font-semibold underline" onClick={() => setAddOpen(true)}>Add one</button>.</p>
              ) : (
                <div className="space-y-2" role="radiogroup" aria-label="Delivery address">
                  {saved.list.map((a) => (
                    <button key={a._id} type="button" role="radio" aria-checked={a._id === addressId} onClick={() => setAddressId(a._id)} className={cx("w-full rounded-2xl border p-3 text-left", a._id === addressId ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 dark:border-slate-700")}>
                      <span className="block text-sm font-semibold">{a.label || "Address"}</span>
                      <span className="block text-xs text-slate-500">{addressLine(a)}</span>
                    </button>
                  ))}
                </div>
              )}
              <label className="mt-4 block text-sm font-semibold">Note for the pharmacy (optional)
                <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} placeholder="e.g. need only 5 days of tablets" className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-normal outline-none focus:border-[var(--ws-accent)] dark:border-slate-600 dark:bg-slate-900" />
              </label>
              {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
              <Button size="lg" className="mt-4 w-full" onClick={send} loading={sending} disabled={notHere} data-testid="send-prescription">
                {mode === "all" ? "Send to nearby pharmacies" : "Send to pharmacy"}
              </Button>
              <p className="mt-3 text-xs text-slate-500">Nothing is charged now. The pharmacy sends you a bill to approve; pay online or in cash on delivery.</p>
            </Card>
          </aside>
        )}
      </div>

      <Modal open={addOpen} onOpenChange={setAddOpen} title="Add a delivery address">
        <AddressForm onCancel={() => setAddOpen(false)} onSaved={async (a) => { await saved.reload(); if (a?._id) setAddressId(a._id); setAddOpen(false) }} />
      </Modal>
    </div>
  )
}
