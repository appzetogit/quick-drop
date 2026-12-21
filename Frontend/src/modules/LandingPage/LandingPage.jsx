import { useEffect } from "react"
import { BrandLoader } from "./brand/Logo"
import { isPreview, useHome } from "./content/useHome"
import { Footer, Header, Hero, Rail } from "./sections/Frame"
import { Account, App, Earn, Faq, How, Services, Video } from "./sections/Sections"

const SECTIONS = { services: Services, how: How, account: Account, video: Video, earn: Earn, app: App, faq: Faq }

/** What a section needs before it is worth showing (and linking to). */
const hasContent = (id, home) =>
  ({
    services: home.services.length > 0,
    how: home.content.how.steps.length > 0,
    account: home.content.account.points.length > 0,
    video: Boolean(home.video),
    earn: home.content.earn.items.length > 0,
    app: Boolean(home.content.links.play_store || home.content.links.app_store),
    faq: home.content.faq.items.length > 0,
  })[id]

const setMeta = (name, value) => {
  let tag = document.querySelector(`meta[name="${name}"]`)
  if (!tag) {
    tag = document.createElement("meta")
    tag.name = name
    document.head.appendChild(tag)
  }
  const before = tag.content
  tag.content = value
  return () => { tag.content = before }
}

export default function LandingPage() {
  const home = useHome()
  const { ready, content } = home

  useEffect(() => {
    if (content.seo.title) document.title = content.seo.title
    if (content.seo.description) setMeta("description", content.seo.description)
  }, [content.seo.title, content.seo.description])

  // The app's screens lock pinch-zoom; a public page should not.
  useEffect(() => setMeta("viewport", "width=device-width, initial-scale=1"), [])

  if (!ready) return <BrandLoader />

  const visible = content.sections.filter((s) => s.visible !== false && SECTIONS[s.id] && hasContent(s.id, home)).map((s) => s.id)
  // In the editor's preview, links stay put instead of leaving the page.
  const hold = isPreview() ? (e) => {
    const a = e.target.closest("a")
    if (a && !a.getAttribute("href")?.startsWith("#")) { e.preventDefault(); e.stopPropagation() }
  } : undefined

  return (
    <div className="qd" onClickCapture={hold}>
      <a className="qd-skip" href="#main">Skip to content</a>
      <Header content={content} visible={visible} />
      <main id="main">
        <Hero content={content} services={home.services} />
        {visible.map((id) => {
          const Section = SECTIONS[id]
          return <Section key={id} content={content} services={home.services} video={home.video} />
        })}
      </main>
      <Footer content={content} visible={visible} services={home.services} />
      <Rail />
    </div>
  )
}
