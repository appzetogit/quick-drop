import { useEffect, useState } from "react"
import { Button, Modal, QtyStepper, cx } from "../components/ui"
import { rupees } from "../lib/format"
import { inStock, mrpOf, priceOf, productLine, qtyRange, sizesOf } from "./products"

/** Pick a size and quantity for a product sold in several sizes. */
export default function SizeDialog({ product, open, onOpenChange, onAdd }) {
  const sizes = product ? sizesOf(product) : []
  const [sizeId, setSizeId] = useState(null)
  const [qty, setQty] = useState(1)

  useEffect(() => {
    if (!open || !product) return
    const first = sizes.find((s) => inStock(product, s)) || sizes[0]
    setSizeId(first ? String(first.id || first._id) : null)
    setQty(qtyRange(product, first).min)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, product])

  if (!product) return null
  const size = sizes.find((s) => String(s.id || s._id) === sizeId) || null
  const { min, max } = qtyRange(product, size)
  const ok = size && inStock(product, size)

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={product.name}
      description={product.brand || ""}
      footer={
        <div className="flex items-center justify-between gap-4">
          <QtyStepper value={qty} min={min} max={max} onChange={setQty} label={product.name} />
          <Button size="lg" className="flex-1" disabled={!ok} onClick={() => onAdd(productLine(product, size, qty))} data-testid="size-dialog-add">
            Add · {rupees(priceOf(product, size) * qty)}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {product.image && <img src={product.image} alt="" className="mx-auto aspect-square w-48 rounded-2xl object-contain" />}
        <fieldset>
          <legend className="mb-3 text-sm font-semibold">Choose a size</legend>
          <div className="space-y-2">
            {sizes.map((s) => {
              const id = String(s.id || s._id)
              const on = id === sizeId
              const stocked = inStock(product, s)
              return (
                <label key={id} className={cx("flex items-center justify-between rounded-2xl border px-4 py-3 transition", stocked ? "cursor-pointer" : "cursor-not-allowed opacity-50", on ? "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)]" : "border-slate-200 dark:border-slate-700")}>
                  <span className="flex items-center gap-3">
                    <input type="radio" name="size" className="h-4 w-4 accent-[var(--ws-accent)]" checked={on} disabled={!stocked} onChange={() => { setSizeId(id); setQty(qtyRange(product, s).min) }} />
                    <span className="font-medium">{s.name}</span>
                    {!stocked && <span className="text-xs text-slate-500">Out of stock</span>}
                  </span>
                  <span className="text-sm font-semibold">
                    {mrpOf(product, s) && <s className="mr-1.5 font-normal text-slate-400">{rupees(mrpOf(product, s))}</s>}
                    {rupees(priceOf(product, s))}
                  </span>
                </label>
              )
            })}
          </div>
        </fieldset>
      </div>
    </Modal>
  )
}
