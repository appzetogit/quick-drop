import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { motion, useReducedMotion, useScroll, useTransform } from "framer-motion"
import { ArrowRight, Check, Play, Plus } from "lucide-react"
import Art from "../brand/Art"
import { LogoMark, Parcel, Pin } from "../brand/Logo"
import { Go } from "./Frame"

/** Adds .is-in once the element is on screen. Styles must look finished without it. */
function useSeen() {
  const ref = useRef(null)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return undefined
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setSeen(true); io.disconnect() } }, { threshold: 0.3 })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [])
  return [ref, seen]
}

function Heading({ title, text }) {
  return (
    <div className="qd-heading">
      <h2>{title}</h2>
      {text && <p>{text}</p>}
    </div>
  )
}

/** Column spans (of 12) for however many services are on. */
const SPANS = { 1: [12], 2: [7, 5], 3: [7, 5, 12], 4: [7, 5, 5, 7], 5: [7, 5, 5, 7, 12], 6: [7, 5, 5, 7, 7, 5] }

function ServicePanel({ service, span, flip }) {
  const [ref, seen] = useSeen()
  const shape = span === 12 ? "is-full" : span === 7 ? "is-wide" : "is-tall"
  return (
    <li ref={ref} className={`qd-panel is-${service.key} ${shape} ${flip ? "is-flip" : ""} ${seen ? "is-in" : ""}`} style={{ "--span": span }}>
      <div className="qd-panel-copy">
        <h3>{service.name}</h3>
        {service.line && <p>{service.line}</p>}
        {service.points?.length > 0 && (
          <ul>{service.points.map((t) => <li key={t}><Check aria-hidden="true" />{t}</li>)}</ul>
        )}
        <Link to={service.href} className="qd-panel-btn">{service.button_label || `Open ${service.name}`} <ArrowRight aria-hidden="true" /></Link>
      </div>
      <div className="qd-panel-art">{service.image_url ? <img src={service.image_url} alt="" loading="lazy" /> : <Art name={service.key} />}</div>
    </li>
  )
}

export function Services({ content, services }) {
  const spans = SPANS[Math.min(services.length, 6)] || SPANS[6]
  return (
    <section id="services" className="qd-section">
      <div className="qd-wrap">
        <Heading title={content.services.title} text={content.services.text} />
        <ul className="qd-panels">
          {services.map((s, i) => <ServicePanel key={s.key} service={s} span={spans[i]} flip={i === 3} />)}
        </ul>
      </div>
    </section>
  )
}

/** The parcel rides the road from the first step to the pin as you scroll. */
export function How({ content }) {
  const ref = useRef(null)
  const still = useReducedMotion()
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 75%", "end 55%"] })
  const along = useTransform(scrollYProgress, (v) => `${v * 100}%`)
  // The coloured road is always there; a grey cover slides off it.
  const cover = useTransform(scrollYProgress, (v) => 1 - v)
  return (
    <section id="how" className="qd-section qd-how">
      <div className="qd-wrap">
        <Heading title={content.how.title} />
        <div className="qd-road" ref={ref}>
          <div className="qd-road-line" aria-hidden="true">
            <motion.i className="qd-road-x" style={{ scaleX: still ? 0 : cover }} />
            <motion.i className="qd-road-y" style={{ scaleY: still ? 0 : cover }} />
            <motion.div className="qd-road-run is-x" style={still ? { x: "100%" } : { x: along }}><Parcel /></motion.div>
            <motion.div className="qd-road-run is-y" style={still ? { y: "100%" } : { y: along }}><Parcel /></motion.div>
            <Pin className="qd-road-pin" />
          </div>
          <ol>
            {content.how.steps.map((s, i) => (
              <li key={s.title} className={`is-step-${i + 1}`}>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  )
}

export function Account({ content }) {
  const { account } = content
  return (
    <section id="account" className="qd-section">
      <div className="qd-wrap qd-split">
        <Heading title={account.title} text={account.text} />
        <dl className="qd-facts">
          {account.points.map((f) => (
            <div key={f.title}><dt>{f.title}</dt><dd>{f.text}</dd></div>
          ))}
        </dl>
      </div>
    </section>
  )
}

export function Video({ content, video }) {
  const ref = useRef(null)
  const [playing, setPlaying] = useState(false)
  return (
    <section id="video" className="qd-section qd-video">
      <div className="qd-wrap qd-video-grid">
        <Heading title={content.video.title} text={content.video.text} />
        <div className="qd-video-frame">
          <video
            ref={ref}
            src={`${video}#t=0.1`}
            controls={playing}
            playsInline
            preload="metadata"
            onPlay={() => setPlaying(true)}
            aria-label={content.video.title}
          />
          {!playing && (
            <button type="button" onClick={() => ref.current?.play()?.catch(() => setPlaying(true))} aria-label="Play the video"><Play aria-hidden="true" /></button>
          )}
        </div>
      </div>
    </section>
  )
}

export function Earn({ content }) {
  const { earn } = content
  return (
    <section id="earn" className="qd-section qd-earn">
      <div className="qd-wrap">
        <Heading title={earn.title} text={earn.text} />
        <ul>
          {earn.items.map((e) => (
            <li key={e.title}>
              <h3>{e.title}</h3>
              <p>{e.text}</p>
              {e.button_href && <Go href={e.button_href} className="qd-btn">{e.button_label || "Find out more"} <ArrowRight aria-hidden="true" /></Go>}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

export function App({ content }) {
  const { app, links } = content
  const [ref, seen] = useSeen()
  return (
    <section id="app" className="qd-section">
      <div className="qd-wrap">
        <div className={`qd-app ${seen ? "is-in" : ""}`} ref={ref}>
          <div>
            <h2>{app.title}</h2>
            {app.text && <p>{app.text}</p>}
            <div className="qd-actions">
              {links.play_store && <Go href={links.play_store} className="qd-btn">Get it on Google Play</Go>}
              {links.app_store && <Go href={links.app_store} className="qd-btn">Download on the App Store</Go>}
            </div>
          </div>
          <LogoMark fly={seen} />
        </div>
      </div>
    </section>
  )
}

export function Faq({ content }) {
  return (
    <section id="faq" className="qd-section">
      <div className="qd-wrap qd-split">
        <Heading title={content.faq.title} />
        <div className="qd-faq">
          {content.faq.items.map((f) => (
            <details key={f.question}>
              <summary><span>{f.question}</span><Plus aria-hidden="true" /></summary>
              <p>{f.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  )
}
