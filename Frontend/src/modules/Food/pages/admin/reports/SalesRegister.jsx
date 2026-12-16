import { useEffect, useMemo, useState } from "react"
import { Download, Loader2, Search } from "lucide-react"
import { toast } from "sonner"
import { adminAPI } from "@food/api"
import TablePagination, { usePagination, SCROLL_TABLE_CLASS, STICKY_THEAD_CLASS } from "@food/components/admin/TablePagination"

/**
 * Delivered orders in the layout of the sales sheet operations kept by hand,
 * with two columns it lacked: rider pay, and the profit left after it and the
 * Razorpay fee.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]

/** The sheet's own columns, in its order. `sum` columns get a total. */
const COLUMNS = [
  { key: "date", label: "Date" },
  { key: "vendor", label: "Vendor Name" },
  { key: "orderId", label: "Bill No" },
  { key: "billAmount", label: "Bill Amount", sum: true },
  { key: "receivedAs", label: "Received As" },
  { key: "received", label: "Received Amount", sum: true },
  { key: "vendorBill", label: "Vendor Bill Amt", sum: true },
  { key: "withoutTax", label: "Without Tax", sum: true },
  { key: "tax", label: "Tax", sum: true },
  { key: "commission", label: "Commission", sum: true },
  { key: "payout", label: "Payout (without packing)", sum: true },
  { key: "packing", label: "Packing Charges", sum: true },
  { key: "payVendor", label: "Pay Vendor", sum: true },
  { key: "delivery", label: "Delivery", sum: true },
  { key: "platformFee", label: "Platform Fee", sum: true },
  { key: "platformGst", label: "Platform GST", sum: true },
  { key: "discount", label: "Discount", sum: true },
  { key: "earningBeforeRider", label: "Earning Before Rider Pay", sum: true },
  { key: "riderPay", label: "Rider Pay", sum: true },
  { key: "razorpayFee", label: "Razorpay Fee", sum: true },
  { key: "profit", label: "Actual Profit", sum: true },
]

const pad = (n) => String(n).padStart(2, "0")
/** Today in India, whatever timezone the admin's computer is on. */
const indiaToday = () => new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10)
const monthRange = (month) => {
  const [year, m] = month.split("-").map(Number)
  return { from: `${month}-01`, to: `${month}-${pad(new Date(Date.UTC(year, m, 0)).getUTCDate())}` }
}
const monthName = (date) => MONTHS[Number(date.slice(5, 7)) - 1] || ""
const showDate = (date) => date.split("-").reverse().join("-")
const rupees = (value) =>
  value === null || value === undefined
    ? "—"
    : Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const round2 = (value) => Math.round(value * 100) / 100

export default function SalesRegister() {
  const [range, setRange] = useState(() => monthRange(indiaToday().slice(0, 7)))
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [vendor, setVendor] = useState("")
  const [search, setSearch] = useState("")
  const [exporting, setExporting] = useState(false)

  useEffect(() => {
    if (!range.from || !range.to) return undefined
    // A slow reply for the previous month must not replace the one now chosen.
    let current = true
    setLoading(true)
    setError("")
    adminAPI
      .getSalesRegister(range)
      .then((res) => { if (current) setRows(res?.data?.data?.rows || []) })
      .catch((err) => {
        if (!current) return
        setRows([])
        setError(err?.response?.data?.message || "Could not load the sales register")
      })
      .finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [range])

  const vendors = useMemo(
    () => [...new Map(rows.map((r) => [r.restaurantId, r.vendor]))].sort((a, b) => a[1].localeCompare(b[1])),
    [rows],
  )
  // A vendor picked in one month may have no orders in the next.
  const activeVendor = vendors.some(([id]) => id === vendor) ? vendor : ""

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return rows.filter((r) =>
      (!activeVendor || r.restaurantId === activeVendor) &&
      (!q || r.orderId.toLowerCase().includes(q) || r.vendor.toLowerCase().includes(q)))
  }, [rows, activeVendor, search])

  const totals = useMemo(
    () => Object.fromEntries(COLUMNS.filter((c) => c.sum).map((c) => [c.key, round2(filtered.reduce((s, r) => s + Number(r[c.key] || 0), 0))])),
    [filtered],
  )
  const missing = filtered.filter((r) => r.missingLedger).length
  const feePending = filtered.filter((r) => r.feePending).length
  const pagination = usePagination(filtered, { storageKey: "sales-register", defaultPageSize: 25, resetOn: [range, activeVendor, search] })

  const download = async () => {
    try {
      setExporting(true)
      const XLSX = await import("xlsx")
      const head = ["Sr No", "Month", ...COLUMNS.map((c) => c.label)]
      const body = filtered.map((r, i) => [
        i + 1,
        monthName(r.date),
        ...COLUMNS.map((c) => (c.key === "date" ? showDate(r.date) : r[c.key] ?? "")),
      ])
      const total = ["", "Total", ...COLUMNS.map((c) => (c.sum ? totals[c.key] : ""))]
      const sheet = XLSX.utils.aoa_to_sheet([head, ...body, total])
      sheet["!cols"] = head.map((h) => ({ wch: Math.max(12, h.length + 2) }))
      const book = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(book, sheet, "Sales Register")
      XLSX.writeFile(book, `Sales_Register_${range.from}_to_${range.to}.xlsx`)
    } catch {
      toast.error("Could not create the Excel file")
    } finally {
      setExporting(false)
    }
  }

  const wholeMonth = monthRange(range.from.slice(0, 7) || indiaToday().slice(0, 7))
  const monthValue = wholeMonth.from === range.from && wholeMonth.to === range.to ? range.from.slice(0, 7) : ""
  const input = "h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700"
  const cards = [
    ["Orders", filtered.length],
    ["Bill amount", `₹${rupees(totals.billAmount)}`],
    ["Pay vendors", `₹${rupees(totals.payVendor)}`],
    ["Rider pay", `₹${rupees(totals.riderPay)}`],
    ["Razorpay fees", `₹${rupees(totals.razorpayFee)}`],
    ["Actual profit", `₹${rupees(totals.profit)}`],
  ]

  return (
    <div className="min-h-screen bg-slate-50 p-4 lg:p-6">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">Sales Register</h1>
            <p className="text-sm text-slate-500">Every delivered order, by the date it was placed.</p>
          </div>
          <button
            type="button"
            onClick={download}
            disabled={loading || exporting || filtered.length === 0}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
            Download Excel
          </button>
        </div>

        <div className="mb-4 flex flex-wrap items-end gap-3">
          <label className="text-xs font-medium text-slate-600">
            <span className="mb-1 block">Month</span>
            <input type="month" value={monthValue} max={indiaToday().slice(0, 7)} onChange={(e) => e.target.value && setRange(monthRange(e.target.value))} className={input} />
          </label>
          <label className="text-xs font-medium text-slate-600">
            <span className="mb-1 block">From</span>
            <input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange((r) => ({ ...r, from: e.target.value }))} className={input} />
          </label>
          <label className="text-xs font-medium text-slate-600">
            <span className="mb-1 block">To</span>
            <input type="date" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange((r) => ({ ...r, to: e.target.value }))} className={input} />
          </label>
          <label className="text-xs font-medium text-slate-600">
            <span className="mb-1 block">Restaurant</span>
            <select value={activeVendor} onChange={(e) => setVendor(e.target.value)} className={input}>
              <option value="">All restaurants</option>
              {vendors.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-600">
            <span className="mb-1 block">Search</span>
            <span className="relative block">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Bill no or restaurant" className={`${input} pl-8`} />
            </span>
          </label>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {cards.map(([label, value]) => (
            <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-xs text-slate-500">{label}</p>
              <p className="text-base font-semibold text-slate-900">{loading ? "…" : value}</p>
            </div>
          ))}
        </div>

        <p className="mb-3 text-xs text-slate-500">
          Actual profit is after rider pay and Razorpay fees.
          {feePending > 0 && (
            <span className="ml-1 font-medium text-amber-700">
              Razorpay fee not available yet for {feePending} order{feePending > 1 ? "s" : ""}; profit there is before the fee.
            </span>
          )}
          {missing > 0 && (
            <span className="ml-1 font-medium text-amber-700">
              {missing} order{missing > 1 ? "s have" : " has"} no payout record and show{missing > 1 ? "" : "s"} “—”; {missing > 1 ? "they are" : "it is"} left out of the pay and profit totals.
            </span>
          )}
        </p>

        {error ? (
          <p className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</p>
        ) : loading ? (
          <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>
        ) : filtered.length === 0 ? (
          <p className="py-16 text-center text-sm text-slate-500">No delivered orders in this period.</p>
        ) : (
          <>
            <div className={`${SCROLL_TABLE_CLASS} rounded-lg border border-slate-200`}>
              <table className="w-full whitespace-nowrap text-sm">
                <thead className={`${STICKY_THEAD_CLASS} bg-slate-100 text-xs text-slate-600`}>
                  <tr>
                    <th className="px-3 py-2.5 text-left font-semibold">Sr No</th>
                    {COLUMNS.map((c) => (
                      <th key={c.key} className={`px-3 py-2.5 font-semibold ${c.sum ? "text-right" : "text-left"}`}>{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pagination.pageItems.map((row, i) => (
                    <tr key={row.orderId} className="hover:bg-slate-50">
                      <td className="px-3 py-2 text-slate-500">{pagination.rowNumber(i)}</td>
                      {COLUMNS.map((c) => (
                        <td
                          key={c.key}
                          className={`px-3 py-2 ${c.sum ? "text-right tabular-nums" : "text-left"} ${c.key === "profit" ? (row.profit < 0 ? "font-semibold text-red-600" : "font-semibold text-slate-900") : "text-slate-700"}`}
                        >
                          {c.sum ? rupees(row[c.key]) : c.key === "date" ? showDate(row.date) : row[c.key] || "—"}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="sticky bottom-0 bg-slate-100 font-semibold text-slate-900">
                  <tr>
                    <td className="px-3 py-2.5">Total</td>
                    {COLUMNS.map((c) => (
                      <td key={c.key} className="px-3 py-2.5 text-right tabular-nums">{c.sum ? rupees(totals[c.key]) : ""}</td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
            <TablePagination pagination={pagination} label="orders" />
          </>
        )}
      </div>
    </div>
  )
}
