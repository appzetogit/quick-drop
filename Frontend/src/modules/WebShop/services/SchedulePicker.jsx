import { SLOTS, bookableDays, slotOpen } from "./sp"
import { cx } from "../components/ui"

const on = "border-[var(--ws-accent)] bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]"
const off = "border-slate-300 bg-white text-slate-600 hover:border-slate-400 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-300"

/** Day and arrival window. value: { day: Date|null, slot: SLOTS[n]|null } */
export default function SchedulePicker({ value, onChange }) {
  const today = new Date().toDateString()
  const pickDay = (day) => onChange({ day, slot: value.slot && slotOpen(day, value.slot) ? value.slot : null })
  return (
    <div className="space-y-4">
      <div>
        <h3 className="mb-2 text-sm font-semibold">Day</h3>
        <div className="flex gap-2 overflow-x-auto pb-1" role="radiogroup" aria-label="Day">
          {bookableDays().map((d) => {
            const picked = value.day?.toDateString() === d.toDateString()
            return (
              <button key={d.toISOString()} type="button" role="radio" aria-checked={picked} onClick={() => pickDay(d)} data-testid="day" className={cx("w-16 shrink-0 rounded-xl border py-2 text-center", picked ? on : off)}>
                <span className="block text-xs">{d.toDateString() === today ? "Today" : d.toLocaleDateString("en-IN", { weekday: "short" })}</span>
                <span className="block text-lg font-bold leading-tight">{d.getDate()}</span>
                <span className="block text-xs">{d.toLocaleDateString("en-IN", { month: "short" })}</span>
              </button>
            )
          })}
        </div>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold">Arrival window</h3>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Arrival window">
          {SLOTS.map((s) => {
            const picked = value.slot?.[0] === s[0]
            const closed = !value.day || !slotOpen(value.day, s)
            return (
              <button key={s[0]} type="button" role="radio" aria-checked={picked} disabled={closed} onClick={() => onChange({ ...value, slot: s })} className={cx("rounded-xl border px-2 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-40", picked ? on : off)}>
                {s[0]} – {s[1]}
              </button>
            )
          })}
        </div>
        {!value.day && <p className="mt-1 text-xs text-slate-500">Pick a day first.</p>}
      </div>
    </div>
  )
}
