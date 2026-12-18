import { useOutletContext } from "react-router-dom"
import { moduleByKey } from "../lib/modules"
import { Card, LinkButton } from "../components/ui"

/** Today's web pages for modules the new shop doesn't serve yet. */
const CURRENT_WEB = {
  rides: { to: "/taxi/user", label: "Book a ride" },
  parcel: { to: "/taxi/user/parcel/type", label: "Send a parcel" },
}

export default function ComingSoon({ moduleKey }) {
  const m = moduleByKey(moduleKey)
  const { services } = useOutletContext() || {}
  const svc = m.service ? services?.[m.service] : null
  const Icon = m.icon
  const current = CURRENT_WEB[moduleKey]
  return (
    <div className="space-y-6">
      <div className="rounded-[28px] bg-gradient-to-r from-[var(--ws-hero-from)] to-[var(--ws-hero-to)] px-6 py-12 text-white sm:px-10">
        <Icon className="h-10 w-10 text-white/80" aria-hidden />
        <h1 className="mt-4 text-3xl font-bold sm:text-4xl">{m.label}</h1>
        <p className="mt-2 max-w-xl text-white/80">{m.tagline}</p>
      </div>
      <Card className="flex flex-col items-start gap-4 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">{current ? `${m.label} on the new website is on its way` : `${m.label} is coming to the website soon`}</h2>
          <p className="text-sm text-slate-500">
            {svc && (svc.inZone === false || svc.visible === false)
              ? svc.disabledMessage || `${m.label} isn't available at your location yet.`
              : current
                ? "Until then, use our current booking page — your login carries over."
                : "Until then, it's available in the Quick Drop app."}
          </p>
        </div>
        {current && <LinkButton to={current.to}>{current.label}</LinkButton>}
      </Card>
    </div>
  )
}
