import { useState, useEffect, useMemo, useRef } from "react"
import { Search, Check, Loader2, Ban, RotateCcw, MapPin, User, Phone, X } from "lucide-react"
import { toast } from "sonner"
import { adminAPI } from "@food/api"
import { placeholderInitials } from "@food/utils/imagePlaceholder"
import TablePagination, { usePagination, SCROLL_TABLE_CLASS, STICKY_THEAD_CLASS } from "@food/components/admin/TablePagination"

/**
 * Rejected Restaurants — lists every restaurant whose status is "rejected"
 * (whether rejected at joining or disabled after approval) and lets an admin
 * re-approve it. Approval reuses the same endpoint the Joining Request page
 * uses, so the owner gets the standard approval notification.
 */
export default function RejectedRestaurants() {
  const [restaurants, setRestaurants] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [searchQuery, setSearchQuery] = useState("")
  const [processing, setProcessing] = useState(false)
  const [selected, setSelected] = useState(null)
  const [showApproveDialog, setShowApproveDialog] = useState(false)

  const hasFetchedOnceRef = useRef(false)

  useEffect(() => {
    if (hasFetchedOnceRef.current) return
    hasFetchedOnceRef.current = true
    fetchRejected()
  }, [])

  const fetchRejected = async () => {
    try {
      setLoading(true)
      setError(null)
      const response = await adminAPI.getRestaurants({ status: "rejected", limit: 1000 })
      const data = response?.data?.data
      const list = Array.isArray(data?.restaurants)
        ? data.restaurants
        : Array.isArray(data)
          ? data
          : Array.isArray(response?.data?.restaurants)
            ? response.data.restaurants
            : []
      setRestaurants(list.filter((r) => String(r?.status || "").toLowerCase() === "rejected"))
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || "Failed to load rejected restaurants")
      setRestaurants([])
    } finally {
      setLoading(false)
    }
  }

  const zoneLabel = (r) => {
    const z = r?.zoneId
    return (
      (typeof z === "object" ? z?.name || z?.zoneName : "") ||
      r?.zone ||
      r?.location?.area ||
      r?.location?.city ||
      r?.area ||
      r?.city ||
      "—"
    )
  }

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim()
    if (!q) return restaurants
    return restaurants.filter(
      (r) =>
        r?.restaurantName?.toLowerCase().includes(q) ||
        r?.ownerName?.toLowerCase().includes(q) ||
        String(r?.ownerPhone || "").includes(q),
    )
  }, [restaurants, searchQuery])

  const pagination = usePagination(filtered, {
    storageKey: "rejected-restaurants",
    resetOn: [searchQuery],
  })

  const openApprove = (r) => {
    setSelected(r)
    setShowApproveDialog(true)
  }

  const confirmApprove = async () => {
    if (!selected) return
    const r = selected
    try {
      setProcessing(true)
      await adminAPI.approveRestaurant(r._id)
      await fetchRejected()
      setShowApproveDialog(false)
      setSelected(null)
      toast.success(`${r.restaurantName} approved. They can start receiving orders again.`)
    } catch (err) {
      toast.error(err?.response?.data?.message || "Failed to approve. Please try again.")
    } finally {
      setProcessing(false)
    }
  }

  return (
    <div className="p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-col gap-1 mb-6">
        <div className="flex items-center gap-2">
          <Ban className="w-6 h-6 text-red-500" />
          <h1 className="text-2xl font-bold text-gray-900">Rejected Restaurants</h1>
        </div>
        <p className="text-sm text-gray-500">
          Restaurants that were rejected or disabled. Approve one to bring it back online.
        </p>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by name, owner or phone"
            className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
          />
        </div>
        <span className="text-sm font-medium text-gray-600">
          {filtered.length} rejected
        </span>
      </div>

      {/* Content */}
      <div className="bg-white rounded-xl border border-gray-100 shadow-sm">
        {loading ? (
          <div className="flex items-center justify-center py-20 text-gray-500">
            <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading rejected restaurants…
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3">
            <p className="text-sm text-red-500">{error}</p>
            <button
              onClick={fetchRejected}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-gray-100 text-gray-700 text-sm font-medium hover:bg-gray-200"
            >
              <RotateCcw className="w-4 h-4" /> Retry
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Check className="w-10 h-10 text-emerald-500 mb-2" />
            <p className="text-sm font-medium text-gray-700">No rejected restaurants</p>
            <p className="text-xs text-gray-400 mt-1">Everything is approved or pending.</p>
          </div>
        ) : (
          <>
            <div className={SCROLL_TABLE_CLASS}>
              <table className="w-full text-sm">
                <thead className={STICKY_THEAD_CLASS}>
                  <tr className="text-left text-gray-500">
                    <th className="px-4 py-3 font-semibold">Restaurant</th>
                    <th className="px-4 py-3 font-semibold">Owner</th>
                    <th className="px-4 py-3 font-semibold">Zone</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pagination.pageItems.map((r) => {
                    const name = r.restaurantName || "Unnamed"
                    return (
                      <tr key={r._id} className="border-t border-gray-100 hover:bg-gray-50/60">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <img
                              src={r.profileImage || placeholderInitials(name)}
                              alt={name}
                              onError={(e) => {
                                e.currentTarget.src = placeholderInitials(name)
                              }}
                              className="w-10 h-10 rounded-lg object-cover bg-gray-100 flex-shrink-0"
                            />
                            <span className="font-semibold text-gray-900">{name}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-col">
                            <span className="flex items-center gap-1 text-gray-800">
                              <User className="w-3.5 h-3.5 text-gray-400" />
                              {r.ownerName || "N/A"}
                            </span>
                            <span className="flex items-center gap-1 text-gray-400 text-xs">
                              <Phone className="w-3 h-3" />
                              {r.ownerPhone || r.phone || "N/A"}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="flex items-center gap-1 text-gray-700">
                            <MapPin className="w-3.5 h-3.5 text-gray-400" />
                            {zoneLabel(r)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-red-50 text-red-600 text-xs font-semibold">
                            <Ban className="w-3 h-3" /> Rejected
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            onClick={() => openApprove(r)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" /> Approve
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination pagination={pagination} />
          </>
        )}
      </div>

      {/* Approve confirmation dialog */}
      {showApproveDialog && selected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6">
            <div className="flex items-start justify-between mb-3">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 rounded-full bg-emerald-50 flex items-center justify-center">
                  <Check className="w-5 h-5 text-emerald-600" />
                </div>
                <h3 className="text-lg font-bold text-gray-900">Approve restaurant?</h3>
              </div>
              <button
                onClick={() => {
                  if (processing) return
                  setShowApproveDialog(false)
                  setSelected(null)
                }}
                className="text-gray-400 hover:text-gray-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-sm text-gray-600 mb-6">
              <span className="font-semibold text-gray-900">{selected.restaurantName}</span> will be
              set back to <span className="font-semibold text-emerald-600">Approved</span> and can
              start receiving orders again. The owner will be notified.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => {
                  setShowApproveDialog(false)
                  setSelected(null)
                }}
                disabled={processing}
                className="px-4 py-2 rounded-lg border border-gray-200 text-gray-700 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmApprove}
                disabled={processing}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60"
              >
                {processing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                Approve
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
