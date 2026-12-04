import { useEffect, useRef, useState } from "react"
import { ArrowLeft, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { restaurantAPI } from "@food/api"
import useRestaurantBackNavigation from "@food/hooks/useRestaurantBackNavigation"

const fields = [
  { key: "brand", label: "Brand" },
  { key: "name", label: "SKU Name", required: true, maxLength: 200 },
  { key: "variant", label: "Variant", placeholder: "e.g. 500 g" },
  { key: "mrp", label: "MRP", type: "number" },
  { key: "purchasePrice", label: "Purchase Price", type: "number" },
  { key: "gstRate", label: "GST (%)", type: "number", max: 100 },
  { key: "price", label: "Selling Price", type: "number", required: true },
  { key: "stockQty", label: "Quantity", type: "number" },
  { key: "image", label: "Image URL", type: "url" },
]
const input = "h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-emerald-700 disabled:bg-slate-50 disabled:text-slate-500"
const unique = (values) => [...new Set(values)]

function CategorySelect({ label, value, options, onChange, disabled }) {
  return (
    <label className="grid gap-1.5 text-sm font-medium text-slate-700">
      {label} *
      <select className={input} value={value} onChange={(event) => onChange(event.target.value)} required disabled={disabled}>
        <option value="">Select {label.toLowerCase()}</option>
        {options.map((option) => <option key={option}>{option}</option>)}
      </select>
    </label>
  )
}

export default function CatalogItemForm({ fallback }) {
  const goBack = useRestaurantBackNavigation()
  const [rows, setRows] = useState(undefined)
  const [loadError, setLoadError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [selection, setSelection] = useState({ categoryType: "", categoryName: "", subCategory: "" })
  const [saving, setSaving] = useState(false)
  const submitting = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    restaurantAPI.catalogCategories(controller.signal)
      .then((response) => {
        if (!controller.signal.aborted) setRows(response.data.data.categories)
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoadError("Could not load catalog categories.")
      })
    return () => controller.abort()
  }, [attempt])

  if (rows === null) return fallback
  const setType = (categoryType) => setSelection({ categoryType, categoryName: "", subCategory: "" })
  const setCategory = (categoryName) => setSelection({ ...selection, categoryName, subCategory: "" })
  const typeOptions = unique((rows || []).map(([type]) => type))
  const categoryOptions = unique((rows || []).filter(([type]) => type === selection.categoryType).map(([, category]) => category))
  const subcategoryOptions = (rows || []).filter(([type, category]) => type === selection.categoryType && category === selection.categoryName)
    .map(([, , subcategory]) => subcategory)

  const save = async (event) => {
    event.preventDefault()
    if (submitting.current) return
    const form = new FormData(event.currentTarget)
    const values = Object.fromEntries(fields.flatMap(({ key, type }) => {
      const value = String(form.get(key) || "").trim()
      return value === "" ? [] : [[key, type === "number" ? Number(value) : value]]
    }))
    const { variant, stockQty, ...product } = values
    submitting.current = true
    setSaving(true)
    try {
      await restaurantAPI.createFood({
        ...selection,
        ...product,
        ...(variant ? {
          variants: [{ name: variant, price: product.price, otherPrice: product.mrp, gstRate: product.gstRate, purchasePrice: product.purchasePrice, stockQty }],
        } : { stockQty }),
      })
      toast.success("Item submitted for approval")
      goBack()
    } catch (error) {
      toast.error(error?.response?.data?.message || "Could not save item")
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  return (
    <main className="mx-auto max-w-4xl space-y-5 p-4 sm:p-8">
      <button type="button" onClick={() => goBack()} className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
        <ArrowLeft size={17} /> Back to inventory
      </button>
      <h1 className="text-2xl font-semibold text-slate-950">Add Item</h1>
      {loadError ? (
        <div role="alert" className="flex items-center gap-3 text-sm text-red-700">
          {loadError}
          <button type="button" className="font-semibold underline" onClick={() => { setLoadError(""); setAttempt((value) => value + 1) }}>Retry</button>
        </div>
      ) : !rows ? (
        <p role="status" className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="animate-spin" size={17} /> Loading categories</p>
      ) : (
        <form onSubmit={save} className="space-y-5 rounded-xl border border-slate-200 bg-white p-5 sm:p-6">
          <fieldset disabled={saving} className="grid gap-4 sm:grid-cols-3">
            <CategorySelect label="Category Type" value={selection.categoryType} options={typeOptions} onChange={setType} />
            <CategorySelect label="Category" value={selection.categoryName} options={categoryOptions} onChange={setCategory} disabled={!selection.categoryType} />
            <CategorySelect label="Subcategory" value={selection.subCategory} options={subcategoryOptions} onChange={(subCategory) => setSelection({ ...selection, subCategory })} disabled={!selection.categoryName} />
          </fieldset>
          <fieldset disabled={saving} className="grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-3">
            {fields.map(({ key, label, type, ...attributes }) => (
              <label key={key} className="grid gap-1.5 text-sm font-medium text-slate-700">
                {label}{attributes.required ? " *" : ""}
                <input className={input} name={key} type={type || "text"} {...(type === "number" && { min: 0, step: "any" })} {...attributes} />
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={saving || !selection.subCategory} className="inline-flex h-11 items-center gap-2 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white disabled:opacity-50">
            {saving && <Loader2 size={17} className="animate-spin" />} Save Item
          </button>
        </form>
      )}
    </main>
  )
}
