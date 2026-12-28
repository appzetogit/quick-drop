import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import Art from "../../LandingPage/brand/Art"
import { getSite, useHome } from "../../LandingPage/content/useHome"
import { Earn } from "../../LandingPage/sections/Sections"
import PageShell from "../PageShell"

/*
 * About, Careers and Newsroom. The text is edited in the admin (Taxi, CMS,
 * "Footer Policies & About"); these are what shows while a page is empty, so
 * nothing here may be a claim, a job or an announcement that is not real.
 */
const PAGES = {
  about: {
    key: "about_us",
    title: "About QuickDrops India",
    html: "<p>QuickDrops India is one place to order food and daily needs, book a ride or send a parcel.</p><p>You use the same phone number on the website and in the app. You see the price before you confirm, and you can follow each step on your order page.</p><h2>Who does the work</h2><p>Your orders are prepared by independent restaurants and shops, and carried by riders and drivers who work with us. We check partner applications before they go live.</p>",
  },
  careers: {
    key: "careers",
    title: "Work with QuickDrops India",
    html: "<p>We list open jobs on this page when we have them. There are none listed right now.</p><p>You can still write to us. Tell us what you do and the kind of work you want, and attach your CV. Our email address is at the bottom of this page.</p>",
  },
  newsroom: {
    key: "newsroom",
    title: "Newsroom",
    html: "<h2>December 2026: order on the website</h2><p>You can now order from your computer or phone browser at quickdropsindia.com, as well as in the Android app. Food, daily needs, rides and parcels each have their own page.</p><h2>Writing about us?</h2><p>Our phone number and email address are at the bottom of this page.</p>",
  },
}

/** The saved text with its first heading taken out, to use as the page's own. */
export function readPage(saved, fallback) {
  const parse = (html) => new DOMParser().parseFromString(html, "text/html").body
  let body = parse(saved || "")
  // Older saves are escaped once: "&lt;h1&gt;".
  if (!body.children.length && /<\w+[^>]*>/.test(body.textContent)) body = parse(body.textContent)
  if (!body.textContent.trim()) return fallback
  const heading = body.querySelector("h1")
  const title = heading?.textContent.trim() || fallback.title
  heading?.remove()
  return { title, html: body.innerHTML.replace(/<(\/?)h1\b/gi, "<$1h2") }
}

export default function CompanyPage({ page }) {
  const fallback = PAGES[page]
  const { content, services } = useHome()
  const [saved, setSaved] = useState(null)

  useEffect(() => {
    let alive = true
    getSite("/taxi/common/landing-page/settings")
      .then((d) => alive && setSaved(d?.pages || {}))
      .catch(() => alive && setSaved({}))
    return () => { alive = false }
  }, [])

  const { title, html } = saved ? readPage(saved[fallback.key], fallback) : { title: fallback.title, html: "" }
  useEffect(() => {
    document.title = /quick ?drop/i.test(title) ? title : `${title} | QuickDrops India`
  }, [title])

  return (
    <PageShell title={title}>
      <div className="qd-wrap qd-page-body is-single">
        {saved ? <article className="qd-doc" dangerouslySetInnerHTML={{ __html: html }} /> : <p className="qd-loading" role="status">Loading</p>}
      </div>
      {page === "about" && services.length > 0 && (
        <nav className="qd-wrap qd-dock-wrap" aria-label="Choose a service">
          <ul className="qd-dock" style={{ "--n": services.length }}>
            {services.map((s) => (
              <li key={s.key}>
                <Link to={s.href} className={`qd-dock-item is-${s.key}`}>
                  <span className="qd-dock-art">{s.image_url ? <img src={s.image_url} alt="" /> : <Art name={s.key} />}</span>
                  <span>{s.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {page === "careers" && <Earn content={content} />}
    </PageShell>
  )
}
