import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowDown, ArrowUp, ChevronDown, ExternalLink, ImagePlus, Loader2, Monitor, Plus, RotateCcw, Smartphone, Trash2 } from "lucide-react"
import { Link } from "react-router-dom"
import { toast } from "sonner"
import { adminAPI } from "@food/api"
import { Switch } from "@food/components/ui/switch"
import { DEFAULT_HOME, SECTION_LABELS, withDefaults } from "../../../../LandingPage/content/defaults"
import { PREVIEW_MESSAGE, PREVIEW_READY } from "../../../../LandingPage/content/useHome"

/*
 * Master -> Website Home Page: everything the home page of the website says.
 *
 * The form edits a copy; the frame beside it is the real page showing that copy.
 * "Save draft" keeps it for later, "Publish" puts it on the website, and
 * "Go back" swaps in the version before the last publish.
 */

const field = "w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-900 focus:ring-1 focus:ring-neutral-900"
const iconBtn = "inline-flex h-9 w-9 items-center justify-center rounded-lg text-neutral-600 hover:bg-neutral-100 disabled:opacity-30"
const lightBtn = "inline-flex items-center justify-center gap-2 rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-40"
const messageOf = (err, fallback) => err?.response?.data?.message || fallback
const when = (iso) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })

/** Copy of `source` with the value at a path like "hero.title" replaced. */
export const setAt = (source, path, value) => {
  const [key, ...rest] = Array.isArray(path) ? path : path.split(".")
  const copy = Array.isArray(source) ? [...source] : { ...source }
  copy[key] = rest.length ? setAt(source?.[key], rest, value) : value
  return copy
}
export const move = (list, from, to) => {
  if (to < 0 || to >= list.length) return list
  const copy = [...list]
  copy.splice(to, 0, ...copy.splice(from, 1))
  return copy
}

function Text({ label, hint, value, onChange, max, lines, type = "text", placeholder }) {
  const Tag = lines ? "textarea" : "input"
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-neutral-700">{label}</span>
      <Tag className={field} value={value || ""} maxLength={max} rows={lines} type={lines ? undefined : type} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      {hint && <span className="mt-1 block text-xs text-neutral-500">{hint}</span>}
    </label>
  )
}

function Picture({ label, hint, value, onChange }) {
  const [busy, setBusy] = useState(false)
  const pick = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    if (file.size > 5 * 1024 * 1024) return toast.error("The image must be under 5 MB")
    setBusy(true)
    try {
      const res = await adminAPI.uploadWebsiteHomeImage(file)
      onChange(res?.data?.data?.url || "")
    } catch (err) {
      toast.error(messageOf(err, "Could not upload the image"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-neutral-700">{label}</p>
      <div className="flex items-center gap-3">
        {value && <img src={value} alt="" className="h-14 w-14 rounded-lg border border-neutral-200 object-contain" />}
        <label className={`${lightBtn} cursor-pointer focus-within:ring-2 focus-within:ring-neutral-900`}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ImagePlus className="h-4 w-4" />} {value ? "Change" : "Upload"}
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={busy} onChange={pick} aria-label={label} />
        </label>
        {value && <button type="button" className="text-sm font-medium text-neutral-600 hover:text-neutral-900" onClick={() => onChange("")}>Remove</button>}
      </div>
      {hint && <p className="mt-1 text-xs text-neutral-500">{hint}</p>}
    </div>
  )
}

function MoveButtons({ index, count, onMove, name }) {
  return (
    <>
      <button type="button" className={iconBtn} disabled={index === 0} onClick={() => onMove(index - 1)} aria-label={`Move ${name} up`}><ArrowUp className="h-4 w-4" /></button>
      <button type="button" className={iconBtn} disabled={index === count - 1} onClick={() => onMove(index + 1)} aria-label={`Move ${name} down`}><ArrowDown className="h-4 w-4" /></button>
    </>
  )
}

function Panel({ title, note, open, onToggle, tools, children }) {
  return (
    <section className="rounded-xl border border-neutral-200 bg-white">
      <div className="flex items-center gap-1 pr-3">
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-12 flex-1 items-center gap-2 px-4 py-3 text-left">
          <ChevronDown className={`h-4 w-4 shrink-0 text-neutral-500 transition-transform ${open ? "" : "-rotate-90"}`} />
          <span className="text-sm font-semibold text-neutral-900">{title}</span>
          {note && <span className="truncate text-xs text-neutral-500">{note}</span>}
        </button>
        {tools}
      </div>
      {open && <div className="space-y-4 border-t border-neutral-200 p-4">{children}</div>}
    </section>
  )
}

/** A list of small cards that can be reordered, added to and removed from. */
function Items({ list, onChange, max, blank, addLabel, name, children }) {
  return (
    <div className="space-y-3">
      {list.map((item, i) => (
        <div key={i} className="rounded-lg border border-neutral-200 p-3">
          <div className="mb-2 flex items-center">
            <span className="flex-1 text-xs font-medium text-neutral-500">{name} {i + 1}</span>
            <MoveButtons index={i} count={list.length} name={`${name} ${i + 1}`} onMove={(to) => onChange(move(list, i, to))} />
            <button type="button" className={iconBtn} aria-label={`Delete ${name} ${i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
          </div>
          <div className="space-y-3">{children(item, (key, v) => onChange(setAt(list, [i, key], v)))}</div>
        </div>
      ))}
      {list.length < max && <button type="button" className={lightBtn} onClick={() => onChange([...list, { ...blank }])}><Plus className="h-4 w-4" /> {addLabel}</button>}
    </div>
  )
}

const FRAMES = { desktop: { w: 1280, h: 800 }, phone: { w: 375, h: 720 } }

/** The real page in a frame, scaled to fit, showing the unsaved copy. */
function Preview({ content }) {
  const [device, setDevice] = useState("desktop")
  const [width, setWidth] = useState(0)
  const box = useRef(null)
  const frame = useRef(null)
  const latest = useRef(content)
  latest.current = content

  const send = useCallback(() => {
    frame.current?.contentWindow?.postMessage({ type: PREVIEW_MESSAGE, content: latest.current }, window.location.origin)
  }, [])
  useEffect(() => {
    const onReady = (e) => {
      if (e.origin === window.location.origin && e.source === frame.current?.contentWindow && e.data?.type === PREVIEW_READY) send()
    }
    window.addEventListener("message", onReady)
    return () => window.removeEventListener("message", onReady)
  }, [send])
  useEffect(() => {
    const t = setTimeout(send, 150)
    return () => clearTimeout(t)
  }, [content, send])
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === "undefined") return undefined
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])

  const { w, h } = FRAMES[device]
  const scale = Math.min(1, (width || w) / w)
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold text-neutral-900">Preview</p>
        <div className="flex rounded-lg border border-neutral-300 bg-white p-0.5" role="group" aria-label="Preview size">
          {[["desktop", Monitor, "Desktop"], ["phone", Smartphone, "Phone"]].map(([key, Icon, label]) => (
            <button key={key} type="button" aria-pressed={device === key} onClick={() => setDevice(key)} className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium ${device === key ? "bg-neutral-900 text-white" : "text-neutral-700"}`}>
              <Icon className="h-3.5 w-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>
      <div ref={box} className="overflow-hidden rounded-xl border border-neutral-200 bg-neutral-100" style={{ height: h * scale }}>
        <iframe ref={frame} title="Home page preview" src="/?preview" style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: "0 0", marginLeft: Math.max(0, (width - w * scale) / 2), border: 0 }} />
      </div>
    </div>
  )
}

export default function WebsiteHome() {
  const [content, setContent] = useState(null)
  const [meta, setMeta] = useState(null)
  const [saved, setSaved] = useState("")
  const [open, setOpen] = useState("contact")
  const [busy, setBusy] = useState("")
  const [failed, setFailed] = useState(false)

  const fill = useCallback((d) => {
    const next = withDefaults(d?.draft || d?.published)
    setMeta(d)
    setContent(next)
    setSaved(JSON.stringify(next))
  }, [])
  const load = useCallback(async () => {
    setFailed(false)
    try {
      fill((await adminAPI.getWebsiteHome())?.data?.data || {})
    } catch (err) {
      setFailed(true)
      toast.error(messageOf(err, "Could not load the home page"))
    }
  }, [fill])
  useEffect(() => { load() }, [load])

  const dirty = useMemo(() => Boolean(content) && JSON.stringify(content) !== saved, [content, saved])
  useEffect(() => {
    if (!dirty) return undefined
    const warn = (e) => e.preventDefault()
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  const run = async (name, call, done) => {
    setBusy(name)
    try {
      fill((await call())?.data?.data)
      toast.success(done)
    } catch (err) {
      toast.error(messageOf(err, "That did not work. Try again."))
    } finally {
      setBusy("")
    }
  }

  if (!content) {
    return (
      <div className="flex flex-col items-center gap-3 py-24">
        {failed ? <><p className="text-sm text-neutral-600">The home page settings could not be loaded.</p><button type="button" className={lightBtn} onClick={load}>Try again</button></> : <Loader2 className="h-6 w-6 animate-spin text-neutral-500" />}
      </div>
    )
  }

  const set = (path) => (value) => setContent((c) => setAt(c, path, value))
  const panel = (id) => ({ open: open === id, onToggle: () => setOpen(open === id ? "" : id) })
  const c = content

  const bodies = {
    services: (
      <>
        <Text label="Heading" max={90} value={c.services.title} onChange={set("services.title")} />
        <Text label="Text under it" max={220} lines={2} value={c.services.text} onChange={set("services.text")} />
        <p className="text-xs text-neutral-500">A service that is off in <Link className="font-medium underline" to="/admin/master/app-services">App Services</Link> is hidden here by itself.</p>
        {c.services.items.map((s, i) => (
          <details key={s.key} className="rounded-lg border border-neutral-200 p-3">
            <summary className="cursor-pointer text-sm font-medium text-neutral-900">{s.name || s.key}{s.visible === false && <span className="ml-2 text-xs font-normal text-neutral-500">Hidden</span>}</summary>
            <div className="mt-3 space-y-3">
              <div className="flex items-center gap-2">
                <Switch checked={s.visible !== false} onCheckedChange={set(["services", "items", i, "visible"])} aria-label={`Show ${s.name}`} />
                <span className="flex-1 text-sm text-neutral-700">Show on the home page</span>
                <MoveButtons index={i} count={c.services.items.length} name={s.name} onMove={(to) => set("services.items")(move(c.services.items, i, to))} />
              </div>
              {s.key === "services" && <p className="text-xs text-amber-700">Add home services customers can book before you show this.</p>}
              <Text label="Name" max={24} value={s.name} onChange={set(["services", "items", i, "name"])} />
              <Text label="One line about it" max={140} lines={2} value={s.line} onChange={set(["services", "items", i, "line"])} />
              <Text label="Points with a tick" hint="One per line, up to 4." lines={3} value={(s.points || []).join("\n")} onChange={(v) => set(["services", "items", i, "points"])(v.split("\n").slice(0, 4))} />
              <Text label="Button" max={28} value={s.button_label} onChange={set(["services", "items", i, "button_label"])} />
              <Picture label="Picture" hint="Leave empty for the drawing. A square picture fits best." value={s.image_url} onChange={set(["services", "items", i, "image_url"])} />
            </div>
          </details>
        ))}
      </>
    ),
    how: (
      <>
        <Text label="Heading" max={90} value={c.how.title} onChange={set("how.title")} />
        <Items list={c.how.steps} onChange={set("how.steps")} max={3} blank={{ title: "", text: "" }} addLabel="Add step" name="Step">
          {(s, put) => <><Text label="Title" max={40} value={s.title} onChange={(v) => put("title", v)} /><Text label="Text" max={180} lines={2} value={s.text} onChange={(v) => put("text", v)} /></>}
        </Items>
      </>
    ),
    account: (
      <>
        <Text label="Heading" max={90} value={c.account.title} onChange={set("account.title")} />
        <Text label="Text under it" max={220} lines={2} value={c.account.text} onChange={set("account.text")} />
        <Items list={c.account.points} onChange={set("account.points")} max={6} blank={{ title: "", text: "" }} addLabel="Add point" name="Point">
          {(s, put) => <><Text label="Title" max={40} value={s.title} onChange={(v) => put("title", v)} /><Text label="Text" max={160} lines={2} value={s.text} onChange={(v) => put("text", v)} /></>}
        </Items>
      </>
    ),
    video: (
      <>
        <Text label="Heading" max={90} value={c.video.title} onChange={set("video.title")} />
        <Text label="Text under it" max={220} lines={2} value={c.video.text} onChange={set("video.text")} />
        <p className="text-xs text-neutral-500">Change the video in <Link className="font-medium underline" to="/admin/master/homepage-video">Homepage Video</Link>. With no video, this section is hidden.</p>
      </>
    ),
    earn: (
      <>
        <Text label="Heading" max={90} value={c.earn.title} onChange={set("earn.title")} />
        <Text label="Text under it" max={220} lines={2} value={c.earn.text} onChange={set("earn.text")} />
        <Items list={c.earn.items} onChange={set("earn.items")} max={4} blank={{ title: "", text: "", button_label: "", button_href: "" }} addLabel="Add a way to earn" name="Row">
          {(s, put) => (
            <>
              <Text label="Title" max={40} value={s.title} onChange={(v) => put("title", v)} />
              <Text label="Text" max={160} lines={2} value={s.text} onChange={(v) => put("text", v)} />
              <Text label="Button" max={28} value={s.button_label} onChange={(v) => put("button_label", v)} />
              <Text label="Button link" max={500} value={s.button_href} placeholder="/partner or https://…" onChange={(v) => put("button_href", v)} />
            </>
          )}
        </Items>
      </>
    ),
    app: (
      <>
        <Text label="Heading" max={90} value={c.app.title} onChange={set("app.title")} />
        <Text label="Text under it" max={220} lines={2} value={c.app.text} onChange={set("app.text")} />
        <p className="text-xs text-neutral-500">Buttons appear for the app links you fill in under "App and social links".</p>
      </>
    ),
    faq: (
      <>
        <Text label="Heading" max={90} value={c.faq.title} onChange={set("faq.title")} />
        <Items list={c.faq.items} onChange={set("faq.items")} max={20} blank={{ question: "", answer: "" }} addLabel="Add question" name="Question">
          {(s, put) => <><Text label="Question" max={160} value={s.question} onChange={(v) => put("question", v)} /><Text label="Answer" max={900} lines={3} value={s.answer} onChange={(v) => put("answer", v)} /></>}
        </Items>
      </>
    ),
  }

  return (
    <div className="mx-auto max-w-[1500px] space-y-5 p-4 text-neutral-900 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Website Home Page</h1>
          <p className="mt-1 text-sm text-neutral-500">
            {dirty ? "You have changes that are not saved." : meta?.draft ? `Showing your draft from ${when(meta.draftAt)}. It is not on the website yet.` : meta?.publishedAt ? `On the website since ${when(meta.publishedAt)}.` : "The website shows the built-in text until you publish."}
          </p>
          <p className="mt-1 text-sm text-neutral-500">
            Other pages: <Link className="font-medium underline" to="/taxi/admin/settings/cms/about">About, Careers and Newsroom</Link>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href="/" target="_blank" rel="noreferrer" className={lightBtn}>View website <ExternalLink className="h-4 w-4" /></a>
          {meta?.canGoBack && (
            <button type="button" className={lightBtn} disabled={Boolean(busy)} onClick={() => window.confirm("Put the previous version of the home page back on the website? Any draft is removed. You can switch back the same way.") && run("restore", adminAPI.restoreWebsiteHome, "The previous version is on the website")}>
              <RotateCcw className="h-4 w-4" /> Go back
            </button>
          )}
          {meta?.draft && <button type="button" className={lightBtn} disabled={Boolean(busy)} onClick={() => window.confirm("Remove your draft and show what is on the website?") && run("discard", adminAPI.discardWebsiteHomeDraft, "Draft removed")}>Remove draft</button>}
          <button type="button" className={lightBtn} disabled={Boolean(busy) || !dirty} onClick={() => run("draft", () => adminAPI.saveWebsiteHomeDraft(content), "Draft saved")}>
            {busy === "draft" && <Loader2 className="h-4 w-4 animate-spin" />} Save draft
          </button>
          <button type="button" disabled={Boolean(busy) || (!dirty && !meta?.draft)} onClick={() => run("publish", () => adminAPI.publishWebsiteHome(content), "Published. The website shows it now.")} className="inline-flex items-center gap-2 rounded-lg bg-neutral-900 px-5 py-2 text-sm font-semibold text-white hover:bg-black disabled:opacity-40">
            {busy === "publish" && <Loader2 className="h-4 w-4 animate-spin" />} Publish
          </button>
        </div>
      </div>

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,480px)_minmax(0,1fr)]">
        <div className="order-2 space-y-3 xl:order-1">
          <Panel title="Contact and address" {...panel("contact")}>
            <p className="text-xs text-neutral-500">Anything left empty is not shown.</p>
            <Text label="Heading" max={90} value={c.contact.title} onChange={set("contact.title")} />
            <Text label="Address" max={240} lines={3} value={c.contact.address} placeholder="Shop or office, street, town, state, PIN" onChange={set("contact.address")} />
            <Text label="Map link" max={500} value={c.contact.map_url} placeholder="https://maps.app.goo.gl/…" hint="Opens when someone taps the address." onChange={set("contact.map_url")} />
            <Text label="Phone" type="tel" max={24} value={c.contact.phone} onChange={set("contact.phone")} />
            <Text label="WhatsApp" type="tel" max={24} value={c.contact.whatsapp} placeholder="+91 …" hint="Include +91." onChange={set("contact.whatsapp")} />
            <Text label="Email" type="email" max={120} value={c.contact.email} onChange={set("contact.email")} />
            <Text label="Opening hours" max={80} value={c.contact.hours} placeholder="Mon to Sat, 9 am to 8 pm" onChange={set("contact.hours")} />
          </Panel>
          <Panel title="App and social links" {...panel("links")}>
            <p className="text-xs text-neutral-500">Only the links you fill in are shown.</p>
            {[["play_store", "Google Play"], ["app_store", "App Store (iPhone)"], ["instagram", "Instagram"], ["facebook", "Facebook"], ["x", "X"], ["youtube", "YouTube"], ["linkedin", "LinkedIn"]].map(([key, label]) => (
              <Text key={key} label={label} type="url" max={500} placeholder="https://…" value={c.links[key]} onChange={set(["links", key])} />
            ))}
          </Panel>
          <Panel title="Top of the page" {...panel("hero")}>
            <Text label="Main heading" max={90} value={c.hero.title} onChange={set("hero.title")} />
            <Text label="Text under it" max={220} lines={3} value={c.hero.text} onChange={set("hero.text")} />
            <Text label="Main button" max={24} value={c.hero.button_label} onChange={set("hero.button_label")} />
            <Text label="Main button link" max={500} value={c.hero.button_href} hint="/order opens the shop." onChange={set("hero.button_href")} />
            <Picture label="Main picture" hint="Leave empty for the moving QuickDrops India logo." value={c.hero.image_url} onChange={set("hero.image_url")} />
          </Panel>

          <p className="pt-2 text-xs font-medium text-neutral-500">Sections, in the order they appear</p>
          {c.sections.map((s, i) => (
            <Panel
              key={s.id}
              title={SECTION_LABELS[s.id] || s.id}
              note={s.visible === false ? "Hidden" : ""}
              {...panel(s.id)}
              tools={<>
                <MoveButtons index={i} count={c.sections.length} name={SECTION_LABELS[s.id]} onMove={(to) => set("sections")(move(c.sections, i, to))} />
                <Switch checked={s.visible !== false} onCheckedChange={set(["sections", i, "visible"])} aria-label={`Show ${SECTION_LABELS[s.id]}`} />
              </>}
            >
              {bodies[s.id]}
            </Panel>
          ))}

          <Panel title="Name, logo and Google result" {...panel("brand")}>
            <Text label="Name beside the logo" max={30} value={c.brand.name} onChange={set("brand.name")} />
            <Picture label="Logo" hint="Leave empty for the QuickDrops India logo. Your own replaces the logo and the name." value={c.brand.logo_url} onChange={set("brand.logo_url")} />
            <Text label="Browser tab and Google title" max={70} value={c.seo.title} onChange={set("seo.title")} />
            <Text label="Google description" max={170} lines={3} value={c.seo.description} onChange={set("seo.description")} />
            <Text label="Line at the very bottom" max={140} value={c.footer.line} onChange={set("footer.line")} />
          </Panel>
          <button type="button" className="px-1 py-2 text-sm font-medium text-neutral-600 hover:text-neutral-900" onClick={() => window.confirm("Fill the form with the original text? Nothing changes on the website until you publish.") && setContent(DEFAULT_HOME)}>
            Fill in the original text
          </button>
        </div>
        <div className="order-1 xl:sticky xl:top-4 xl:order-2"><Preview content={content} /></div>
      </div>
    </div>
  )
}
