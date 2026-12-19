import { useEffect, useState } from "react"
import { Link, useParams } from "react-router-dom"
import { ChevronLeft, Wrench } from "lucide-react"
import { api, errorText } from "../lib/api"
import { EmptyState, ErrorState, LinkButton, SectionTitle, Skeleton } from "../components/ui"
import { ServiceRow } from "./ServicesHome"
import { isBookable } from "./sp"

const START = { loading: true, error: "", title: "", groups: [] }

const groupByBrand = (services) => {
  const groups = new Map()
  for (const s of services) {
    const key = String(s.brandId)
    if (!groups.has(key)) groups.set(key, { key, name: s.brandName || "Services", list: [] })
    groups.get(key).list.push(s)
  }
  return [...groups.values()]
}

/** Everything bookable in one category, grouped by brand. */
export default function CategoryPage() {
  const { id } = useParams()
  const [tries, setTries] = useState(0)
  const [state, setState] = useState(START)

  useEffect(() => {
    let alive = true
    setState(START)
    Promise.all([
      api("/sp/public/services", { query: { categoryId: id }, auth: false }),
      api("/sp/public/categories", { auth: false }).catch(() => null),
    ])
      .then(([s, c]) => {
        if (!alive) return
        const title = c?.categories?.find((x) => x.id === id)?.title || "Services"
        setState({ loading: false, error: "", title, groups: groupByBrand((s?.services || []).filter(isBookable)) })
      })
      .catch((e) => alive && setState({ ...START, loading: false, error: errorText(e) }))
    return () => {
      alive = false
    }
  }, [id, tries])

  return (
    <div className="space-y-6">
      <Link to="/order/services" className="inline-flex items-center gap-1 text-sm font-semibold text-slate-500 hover:text-slate-800"><ChevronLeft className="h-4 w-4" /> All services</Link>
      {state.error ? (
        <ErrorState text={state.error} onRetry={() => setTries((n) => n + 1)} />
      ) : state.loading ? (
        <div className="grid gap-3 lg:grid-cols-2">{Array.from({ length: 4 }, (_, n) => <Skeleton key={n} className="h-24" />)}</div>
      ) : (
        <>
          <h1 className="text-2xl font-bold tracking-tight">{state.title}</h1>
          {!state.groups.length && <EmptyState icon={Wrench} title="Nothing to book here yet" text="Services in this category are on their way." action={<LinkButton to="/order/services">See other services</LinkButton>} />}
          {state.groups.map((g) => (
            <section key={g.key}>
              <SectionTitle>{g.name}</SectionTitle>
              <div className="grid gap-3 lg:grid-cols-2">{g.list.map((s) => <ServiceRow key={s.id} service={s} />)}</div>
            </section>
          ))}
        </>
      )}
    </div>
  )
}
