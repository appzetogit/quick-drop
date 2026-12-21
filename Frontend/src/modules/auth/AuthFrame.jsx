import { useId, useState } from "react"
import { Link } from "react-router-dom"
import { ArrowLeft, ArrowRight, CircleAlert, Eye, EyeOff, LoaderCircle } from "lucide-react"
import Art from "../LandingPage/brand/Art"
import { Lockup, Parcel, Pin } from "../LandingPage/brand/Logo"
import { useSiteContent } from "../LandingPage/content/useHome"
import "./auth.css"

/**
 * The page every sign-in uses. `progress` (0 to 1) is how far along the parcel
 * is: it moves towards the pin with each step.
 *
 * `home` is where the logo goes; pass "" inside an app, which has no home page.
 */
export default function AuthFrame({
  tone = "orange", art = "parcel", heading, line, progress = 0,
  title, intro, back, home = "/", legal = "", children,
}) {
  const { brand } = useSiteContent()
  const logo = <Lockup name={brand.name} logoUrl={brand.logo_url} />
  return (
    <div className={`qd qd-auth is-${tone}`}>
      <header className="qd-auth-head">
        {home ? <Link to={home} className="qd-home" aria-label={`${brand.name}, home`}>{logo}</Link> : <span className="qd-home">{logo}</span>}
        {back && <Link to={back.to} className="qd-auth-back"><ArrowLeft aria-hidden="true" />{back.label}</Link>}
      </header>
      <aside className="qd-auth-side">
        <div className="qd-auth-say">
          <p className="qd-auth-big">{heading}</p>
          {line && <p>{line}</p>}
        </div>
        <div className="qd-auth-art is-in" aria-hidden="true"><Art name={art} /></div>
        <div className="qd-auth-road" aria-hidden="true">
          <div className="qd-auth-run" style={{ transform: `translateX(${Math.round(progress * 100)}%)` }}><Parcel /></div>
          <Pin tone="white" />
        </div>
      </aside>
      <main className="qd-auth-main">
        <h1>{title}</h1>
        {intro && <p className="qd-auth-intro">{intro}</p>}
        {children}
      </main>
      <footer className="qd-auth-foot">
        <Link to="/support">Help and support</Link>
        <Link to={`/terms${legal}`}>Terms</Link>
        <Link to={`/privacy${legal}`}>Privacy</Link>
      </footer>
    </div>
  )
}

/** A labelled text box. `prefix` sits inside it, such as +91. */
export function Field({ label, prefix, end, error, ...input }) {
  const id = useId()
  return (
    <div className="qd-field">
      <label htmlFor={id}>{label}</label>
      <div className="qd-input">
        {prefix && <span>{prefix}</span>}
        <input id={id} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : undefined} {...input} />
        {end}
      </div>
      {error && <p className="qd-field-error" id={`${id}-e`}>{error}</p>}
    </div>
  )
}

export function PasswordField(props) {
  const [shown, setShown] = useState(false)
  return (
    <Field
      {...props}
      type={shown ? "text" : "password"}
      end={
        <button type="button" onClick={() => setShown((v) => !v)} aria-label={shown ? "Hide password" : "Show password"}>
          {shown ? <EyeOff /> : <Eye />}
        </button>
      }
    />
  )
}

/** One real input over the boxes, so paste and code autofill both work. */
export function CodeField({ length = 4, value, onChange, label = "Code", inputRef, ...input }) {
  const id = useId()
  return (
    <div className="qd-field">
      <label htmlFor={id}>{label}</label>
      <div className="qd-code" style={{ "--n": length }}>
        <input
          id={id}
          ref={inputRef}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={value}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, length))}
          {...input}
        />
        {Array.from({ length }, (_, i) => (
          <span key={i} aria-hidden="true" className={i === Math.min(value.length, length - 1) ? "is-next" : ""}>{value[i] || ""}</span>
        ))}
      </div>
    </div>
  )
}

export function Notice({ children, good = false }) {
  if (!children) return null
  return (
    <p className={`qd-notice${good ? " is-good" : ""}`} role={good ? "status" : "alert"}>
      {!good && <CircleAlert aria-hidden="true" />}<span>{children}</span>
    </p>
  )
}

export function Submit({ busy, children, ...rest }) {
  return (
    <button type="submit" className="qd-btn qd-auth-submit" aria-busy={busy || undefined} {...rest}>
      {children}{busy ? <LoaderCircle className="qd-spin" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
    </button>
  )
}

export function Resend({ seconds, onClick, disabled }) {
  return seconds > 0
    ? <p className="qd-auth-note">You can ask for a new code in {seconds}s</p>
    : <p className="qd-auth-note">Didn&rsquo;t get it? <button type="button" className="qd-text-btn" onClick={onClick} disabled={disabled}>Send a new code</button></p>
}
