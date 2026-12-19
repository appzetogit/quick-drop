import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { ChevronRight, Search, Wrench } from "lucide-react"
import { api, errorText } from "../lib/api"
import { rupees } from "../lib/format"
import { Badge, Card, EmptyState, ErrorState, LinkButton, SectionTitle, Skeleton } from "../components/ui"
import { isBookable, mediaUrl } from "./sp"

const categoryPath = (id) => `/order/services/c/${id}`
const bookPath = (s) => `/order/services/book?b=${s.brandId}&s=${s.id}`

export function ServiceRow({ service }) {
  const icon = mediaUrl(service.icon || service.brandIcon)
  return (
    <Card className="flex items-center gap-4 p-4" data-testid="service-row">
      {icon ? (
        <img src={icon} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-cover" />
      ) : (
        <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-[var(--ws-accent-soft)] text-[var(--ws-accent-ink)]"><Wrench className="h-6 w-6" aria-hidden /></span>
      )}
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold">{service.title}</h3>
        {service.description && <p className="line-clamp-2 text-sm text-slate-500">{service.description}</p>}
        <p className="mt-1 text-sm">
          <span className="font-bold">{rupees(service.basePrice)}</span>
          {service.pricingUnit && <span className="text-slate-500"> / {service.pricingUnit}</span>}
          {Number(service.gstPercentage) > 0 && <span className="text-xs text-slate-500"> + GST</span>}
        </p>
      </div>
      <LinkButton to={bookPath(service)} size="sm" aria-label={`Book ${service.title}`}>Book</LinkButton>
    </Card>
  )
}

const byOrder = (a, b) => (a.order || 0) - (b.order || 0)
const tilesOf = (content, key, flag) =>
  content?.[flag] === false ? [] : (content?.[key] || []).filter((t) => t.imageUrl).sort(byOrder)

/** One of the admin's promotional rows; a tile opens its category. */
function TileRow({ title, tiles, wide = false }) {
  if (!tiles.length) return null
  return (
    <section>
      {title && <SectionTitle>{title}</SectionTitle>}
      <div className="flex gap-4 overflow-x-auto pb-2">
        {tiles.map((t, i) => {
          const body = (
            <>
              <img src={mediaUrl(t.imageUrl)} alt={t.title || ""} className={wide ? "h-40 w-80 rounded-2xl object-cover sm:h-48 sm:w-[28rem]" : "h-32 w-44 rounded-2xl object-cover"} />
              {t.title && <span className="mt-2 block text-sm font-semibold">{t.title}</span>}
              {t.subtitle && <span className="block text-xs text-slate-500">{t.subtitle}</span>}
            </>
          )
          return t.targetCategoryId ? <Link key={i} to={categoryPath(t.targetCategoryId)} className="shrink-0">{body}</Link> : <div key={i} className="shrink-0">{body}</div>
        })}
      </div>
    </section>
  )
}

export default function ServicesHome() {
  const [state, setState] = useState({ loading: true, error: "", data: null })
  const [q, setQ] = useState("")
  const [all, setAll] = useState(null)
  const [searchError, setSearchError] = useState("")

  const load = () => {
    setState({ loading: true, error: "", data: null })
    api("/sp/public/home-data", { auth: false })
      .then((data) => setState({ loading: false, error: "", data }))
      .catch((e) => setState({ loading: false, error: errorText(e), data: null }))
  }
  useEffect(load, [])

  // The server only matches the start of a name, so the list is read once and
  // searched here ("repair" finds "AC repair").
  const needle = q.trim().toLowerCase()
  const typing = Boolean(needle)
  useEffect(() => {
    if (!typing || all) return
    setSearchError("")
    api("/sp/public/services", { auth: false })
      .then((d) => setAll((d?.services || []).filter(isBookable)))
      .catch((e) => setSearchError(errorText(e)))
  }, [typing, all])
  const hits = useMemo(
    () => (all || []).filter((s) => `${s.title} ${s.brandName || ""} ${s.description || ""}`.toLowerCase().includes(needle)),
    [needle, all],
  )

  const content = state.data?.homeContent
  const categories = content?.isCategoriesVisible === false ? [] : (state.data?.categories || []).filter((c) => c.showOnHome !== false)
  const banners = tilesOf(content, "banners", "isBannersVisible")
  const rows = [
    ["Offers", tilesOf(content, "promos", "isPromosVisible")],
    ["New and noteworthy", tilesOf(content, "noteworthy", "isNoteworthyVisible")],
    ["Most booked", tilesOf(content, "booked", "isBookedVisible")],
  ]
  const sections = content?.isCategorySectionsVisible === false ? [] : [...(content?.categorySections || [])].sort(byOrder)
  const empty = state.data && !categories.length && !banners.length && !sections.length && rows.every(([, t]) => !t.length)

  return (
    <div className="space-y-8">
      <div className="rounded-[28px] bg-gradient-to-r from-[var(--ws-hero-from)] to-[var(--ws-hero-to)] px-6 py-10 text-white sm:px-10">
        <h1 className="text-3xl font-bold sm:text-4xl">Home services</h1>
        <p className="mt-2 text-white/80">Trusted professionals, at the time you choose.</p>
        {state.data && !empty && (
          <label className="relative mt-6 block max-w-xl">
            <span className="sr-only">Search services</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a service" className="h-12 w-full rounded-2xl border border-slate-200 bg-white pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-[var(--ws-accent)]" />
          </label>
        )}
      </div>

      {state.error ? (
        <ErrorState text={state.error} onRetry={load} />
      ) : state.loading ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">{Array.from({ length: 8 }, (_, n) => <Skeleton key={n} className="h-32" />)}</div>
      ) : empty ? (
        <EmptyState icon={Wrench} title="Home services are coming soon" text="There's nothing to book here yet. Please check back shortly." action={<LinkButton to="/order/food" variant="outline">Order food instead</LinkButton>} />
      ) : typing ? (
        <section aria-live="polite">
          <SectionTitle>Results for “{q.trim()}”</SectionTitle>
          {searchError ? (
            <ErrorState text={searchError} />
          ) : !all ? (
            <Skeleton className="h-24" />
          ) : hits.length ? (
            <div className="grid gap-3 lg:grid-cols-2">{hits.map((s) => <ServiceRow key={s.id} service={s} />)}</div>
          ) : (
            <p className="text-sm text-slate-500">No services match that. Try another word.</p>
          )}
        </section>
      ) : (
        <>
          <TileRow tiles={banners} wide />
          {categories.length > 0 && (
            <section>
              <SectionTitle>What do you need?</SectionTitle>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {categories.map((c) => (
                  <Link key={c.id} to={categoryPath(c.id)} data-testid="category" className="rounded-[22px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ws-accent)]">
                    <Card className="flex h-full flex-col items-center gap-3 p-5 text-center transition hover:shadow-md">
                      {c.icon ? <img src={mediaUrl(c.icon)} alt="" className="h-14 w-14 object-contain" /> : <Wrench className="h-10 w-10 text-[var(--ws-accent)]" aria-hidden />}
                      <span className="text-sm font-semibold">{c.title}</span>
                      {(c.badge || c.hasSaleBadge) && <Badge tone="accent">{c.badge || "Sale"}</Badge>}
                    </Card>
                  </Link>
                ))}
              </div>
            </section>
          )}
          {rows.map(([title, tiles]) => <TileRow key={title} title={title} tiles={tiles} />)}
          {sections.map((s, i) => (
            <div key={i}>
              <TileRow title={s.title} tiles={(s.cards || []).filter((t) => t.imageUrl)} />
              {s.seeAllTargetCategoryId && (
                <Link to={categoryPath(s.seeAllTargetCategoryId)} className="inline-flex items-center text-sm font-semibold text-[var(--ws-accent-ink)]">See all <ChevronRight className="h-4 w-4" /></Link>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  )
}
