import { ArrowRight, Check } from "lucide-react"
import { Link } from "react-router-dom"
import Art from "../../LandingPage/brand/Art"
import { PARTNER_TYPES } from "../partnerApi"

/*
 * The Medical (pharmacy) card is not offered on the public page: the payment
 * gateway's review asked for no medicine/pharmacy content on the website. The
 * medical sign-up itself still exists (PARTNER_TYPES.medical) for invited
 * pharmacies.
 *
 * Restaurants have a complete sign-in and onboarding of their own.
 */
const OPTIONS = [
  { type: "restaurant", look: "food", to: "/food/restaurant/login", points: ["Take orders online", "Manage your own menu"] },
  { type: "store", look: "dailyneeds", to: "/partner/login/store", points: ["List your products", "Keep track of your stock"] },
]

export default function ChoosePartner() {
  return (
    <div className="qd qd-choose">
      <h1>Sell on QuickDrops India</h1>
      <p>Choose your business to sign in or register. We check every application before it goes live.</p>
      <ul className="qd-panels">
        {OPTIONS.map(({ type, look, to, points }) => (
          <li key={type} className={`qd-panel is-tall is-in is-${look}`} style={{ "--span": 6 }}>
            <div className="qd-panel-copy">
              <h2>{PARTNER_TYPES[type].label}</h2>
              <p>{PARTNER_TYPES[type].blurb}</p>
              <ul>{points.map((p) => <li key={p}><Check aria-hidden="true" />{p}</li>)}</ul>
              <Link to={to} className="qd-panel-btn" aria-label={`Sign in or register: ${PARTNER_TYPES[type].label}`}>Sign in or register <ArrowRight aria-hidden="true" /></Link>
            </div>
            <div className="qd-panel-art"><Art name={look} /></div>
          </li>
        ))}
      </ul>
    </div>
  )
}
