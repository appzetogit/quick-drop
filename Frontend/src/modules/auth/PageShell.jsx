import { Link } from "react-router-dom"
import { Clock, Mail, MapPin, MessageCircle, Phone } from "lucide-react"
import { Lockup } from "../LandingPage/brand/Logo"
import { useSiteContent } from "../LandingPage/content/useHome"
import "./auth.css"

const digits = (v) => String(v).replace(/[^\d+]/g, "")

/** Header, title band and contact strip for support and policy pages. */
export default function PageShell({ title, intro, top, contact, children }) {
  const site = useSiteContent()
  const { brand } = site
  const c = contact || site.contact
  return (
    <div className="qd qd-page">
      <a href="#page" className="qd-skip">Skip to content</a>
      <header className="qd-header">
        <div className="qd-wrap qd-header-row">
          <Link to="/" className="qd-home" aria-label={`${brand.name}, home`}><Lockup name={brand.name} logoUrl={brand.logo_url} /></Link>
          <Link to="/order" className="qd-btn qd-btn-sm">Order now</Link>
        </div>
      </header>
      <div className="qd-page-top">
        <div className="qd-wrap">
          <h1>{title}</h1>
          {intro && <p>{intro}</p>}
          {top}
        </div>
      </div>
      <main id="page" style={{ flex: 1 }}>{children}</main>
      <footer className="qd-reach">
        <div className="qd-wrap">
          <h2>{site.contact.title || "Talk to us"}</h2>
          <ul>
            {c.phone && <li><a href={`tel:${digits(c.phone)}`}><Phone aria-hidden="true" />{c.phone}</a></li>}
            {c.whatsapp && <li><a href={`https://wa.me/${digits(c.whatsapp).replace("+", "")}`} target="_blank" rel="noreferrer"><MessageCircle aria-hidden="true" />WhatsApp {c.whatsapp}</a></li>}
            {c.email && <li><a href={`mailto:${c.email}`}><Mail aria-hidden="true" />{c.email}</a></li>}
            {c.address && <li><span><MapPin aria-hidden="true" /><span className="qd-address">{c.address}</span></span></li>}
            {c.hours && <li><span><Clock aria-hidden="true" />{c.hours}</span></li>}
          </ul>
          <nav className="qd-reach-end" aria-label="Help and policies">
            <Link to="/about">About us</Link>
            <Link to="/careers">Careers</Link>
            <Link to="/newsroom">Newsroom</Link>
            <Link to="/support">Help</Link>
            <Link to="/terms">Terms</Link>
            <Link to="/privacy">Privacy</Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}
