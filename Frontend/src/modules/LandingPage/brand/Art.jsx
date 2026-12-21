/*
 * One drawing per service, built the way the logo's parcel is: 30 degree
 * isometric solids, three flat tones each, white gaps between faces, standing
 * on the pin's ground ring.
 */
const C = Math.cos(Math.PI / 6)
const p = (x, y, z) => [(x - y) * C, (x + y) / 2 - z]
const pts = (list) => list.map((q) => q.map((n) => n.toFixed(1)).join(",")).join(" ")
const at = (m, [x, y]) => `matrix(${m.join(" ")} ${x.toFixed(1)} ${y.toFixed(1)})`

const ORANGE = ["#FFB057", "#FE7B02", "#F04A02"]
const GREEN = ["#4DB52A", "#269402", "#036414"]
const BLUE = ["#2C93FF", "#0259C7", "#02208E"]
const PAPER = ["#FFFFFF", "#FFF0DC", "#FFD9AE"]
const ICE = ["#FFFFFF", "#E4EEFF", "#B9D0FA"]
const INK = "#0B1440"

const Face = ({ d, fill }) => <polygon points={pts(d)} fill={fill} stroke="#fff" strokeWidth="2.6" strokeLinejoin="round" />

/** x runs right-down, y runs left-down, z up. Children draw on a named face. */
function Box({ x = 0, y = 0, z = 0, w, d, h, tone, left, right, top, open }) {
  const X = x + w, Y = y + d, Z = z + h
  return (
    <g>
      {!open && <Face d={[p(x, y, Z), p(X, y, Z), p(X, Y, Z), p(x, Y, Z)]} fill={tone[0]} />}
      <Face d={[p(x, Y, Z), p(X, Y, Z), p(X, Y, z), p(x, Y, z)]} fill={tone[1]} />
      <Face d={[p(X, Y, Z), p(X, y, Z), p(X, y, z), p(X, Y, z)]} fill={tone[2]} />
      {left && <g transform={at([C, 0.5, 0, 1], p(x, Y, Z))}>{left}</g>}
      {right && <g transform={at([C, -0.5, 0, 1], p(X, Y, Z))}>{right}</g>}
      {top && <g transform={at([C, 0.5, -C, 0.5], p(x, y, Z))}>{top}</g>}
    </g>
  )
}

function Cylinder({ x, y, z = 0, r, h, side, top, children }) {
  const [cx, cy] = p(x, y, z)
  const rx = r * 1.2247, ry = r * 0.7071
  return (
    <g>
      <path d={`M${cx - rx} ${cy - h}V${cy}A${rx} ${ry} 0 0 0 ${cx + rx} ${cy}V${cy - h}Z`} fill={side} stroke="#fff" strokeWidth="2.6" strokeLinejoin="round" />
      <ellipse cx={cx} cy={cy - h} rx={rx} ry={ry} fill={top} stroke="#fff" strokeWidth="2.6" />
      {children && <g transform={`translate(${cx} ${cy - h})`}>{children}</g>}
    </g>
  )
}

/** A side profile (x, z) pushed back to y = 0. Convex, listed clockwise from the back foot. */
function Extrude({ profile, depth, tone, children }) {
  const mid = profile.reduce((a, q) => [a[0] + q[0] / profile.length, a[1] + q[1] / profile.length], [0, 0])
  const edges = profile.map((a, i) => {
    const b = profile[(i + 1) % profile.length]
    let n = [b[1] - a[1], a[0] - b[0]]
    if (n[0] * (a[0] - mid[0]) + n[1] * (a[1] - mid[1]) < 0) n = [-n[0], -n[1]]
    const l = Math.hypot(...n) || 1
    return { a, b, nx: n[0] / l, nz: n[1] / l }
  })
  return (
    <g>
      {edges.filter((e) => e.nx + 0.816 * e.nz > 0.08).map((e, i) => (
        <Face key={i} d={[p(e.a[0], 0, e.a[1]), p(e.b[0], 0, e.b[1]), p(e.b[0], depth, e.b[1]), p(e.a[0], depth, e.a[1])]} fill={e.nz > 0.7 ? tone[0] : tone[2]} />
      ))}
      <Face d={profile.map(([a, z]) => p(a, depth, z))} fill={tone[1]} />
      <g transform={at([C, 0.5, 0, -1], p(0, depth, 0))}>{children}</g>
    </g>
  )
}

const Ground = ({ cx = 0, cy = 40, r = 120 }) => (
  <ellipse className="qd-art-ground" cx={cx} cy={cy} rx={r} ry={r * 0.42} fill="none" stroke="currentColor" strokeWidth="9" />
)
const Ball = ({ x, y, r, c, shine = "#fff" }) => (
  <g>
    <circle cx={x} cy={y} r={r} fill={c} stroke="#fff" strokeWidth="2.4" />
    <path d={`M${x - r * 0.55} ${y - r * 0.1}A${r * 0.56} ${r * 0.56} 0 0 1 ${x} ${y - r * 0.58}`} fill="none" stroke={shine} strokeOpacity=".65" strokeWidth="3" strokeLinecap="round" />
  </g>
)

function Food() {
  return (
    <>
      <Ground cy={44} />
      <g className="qd-art-move">
        <g transform="translate(-22 -6)">
          <path d="M-22 -118C-22 -150 22 -150 22 -118" transform="translate(6 12)" fill="none" stroke={INK} strokeWidth="6" strokeLinecap="round" />
          <Box w={66} d={52} h={104} tone={PAPER}
            left={<><path d="M0 18H66" stroke={ORANGE[1]} strokeWidth="6" /><circle cx="33" cy="60" r="19" fill={ORANGE[1]} /><path d="M27 48V72M23 48V56Q23 60 27 60Q31 60 31 56V48M41 72V48Q35 52 36 62H41" fill="none" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" /></>}
            right={<path d="M0 18H52" stroke={ORANGE[2]} strokeWidth="6" />} />
        </g>
        <g transform="translate(62 34)">
          <path d="M-48 -26C-44 22 44 22 48 -26Z" fill={BLUE[1]} stroke="#fff" strokeWidth="2.6" />
          <path d="M8 9C30 6 45 -8 48 -26L22 -26Z" fill={BLUE[2]} />
          <ellipse cy="-26" rx="48" ry="20" fill="#FFE2B8" stroke="#fff" strokeWidth="2.6" />
          <Ball x={-18} y={-30} r={12} c={ORANGE[2]} />
          <Ball x={10} y={-24} r={12} c={GREEN[1]} />
          <Ball x={26} y={-34} r={10} c={ORANGE[1]} />
          <Ball x={2} y={-39} r={9} c={ORANGE[0]} />
          <g className="qd-art-steam" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round">
            <path d="M-8 -58C-16 -68 0 -74 -8 -86" /><path d="M14 -58C6 -68 22 -74 14 -86" />
          </g>
        </g>
      </g>
    </>
  )
}

function DailyNeeds() {
  const slats = (w) => (
    <g stroke="#fff" strokeWidth="2.6"><path d={`M0 20H${w}M0 40H${w}`} /></g>
  )
  return (
    <>
      <Ground cy={44} />
      <g className="qd-art-move" transform="translate(0 -4)">
        <polygon points={pts([p(0, 0, 60), p(108, 0, 60), p(108, 84, 60), p(0, 84, 60)])} fill="#8A3500" stroke="#fff" strokeWidth="2.6" />
        <Cylinder x={26} y={22} z={42} r={15} h={62} side="#fff" top="#E4EEFF" />
        <path d="M-15 -45h37v18h-37z" transform="translate(0 -10)" fill={BLUE[1]} />
        <g transform="translate(44 -66)"><path d="M0 14L-6 -26M2 14L10 -30M4 14L22 -20" stroke={GREEN[0]} strokeWidth="8" strokeLinecap="round" /></g>
        <Ball x={42} y={-32} r={21} c={GREEN[0]} />
        <Ball x={-32} y={-22} r={18} c={ORANGE[2]} />
        <Ball x={4} y={-12} r={19} c="#FFC23D" />
        <Ball x={62} y={-10} r={15} c={ORANGE[2]} />
        <Ball x={34} y={6} r={16} c={ORANGE[1]} />
        <Box w={108} d={84} h={60} tone={["#FFC98A", "#FFB057", "#FE8A1E"]} open left={slats(108)} right={slats(84)} />
      </g>
    </>
  )
}

function Medical() {
  const cross = (s, c) => <path d={`M${-s} ${-s * 3}H${s}V${-s}H${s * 3}V${s}H${s}V${s * 3}H${-s}V${s}H${-s * 3}V${-s}H${-s}Z`} fill={c} />
  return (
    <>
      <Ground cy={44} />
      <g className="qd-art-move">
        <g transform="translate(-34 -12)">
          <Box w={84} d={40} h={104} tone={ICE}
            left={<><g transform="translate(42 42)">{cross(8.5, GREEN[1])}</g><path d="M12 84H72" stroke={BLUE[1]} strokeWidth="9" /></>}
            right={<path d="M0 84H40" stroke={BLUE[2]} strokeWidth="9" />} />
        </g>
        <g transform="translate(66 22)">
          <Cylinder x={0} y={0} r={24} h={56} side={ORANGE[1]} top={ORANGE[0]} />
          <path d="M-29 -42V-14A29.4 17 0 0 0 29 -14V-42A29.4 17 0 0 1 -29 -42Z" fill="#fff" />
          <Cylinder x={0} y={0} z={58} r={19} h={18} side="#fff" top="#E4EEFF" />
        </g>
        <g transform="translate(6 62) rotate(-16)">
          <rect x="-34" y="-13" width="68" height="26" rx="13" fill={ORANGE[2]} stroke="#fff" strokeWidth="2.6" />
          <path d="M0 -13H21A13 13 0 0 1 21 13H0Z" fill="#fff" />
          <path d="M-22 -5H-8" stroke="#fff" strokeOpacity=".7" strokeWidth="4" strokeLinecap="round" />
        </g>
      </g>
    </>
  )
}

const Wheel = ({ x, r = 15 }) => (
  <g transform={`translate(${x} ${r - 2})`}>
    <circle r={r} fill={INK} stroke="#fff" strokeWidth="2.4" />
    <g className="qd-art-wheel"><circle r={r * 0.5} fill="#fff" /><path d={`M0 ${-r * 0.5}V${r * 0.5}M${-r * 0.5} 0H${r * 0.5}`} stroke={INK} strokeWidth="2.4" /></g>
  </g>
)

function Rides() {
  return (
    <>
      <Ground cy={46} r={126} />
      <g className="qd-art-move" transform="translate(-22 6)">
        <Extrude depth={64} tone={GREEN} profile={[[0, 12], [0, 58], [104, 58], [124, 44], [130, 12]]}>
          <path d="M2 46H112" stroke="#fff" strokeWidth="4" /><Wheel x={26} /><Wheel x={104} />
        </Extrude>
        <Extrude depth={64} tone={ORANGE} profile={[[4, 58], [6, 106], [16, 116], [78, 116], [94, 104], [106, 58]]}>
          <path d="M22 58L24 98H48V58Z" fill="#FFE7CB" /><path d="M54 58V98H76L88 58Z" fill={INK} />
          <path d="M58 60V80Q58 84 62 84H70V60Z" fill={BLUE[0]} />
        </Extrude>
        <polygon points={pts([p(96, 6, 98), p(105, 6, 62), p(105, 58, 62), p(96, 58, 98)])} fill="#CFE4FF" stroke="#fff" strokeWidth="2" />
        <g transform={at([C, -0.5, 0.12, 1], p(126, 64, 40))}><circle cx="13" cy="8" r="7" fill="#FFE27A" stroke="#fff" strokeWidth="2" /><circle cx="51" cy="8" r="7" fill="#FFE27A" stroke="#fff" strokeWidth="2" /></g>
      </g>
    </>
  )
}

const TAPE = (w) => <path d={`M${w / 2 - 9} 0V34L${w / 2} 28L${w / 2 + 9} 34V0Z`} fill="#fff" />

function ParcelArt() {
  return (
    <>
      <Ground cy={44} />
      <g className="qd-art-move">
        <g transform="translate(-20 -8)">
          <Box w={92} d={84} h={70} tone={BLUE} right={TAPE(84)} top={<path d="M0 33H92V51H0Z" fill="#fff" fillOpacity=".9" />} />
          <Box x={12} y={10} z={70} w={56} d={52} h={40} tone={ORANGE} right={TAPE(52)} />
        </g>
        <g transform="translate(86 -8)" className="qd-art-pin">
          <ellipse cy="34" rx="20" ry="8" fill="none" stroke={GREEN[2]} strokeWidth="5" />
          <path fillRule="evenodd" d="M0 -70C19 -70 34 -55 34 -36C34 -24 29 -17 26 -10L4 34Q0 39 -4 34L-26 -10C-29 -17 -34 -24 -34 -36C-34 -55 -19 -70 0 -70ZM0 -51A16 16 0 1 0 0 -19A16 16 0 1 0 0 -51Z" fill={GREEN[1]} stroke="#fff" strokeWidth="2.6" />
        </g>
      </g>
    </>
  )
}

function HomeServices() {
  return (
    <>
      <Ground cy={44} />
      <g className="qd-art-move">
        <path d="M-20 -70V-92Q-20 -100 -12 -98L34 -74Q40 -70 40 -62V-42" fill="none" stroke={INK} strokeWidth="9" strokeLinejoin="round" />
        <Box x={0} y={0} w={116} d={60} h={56} tone={GREEN} left={<><path d="M0 18H116" stroke="#fff" strokeWidth="4" /><rect x="46" y="10" width="24" height="18" rx="3" fill={ORANGE[0]} stroke="#fff" strokeWidth="2.4" /></>} right={<path d="M0 18H60" stroke="#fff" strokeWidth="4" />} />
        <g transform="translate(-72 38) rotate(-28)"><path d="M-8 34V-22A20 20 0 1 1 8 -22V34A8 8 0 0 1 -8 34ZM-7 -54V-38H7V-54Z" fill={BLUE[1]} stroke="#fff" strokeWidth="2.6" /></g>
      </g>
    </>
  )
}

const ART = { food: Food, dailyneeds: DailyNeeds, medical: Medical, rides: Rides, parcel: ParcelArt, services: HomeServices }

export default function Art({ name, className = "" }) {
  const Draw = ART[name]
  if (!Draw) return null
  return (
    <svg viewBox="-150 -150 300 270" className={`qd-art ${className}`} aria-hidden="true">
      <Draw />
    </svg>
  )
}
