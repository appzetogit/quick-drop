import * as Dialog from "@radix-ui/react-dialog"
import { Link } from "react-router-dom"
import { Loader2, Minus, Plus, X } from "lucide-react"

/*
 * The shop's design kit. Colours come from CSS variables set by the shell for the
 * active module (--ws-accent, --ws-accent-soft, --ws-ink), matching the app's
 * module themes; everything else is plain Tailwind so it reads like the rest of
 * the codebase.
 */

export const cx = (...c) => c.filter(Boolean).join(" ")

export function Button({ variant = "primary", size = "md", loading = false, className = "", children, ...props }) {
  const base = "inline-flex items-center justify-center gap-2 font-semibold rounded-2xl transition disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)] focus-visible:ring-offset-2"
  const sizes = { sm: "h-9 px-3 text-sm", md: "h-11 px-5 text-sm", lg: "h-12 px-6 text-base" }
  const variants = {
    primary: "bg-[var(--ws-accent)] text-white hover:brightness-95 active:brightness-90 shadow-sm",
    secondary: "bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)] hover:brightness-[0.97]",
    outline: "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:bg-transparent dark:text-slate-100 dark:border-slate-600 dark:hover:bg-slate-800",
    ghost: "text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800",
  }
  return (
    <button className={cx(base, sizes[size], variants[variant], className)} disabled={loading || props.disabled} {...props}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

/** A link that looks like a primary button (for navigation, not actions). */
export function LinkButton({ to, size = "md", variant = "primary", className = "", children, ...props }) {
  const sizes = { sm: "h-9 px-3 text-sm", md: "h-11 px-5 text-sm", lg: "h-12 px-6 text-base" }
  const variants = {
    primary: "bg-[var(--ws-accent)] text-white hover:brightness-95 shadow-sm",
    outline: "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:bg-transparent dark:text-slate-100 dark:border-slate-600",
  }
  return (
    <Link to={to} className={cx("inline-flex items-center justify-center gap-2 rounded-2xl font-semibold transition focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)] focus-visible:ring-offset-2", sizes[size], variants[variant], className)} {...props}>
      {children}
    </Link>
  )
}

export function Card({ className = "", children, ...props }) {
  return (
    <div className={cx("rounded-[22px] border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:bg-slate-900 dark:border-slate-800", className)} {...props}>
      {children}
    </div>
  )
}

export function Badge({ tone = "neutral", className = "", children }) {
  const tones = {
    neutral: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
    accent: "bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]",
    good: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
    warn: "bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
    bad: "bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300",
    info: "bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300",
  }
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold", tones[tone], className)}>{children}</span>
}

export function Skeleton({ className = "" }) {
  return <div className={cx("animate-pulse rounded-xl bg-slate-200/70 dark:bg-slate-800", className)} aria-hidden />
}

export function EmptyState({ icon: Icon, title, text, action }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      {Icon && (
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]">
          <Icon className="h-7 w-7" aria-hidden />
        </div>
      )}
      <h3 className="text-lg font-semibold text-slate-900 dark:text-white">{title}</h3>
      {text && <p className="max-w-sm text-sm text-slate-500 dark:text-slate-400">{text}</p>}
      {action}
    </div>
  )
}

export function ErrorState({ text, onRetry }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
      <p>{text || "Couldn't load this. Please try again."}</p>
      {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  )
}

/** The square veg / non-veg mark used on Indian menus. */
export function VegMark({ veg = true, className = "" }) {
  return (
    <span
      role="img"
      aria-label={veg ? "Vegetarian" : "Non-vegetarian"}
      className={cx("inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border-[1.5px]", veg ? "border-green-600" : "border-red-700", className)}
    >
      <span className={cx("h-2 w-2 rounded-full", veg ? "bg-green-600" : "bg-red-700")} />
    </span>
  )
}

export function QtyStepper({ value, onChange, min = 0, max = Infinity, size = "md", label = "item" }) {
  const h = size === "sm" ? "h-8" : "h-10"
  return (
    <div className={cx("inline-flex items-center overflow-hidden rounded-xl border border-[var(--ws-accent)] bg-white text-[var(--ws-accent)] dark:bg-slate-900", h)}>
      <button type="button" aria-label={`Remove one ${label}`} className={cx("flex items-center justify-center px-2.5 hover:bg-[var(--ws-accent-soft)]", h)} onClick={() => onChange(value - 1)} disabled={value <= min}>
        <Minus className="h-4 w-4" />
      </button>
      <span className="min-w-7 text-center text-sm font-bold" aria-live="polite">{value}</span>
      <button type="button" aria-label={`Add one more ${label}`} className={cx("flex items-center justify-center px-2.5 hover:bg-[var(--ws-accent-soft)] disabled:opacity-40", h)} onClick={() => onChange(value + 1)} disabled={value >= max}>
        <Plus className="h-4 w-4" />
      </button>
    </div>
  )
}

/** Centred dialog on desktop, bottom sheet on phones. */
export function Modal({ open, onOpenChange, title, description, children, footer, wide = false }) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-slate-950/50 backdrop-blur-[2px] data-[state=open]:animate-in data-[state=open]:fade-in" />
        <Dialog.Content
          className={cx(
            "ws fixed z-[90] flex max-h-[92vh] flex-col bg-white shadow-2xl outline-none dark:bg-slate-900",
            "inset-x-0 bottom-0 rounded-t-[28px] sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[28px]",
            wide ? "sm:w-[min(720px,92vw)]" : "sm:w-[min(520px,92vw)]",
          )}
        >
          <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 pb-4 pt-5 dark:border-slate-800">
            <div className="min-w-0">
              <Dialog.Title className="text-lg font-semibold text-slate-900 dark:text-white">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{description}</Dialog.Description>
              ) : (
                <Dialog.Description className="sr-only">{title}</Dialog.Description>
              )}
            </div>
            <Dialog.Close className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Close">
              <X className="h-5 w-5" />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
          {footer && <div className="border-t border-slate-100 px-6 py-4 dark:border-slate-800">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function Spinner({ className = "" }) {
  return <Loader2 className={cx("h-5 w-5 animate-spin text-[var(--ws-accent)]", className)} aria-label="Loading" />
}

export function SectionTitle({ children, action }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <h2 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl dark:text-white">{children}</h2>
      {action}
    </div>
  )
}
