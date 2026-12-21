import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion"
import { ArrowRight, Clock, Mail, MapPin, Menu, MessageCircle, Phone, X } from "lucide-react"
import Art from "../brand/Art"
import { Lockup, LogoMark, Parcel, Pin } from "../brand/Logo"
import { SECTION_LABELS } from "../content/defaults"

/** A page of this site through the router, anything else as a normal link. */
export function Go({ href, children, ...rest }) {
  if (/^\/(?!\/)/.test(href || "")) return <Link to={href} {...rest}>{children}</Link>
  const outside = /^https:/i.test(href || "")
  return <a href={href} {...(outside ? { target: "_blank", rel: "noreferrer" } : {})} {...rest}>{children}</a>
}

// After signing in, straight to ordering on this site.
const AFTER_SIGN_IN = { from: { pathname: "/order" } }
const NAV = ["services", "how", "earn", "faq"]

export function Header({ content, visible }) {
  const [open, setOpen] = useState(false)
  const toggle = useRef(null)
  const links = NAV.filter((id) => visible.includes(id))

  useEffect(() => {
    if (!open) return undefined
    const onKey = (e) => {
      if (e.key !== "Escape") return
      setOpen(false)
      toggle.current?.focus()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  return (
    <header className="qd-header">
      <div className="qd-wrap qd-header-row">
        <Link to="/" className="qd-home" aria-label={`${content.brand.name}, home`} onClick={() => window.scrollTo(0, 0)}>
          <Lockup name={content.brand.name} logoUrl={content.brand.logo_url} />
        </Link>
        <nav className="qd-nav" aria-label="Main">
          {links.map((id) => <a key={id} href={`#${id}`}>{SECTION_LABELS[id]}</a>)}
          <Link to="/login" state={AFTER_SIGN_IN}>Sign in</Link>
        </nav>
        <Go href={content.hero.button_href} className="qd-btn qd-btn-sm">{content.hero.button_label}</Go>
        <button ref={toggle} type="button" className="qd-menu-btn" aria-expanded={open} aria-controls="qd-menu" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen((v) => !v)}>
          {open ? <X /> : <Menu />}
        </button>
      </div>
      {open && (
        <nav id="qd-menu" className="qd-menu" aria-label="Menu">
          {links.map((id) => <a key={id} href={`#${id}`} onClick={() => setOpen(false)}>{SECTION_LABELS[id]}</a>)}
          <Link to="/login" state={AFTER_SIGN_IN}>Sign in</Link>
        </nav>
      )}
    </header>
  )
}

export function Hero({ content, services }) {
  const { hero, links } = content
  return (
    <section className="qd-hero">
      <div className="qd-wrap qd-hero-grid">
        <div className="qd-hero-copy">
          <h1>{hero.title}</h1>
          {hero.text && <p>{hero.text}</p>}
          <div className="qd-actions">
            <Go href={hero.button_href} className="qd-btn">{hero.button_label} <ArrowRight aria-hidden="true" /></Go>
            {links.play_store && <Go href={links.play_store} className="qd-link">Get the Android app</Go>}
          </div>
        </div>
        <div className="qd-hero-art">
          {hero.image_url ? <img src={hero.image_url} alt="" /> : <LogoMark fly />}
        </div>
      </div>
      {services.length > 0 && (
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
    </section>
  )
}

/** The parcel's trip down the page, on screens with room beside the content. */
export function Rail() {
  const still = useReducedMotion()
  const { scrollYProgress } = useScroll()
  const smooth = useSpring(scrollYProgress, { stiffness: 140, damping: 28, mass: 0.4 })
  const y = useTransform(still ? scrollYProgress : smooth, (v) => `${v * 100}%`)
  return (
    <div className="qd-rail" aria-hidden="true">
      <motion.div className="qd-rail-run" style={{ y }}><Parcel /></motion.div>
      <Pin />
    </div>
  )
}

const SOCIAL = [["instagram", "Instagram"], ["facebook", "Facebook"], ["x", "X"], ["youtube", "YouTube"], ["linkedin", "LinkedIn"]]
const digits = (v) => String(v).replace(/[^\d+]/g, "")

export function Footer({ content, visible, services }) {
  const { contact, links, footer, brand } = content
  const social = SOCIAL.filter(([key]) => links[key])
  const ref = useRef(null)
  const still = useReducedMotion()
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end end"] })
  const x = useTransform(scrollYProgress, [0.1, 0.85], ["-86%", "0%"])

  return (
    <footer className="qd-footer" ref={ref}>
      <div className="qd-landing" aria-hidden="true">
        <motion.div className="qd-landing-run" style={still ? undefined : { x }}><Parcel /></motion.div>
        <Pin tone="white" />
      </div>
      <div className="qd-wrap qd-footer-grid">
        <div className="qd-contact" id="contact">
          <h2>{contact.title || "Talk to us"}</h2>
          <ul>
            {contact.phone && <li><a href={`tel:${digits(contact.phone)}`}><Phone aria-hidden="true" />{contact.phone}</a></li>}
            {contact.whatsapp && <li><a href={`https://wa.me/${digits(contact.whatsapp).replace("+", "")}`} target="_blank" rel="noreferrer"><MessageCircle aria-hidden="true" />WhatsApp {contact.whatsapp}</a></li>}
            {contact.email && <li><a href={`mailto:${contact.email}`}><Mail aria-hidden="true" />{contact.email}</a></li>}
            {contact.address && (
              <li>{contact.map_url
                ? <a href={contact.map_url} target="_blank" rel="noreferrer"><MapPin aria-hidden="true" /><span className="qd-address">{contact.address}</span></a>
                : <span className="qd-plain"><MapPin aria-hidden="true" /><span className="qd-address">{contact.address}</span></span>}</li>
            )}
            {contact.hours && <li><span className="qd-plain"><Clock aria-hidden="true" />{contact.hours}</span></li>}
          </ul>
        </div>
        {services.length > 0 && (
          <nav aria-label="Order">
            <h3>Order</h3>
            <ul>{services.map((s) => <li key={s.key}><Link to={s.href}>{s.name}</Link></li>)}</ul>
          </nav>
        )}
        <nav aria-label="Help and policies">
          <h3>Help</h3>
          <ul>
            <li><Link to="/support">Help and support</Link></li>
            {visible.includes("faq") && <li><a href="#faq">Common questions</a></li>}
            <li><Link to="/terms">Terms</Link></li>
            <li><Link to="/privacy">Privacy</Link></li>
          </ul>
        </nav>
        <nav aria-label="Company">
          <h3>Company</h3>
          <ul>
            <li><Link to="/about">About us</Link></li>
            <li><Link to="/careers">Careers</Link></li>
            <li><Link to="/newsroom">Newsroom</Link></li>
          </ul>
        </nav>
        {social.length > 0 && (
          <nav aria-label="Social media">
            <h3>Follow</h3>
            <ul>{social.map(([key, label]) => <li key={key}><a href={links[key]} target="_blank" rel="noreferrer">{label}</a></li>)}</ul>
          </nav>
        )}
      </div>
      <div className="qd-wrap qd-footer-end">
        <span>{footer.line}</span>
        <span>© {new Date().getFullYear()} {brand.name}</span>
      </div>
    </footer>
  )
}
