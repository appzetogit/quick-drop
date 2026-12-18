import { useEffect, useState } from "react"
import { Check, Crosshair, Home, MapPin, Plus } from "lucide-react"
import { Button, Modal, Spinner, cx } from "./ui"
import { api, errorText } from "../lib/api"
import { addressLatLng, addressLine, detectZone, getBrowserPosition, reverseGeocode } from "../lib/geo"
import { useLocationStore } from "../lib/stores"
import { useSession } from "../lib/session"
import AddressForm from "./AddressForm"

/** Apply a point (and optionally a saved address) as the shopping location. */
export async function applyLocation({ lat, lng, label, address = null }) {
  const zone = await detectZone(lat, lng)
  useLocationStore.getState().set({ lat, lng, label, address, ...zone })
  return zone
}

export function useSavedAddresses(enabled) {
  const [state, setState] = useState({ loading: false, list: [], error: "" })
  const load = async () => {
    setState((s) => ({ ...s, loading: true, error: "" }))
    try {
      const d = await api("/food/user/addresses")
      setState({ loading: false, list: d?.addresses || [], error: "" })
    } catch (e) {
      setState({ loading: false, list: [], error: errorText(e) })
    }
  }
  useEffect(() => {
    if (enabled) load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled])
  return { ...state, reload: load }
}

export default function LocationDialog({ open, onOpenChange }) {
  const { signedIn } = useSession()
  const current = useLocationStore()
  const saved = useSavedAddresses(open && signedIn)
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [adding, setAdding] = useState(false)

  const useCurrent = async () => {
    setBusy("gps")
    setError("")
    try {
      const { lat, lng } = await getBrowserPosition()
      const place = await reverseGeocode(lat, lng)
      await applyLocation({ lat, lng, label: place?.area || place?.city || place?.formatted || "Current location" })
      onOpenChange(false)
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy("")
    }
  }

  const pick = async (a) => {
    const point = addressLatLng(a)
    if (!point) {
      setError("This address has no map pin. Edit it in the app or add it again here.")
      return
    }
    setBusy(a._id)
    try {
      await applyLocation({ ...point, label: `${a.label || "Address"} · ${a.city || a.street || ""}`, address: a })
      onOpenChange(false)
    } finally {
      setBusy("")
    }
  }

  return (
    <Modal open={open} onOpenChange={(v) => { setAdding(false); onOpenChange(v) }} title={adding ? "Add a delivery address" : "Where should we deliver?"} description={adding ? "" : "Pick a saved address or use where you are now."}>
      {adding ? (
        <AddressForm
          onCancel={() => setAdding(false)}
          onSaved={async (a) => {
            await saved.reload()
            setAdding(false)
            await pick(a)
          }}
        />
      ) : (
        <div className="space-y-4">
          <button
            type="button"
            onClick={useCurrent}
            disabled={busy === "gps"}
            className="flex w-full items-center gap-3 rounded-2xl border border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] px-4 py-3 text-left font-semibold text-[var(--ws-accent-ink)] hover:brightness-[0.98]"
          >
            {busy === "gps" ? <Spinner /> : <Crosshair className="h-5 w-5" />}
            Use my current location
          </button>

          {error && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-200">{error}</p>}

          {signedIn ? (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-500 dark:text-slate-400">Saved addresses</h3>
                <Button variant="ghost" size="sm" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add new</Button>
              </div>
              {saved.loading ? (
                <div className="flex justify-center py-6"><Spinner /></div>
              ) : saved.list.length === 0 ? (
                <p className="rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-500 dark:bg-slate-800 dark:text-slate-400">No saved addresses yet.</p>
              ) : (
                <ul className="space-y-2">
                  {saved.list.map((a) => {
                    const active = current.address?._id === a._id
                    return (
                      <li key={a._id}>
                        <button
                          type="button"
                          onClick={() => pick(a)}
                          className={cx(
                            "flex w-full items-start gap-3 rounded-2xl border px-4 py-3 text-left transition hover:border-[var(--ws-accent)]",
                            active ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 dark:border-slate-700",
                          )}
                        >
                          {a.label === "Home" ? <Home className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" /> : <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-slate-500" />}
                          <span className="min-w-0 flex-1">
                            <span className="block font-semibold text-slate-900 dark:text-white">{a.label || "Address"}</span>
                            <span className="block text-sm text-slate-500 dark:text-slate-400">{addressLine(a)}</span>
                          </span>
                          {busy === a._id ? <Spinner /> : active && <Check className="h-5 w-5 text-[var(--ws-accent)]" />}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-500 dark:text-slate-400">Sign in to use your saved addresses.</p>
          )}
        </div>
      )}
    </Modal>
  )
}
