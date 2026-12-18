import { useEffect, useMemo, useState } from "react"
import { Button, Modal, QtyStepper, VegMark, cx } from "../components/ui"
import { rupees } from "../lib/format"
import { addonsFor, buildLine, qtyLimits, variantsOf, isVeg } from "./menu"

/** Choose size, add-ons and quantity for one dish. */
export default function ItemDialog({ item, addonCatalogue, open, onOpenChange, onAdd }) {
  const variants = useMemo(() => variantsOf(item), [item])
  const [variantId, setVariantId] = useState(null)
  const [picked, setPicked] = useState([])
  const [qty, setQty] = useState(1)

  useEffect(() => {
    if (!open || !item) return
    setVariantId(variants[0] ? String(variants[0].id || variants[0]._id) : null)
    setPicked([])
    setQty(qtyLimits(item, variants[0]).min)
  }, [open, item, variants])

  if (!item) return null
  const variant = variants.find((v) => String(v.id || v._id) === variantId) || null
  const addons = addonsFor(item, variant, addonCatalogue)
  const chosen = addons.filter((a) => picked.includes(String(a.id || a._id)))
  const { min, max } = qtyLimits(item, variant)
  const unit = Number(variant ? variant.price : item.price) + chosen.reduce((s, a) => s + Number(a.price || 0), 0)

  const toggle = (a) => {
    const id = String(a.id || a._id)
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  }

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={item.name}
      description={item.description || ""}
      footer={
        <div className="flex items-center justify-between gap-4">
          <QtyStepper value={qty} min={min} max={max} onChange={setQty} label={item.name} />
          <Button
            size="lg"
            className="flex-1"
            onClick={() => onAdd(buildLine({ item, variant, addons: chosen, qty }))}
            data-testid="item-dialog-add"
          >
            Add to cart · {rupees(unit * qty)}
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        {item.image && <img src={item.image} alt="" className="aspect-[16/9] w-full rounded-2xl object-cover" />}
        <div className="flex items-center gap-2 text-sm text-slate-500">
          <VegMark veg={isVeg(item)} /> {isVeg(item) ? "Vegetarian" : "Non-vegetarian"}
          {(min > 1 || max < 99) && <span>· Order {min > 1 ? `at least ${min}` : ""}{min > 1 && max < 99 ? ", " : ""}{max < 99 ? `up to ${max}` : ""}</span>}
        </div>

        {variants.length > 0 && (
          <fieldset>
            <legend className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Choose a size</legend>
            <div className="space-y-2">
              {variants.map((v) => {
                const id = String(v.id || v._id)
                const on = id === variantId
                return (
                  <label key={id} className={cx("flex cursor-pointer items-center justify-between rounded-2xl border px-4 py-3 transition", on ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 hover:border-slate-300 dark:border-slate-700")}>
                    <span className="flex items-center gap-3">
                      <input type="radio" name="variant" className="h-4 w-4 accent-[var(--ws-accent)]" checked={on} onChange={() => { setVariantId(id); setPicked([]); setQty(qtyLimits(item, v).min) }} />
                      <span className="font-medium">{v.name}</span>
                    </span>
                    <span className="text-sm font-semibold">
                      {Number(v.strikePrice) > Number(v.price) && <s className="mr-1.5 font-normal text-slate-400">{rupees(v.strikePrice)}</s>}
                      {rupees(v.price)}
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>
        )}

        {addons.length > 0 && (
          <fieldset>
            <legend className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Add-ons <span className="font-normal text-slate-500">(optional)</span></legend>
            <div className="space-y-2">
              {addons.map((a) => {
                const id = String(a.id || a._id)
                const on = picked.includes(id)
                return (
                  <label key={id} className={cx("flex cursor-pointer items-center justify-between rounded-2xl border px-4 py-3 transition", on ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 hover:border-slate-300 dark:border-slate-700")}>
                    <span className="flex items-center gap-3">
                      <input type="checkbox" className="h-4 w-4 accent-[var(--ws-accent)]" checked={on} onChange={() => toggle(a)} />
                      <span className="font-medium">{a.name}</span>
                    </span>
                    <span className="text-sm font-semibold">+{rupees(a.price)}</span>
                  </label>
                )
              })}
            </div>
          </fieldset>
        )}
      </div>
    </Modal>
  )
}
