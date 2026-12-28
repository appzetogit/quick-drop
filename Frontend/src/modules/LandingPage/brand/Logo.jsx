import { useId } from "react"

/*
 * The QuickDrops India logo, redrawn as separate parts from the real artwork so the
 * parcel and the pin can move. Coordinates are the original image's; at rest
 * every part sits exactly where the logo has it.
 */
export const VIEW = "44 206 1082 624"

const Q_TOP =
  "M213 414C240 300 342 215 458 215C602 215 714 345 714 488C714 560 690 626 647 679L590 617C618 580 633 536 633 488C633 384 555 299 458 299C386 299 328 342 304 403L221 419Q211 421 213 414Z"
const Q_TAIL =
  "M246 660L336 661C362 702 407 727 458 727C482 727 504 719 522 705L472 641L542 604C610 678 672 784 818 813C745 832 655 812 589 768C547 800 502 815 455 815C357 815 277 752 238 668Q235 660 246 660Z"
const D =
  "M672 258L890 258C1030 258 1115 390 1115 529C1115 680 1015 802 888 802C800 802 722 760 664 698C712 640 740 566 740 488C740 404 712 328 665 270Q660 258 672 258ZM777 338L777 720L888 720C970 720 1033 640 1033 529C1033 425 975 338 890 338Z"
const PIN =
  "M891 413C929 413 959 443 959 481C959 505 950 519 944 533L898 633Q891 643 884 633L838 533C832 519 823 505 823 481C823 443 853 413 891 413ZM891 451A32 32 0 1 0 891 515A32 32 0 1 0 891 451Z"
const RING = "M853 609.4A89 36 0 1 0 929 609.4L925 623A67 22 0 1 1 857 623Z"
const BOX_TOP = "M463 368L560 410L500 437L491 434L471 444L380 402Z"
const BOX_LEFT =
  "M349 407L451 454L406 478L406 672L343 640L106 635L328 588Q337 583 337 574Q337 563 328 560L52 554L328 506Q337 502 337 492Q337 481 326 479L52 471L322 426Z"
const BOX_RIGHT = "M568 421L568 590L420 672L420 488L470 464L471 540L509 521L509 448Z"

function Defs({ id }) {
  return (
    <defs>
      <radialGradient id={`${id}q`} gradientUnits="userSpaceOnUse" cx="560" cy="320" r="400">
        <stop offset=".25" stopColor="#FE8402" />
        <stop offset="1" stopColor="#FE3903" />
      </radialGradient>
      <linearGradient id={`${id}t`} gradientUnits="userSpaceOnUse" x1="0" y1="610" x2="0" y2="815">
        <stop stopColor="#FE7B02" />
        <stop offset="1" stopColor="#FE3903" />
      </linearGradient>
      <linearGradient id={`${id}g`} gradientUnits="userSpaceOnUse" x1="0" y1="300" x2="0" y2="800">
        <stop stopColor="#269402" />
        <stop offset="1" stopColor="#005A16" />
      </linearGradient>
      <linearGradient id={`${id}p`} gradientUnits="userSpaceOnUse" x1="0" y1="430" x2="0" y2="675">
        <stop stopColor="#269402" />
        <stop offset="1" stopColor="#036414" />
      </linearGradient>
      <linearGradient id={`${id}b`} gradientUnits="userSpaceOnUse" x1="0" y1="368" x2="0" y2="665">
        <stop stopColor="#027BF2" />
        <stop offset=".45" stopColor="#0248BD" />
        <stop offset="1" stopColor="#021A86" />
      </linearGradient>
    </defs>
  )
}

/** The QD mark. `fly` plays the parcel arriving once; the resting pose is the logo. */
export function LogoMark({ fly = false, className = "", title = "" }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "")
  return (
    <svg
      viewBox={VIEW}
      className={`qd-mark ${fly ? "is-flying" : ""} ${className}`}
      role={title ? "img" : undefined}
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      <Defs id={id} />
      <path fill={`url(#${id}g)`} fillRule="evenodd" d={D} />
      <g fill={`url(#${id}q)`}>
        <path d={Q_TOP} />
        <path fill={`url(#${id}t)`} d={Q_TAIL} />
      </g>
      <g className="qd-mark-pin" fill={`url(#${id}p)`}>
        <path className="qd-mark-ring" d={RING} />
        <path className="qd-mark-drop" fillRule="evenodd" d={PIN} />
      </g>
      <g className="qd-mark-box" fill={`url(#${id}b)`}>
        <path d={BOX_LEFT} />
        <path d={BOX_TOP} />
        <path d={BOX_RIGHT} />
      </g>
    </svg>
  )
}

/** The flying parcel on its own, for the road, the side rail and the footer. */
export function Parcel({ className = "" }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "")
  return (
    <svg viewBox="44 360 532 320" className={className} aria-hidden="true">
      <Defs id={id} />
      <g fill={`url(#${id}b)`} stroke="#fff" strokeWidth="0">
        <path d={BOX_LEFT} />
        <path d={BOX_TOP} />
        <path d={BOX_RIGHT} />
      </g>
    </svg>
  )
}

export function Pin({ className = "", tone = "green" }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "")
  return (
    <svg viewBox="796 406 190 280" className={className} aria-hidden="true">
      <Defs id={id} />
      <g fill={tone === "white" ? "#fff" : `url(#${id}p)`}>
        <path d={RING} />
        <path fillRule="evenodd" d={PIN} />
      </g>
    </svg>
  )
}

/** Header lockup: the mark with the name beside it, or an uploaded logo. */
export function Lockup({ name, logoUrl }) {
  if (logoUrl) return <img src={logoUrl} alt={name} className="qd-lockup-img" />
  return (
    <span className="qd-lockup">
      <LogoMark />
      <span>{name}</span>
    </span>
  )
}

/** Shown while the page loads. index.html paints the same thing before React starts. */
export function BrandLoader() {
  return (
    <div className="qd-splash" role="status" aria-label="Loading QuickDrops India">
      <LogoMark />
    </div>
  )
}
