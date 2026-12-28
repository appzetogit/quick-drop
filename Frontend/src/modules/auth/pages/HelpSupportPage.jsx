import { useEffect, useState } from "react"
import { Plus } from "lucide-react"
import api from "@food/api"
import { API_ENDPOINTS } from "@food/api/config"
import { useSiteContent } from "../../LandingPage/content/useHome"
import { Field } from "../AuthFrame"
import PageShell from "../PageShell"

/**
 * Help and support. Shows what the admin wrote in Help & Support; until then,
 * the home page's questions. Phone and email come from Website Home Page unless
 * Help & Support has its own.
 */
export default function HelpSupportPage() {
  const site = useSiteContent()
  const [saved, setSaved] = useState(null)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState("")
  const [active, setActive] = useState(0)

  useEffect(() => {
    document.title = "Help and support | QuickDrops India"
    let alive = true
    api.get(API_ENDPOINTS.ADMIN.HELP_SUPPORT_PUBLIC || "/food/pages/help_support")
      .then((res) => alive && setSaved(res.data?.data || null))
      .catch((err) => console.warn("Help content not loaded:", err?.message || err))
      .finally(() => alive && setLoading(false))
    return () => { alive = false }
  }, [])

  const own = (saved?.categories || []).filter((c) => c?.faqs?.length)
  const categories = own.length ? own : [{ title: site.faq.title || "Common questions", faqs: site.faq.items }]
  const contact = { ...site.contact, phone: saved?.contactPhone || site.contact.phone, email: saved?.contactEmail || site.contact.email }

  const term = search.trim().toLowerCase()
  const found = term
    ? categories.flatMap((c) => c.faqs).filter((q) => `${q.question} ${q.answer}`.toLowerCase().includes(term))
    : null
  const current = categories[active] || categories[0]
  const list = found || current.faqs

  return (
    <PageShell
      title={own.length && saved.title ? saved.title : "How can we help?"}
      intro={own.length ? saved.description : "Search for an answer, or talk to us."}
      contact={contact}
      top={<Field label="Search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Payment, prescription, sign in" />}
    >
      {loading ? (
        <p className="qd-loading" role="status">Loading</p>
      ) : (
        <div className={`qd-wrap qd-page-body${categories.length > 1 ? "" : " is-single"}`}>
          {categories.length > 1 && (
            <nav className="qd-tabs" aria-label="Topics">
              {categories.map((c, i) => (
                <button key={c.title} type="button" aria-current={!found && i === active ? "true" : undefined} onClick={() => { setSearch(""); setActive(i) }}>{c.title}</button>
              ))}
            </nav>
          )}
          <section aria-live="polite">
            <h2>{found ? `${found.length} ${found.length === 1 ? "answer" : "answers"} for “${search.trim()}”` : current.title}</h2>
            {list.length > 0 ? (
              <div className="qd-faq">
                {list.map((q) => (
                  <details key={q.question}>
                    <summary>{q.question}<Plus aria-hidden="true" /></summary>
                    <p>{q.answer}</p>
                  </details>
                ))}
              </div>
            ) : (
              <p>Try a different word, or contact us below. <button type="button" className="qd-text-btn" onClick={() => setSearch("")}>Clear search</button></p>
            )}
          </section>
        </div>
      )}
    </PageShell>
  )
}
