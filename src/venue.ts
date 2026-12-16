export type Door = { side: 'S' | 'N' | 'W' | 'E'; at: number; width: number }
export type Box = { x: number; y: number; w: number; h: number }
export type Fixture = Box & {
  kind: 'stage' | 'desk' | 'barrier'
  // Optional display name, e.g. "FOH console". Movability defaults by kind:
  // stages are fixed, desks and barriers are temporary unless marked fixed.
  label?: string
  movable?: boolean
}
export type Venue = {
  name: string
  // Free-text provenance shown in the drawing title block.
  site?: string
  w: number
  h: number
  n: number
  doors: Door[]
  objects: Fixture[]
  seats: { banks: number; rows: number; cols: number; y: number; gap: number }
}
// Optional multipliers for sensitivity studies. Omitted keys mean 1, so a
// scenario without params reproduces cp-1 numerics exactly.
export type Params = { speed?: number; delay?: number; familiarity?: number }
export type Scenario = { venue: Venue; seed: number; bias: boolean; params?: Params }
export type Command = { door: number; closed: boolean } | { bias: boolean }
export type SimEvent = Command & { tick: number }
export const version = 'cp-2.0.0',
  limit = 3600,
  threshold = 3,
  pitch = 0.56,
  depth = 0.84
export const campus: Venue = {
  name: 'Campus auditorium',
  w: 34,
  h: 23,
  n: 600,
  doors: [
    { side: 'S', at: 17, width: 2.6 },
    { side: 'W', at: 18, width: 1.8 },
    { side: 'E', at: 18, width: 1.8 },
  ],
  objects: [
    { kind: 'stage', x: 7, y: 0.5, w: 20, h: 3.4 },
    { kind: 'desk', x: 7.5, y: 18.1, w: 6.6, h: 0.82 },
    { kind: 'desk', x: 19.9, y: 18.1, w: 6.6, h: 0.82 },
  ],
  seats: { banks: 3, rows: 14, cols: 15, y: 5.4, gap: 2.45 },
}
export const festival: Venue = {
  name: 'Festival hall',
  w: 36,
  h: 26,
  n: 800,
  doors: [
    { side: 'S', at: 18, width: 3 },
    { side: 'W', at: 19, width: 2 },
    { side: 'E', at: 19, width: 2 },
  ],
  objects: [
    { kind: 'stage', x: 8, y: 0, w: 20, h: 4 },
    { kind: 'barrier', x: 6, y: 16, w: 9, h: 0.5 },
    { kind: 'barrier', x: 21, y: 16, w: 9, h: 0.5 },
  ],
  seats: { ...campus.seats, banks: 0 },
}
export const lecture: Venue = {
  name: 'Lecture hall',
  n: 300,
  w: 22,
  h: 19,
  seats: { banks: 2, rows: 12, cols: 13, y: 4, gap: 2 },
  doors: [
    { side: 'S', at: 11, width: 1.8 },
    { side: 'E', at: 15, width: 1.5 },
  ],
  objects: [
    { kind: 'stage', x: 5, y: 0.2, w: 12, h: 2.5 },
    { kind: 'desk', x: 7, y: 15.5, w: 4, h: 0.65 },
  ],
}
// Woxsen University, Kamkole, Sangareddy, Telangana (17.6447 N, 77.7983 E, OpenStreetMap).
// The only published dimension found is a carpet area of about 644 m² for the
// auditorium (CollegeBatch infrastructure listing). 28 × 23 m matches that area.
// Proportions, doors, stage, seating and event fixtures are assumptions.
const woxsenSite = 'Woxsen University · Kamkole · estimated from 644 m² reported area'
export const woxsen: Venue = {
  name: 'Woxsen auditorium',
  site: woxsenSite,
  w: 28,
  h: 23,
  n: 600,
  doors: [
    { side: 'S', at: 14, width: 2.4 },
    { side: 'W', at: 20.6, width: 1.6 },
    { side: 'E', at: 20.6, width: 1.6 },
    { side: 'E', at: 4.6, width: 1.2 },
  ],
  objects: [
    { kind: 'stage', x: 4, y: 0.4, w: 20, h: 3.6, label: 'Stage' },
    { kind: 'desk', x: 12.2, y: 19.3, w: 3.6, h: 1.2, label: 'FOH console' },
    { kind: 'desk', x: 3.4, y: 21.2, w: 4.2, h: 0.8, label: 'Registration' },
    { kind: 'desk', x: 20.4, y: 21.2, w: 4.2, h: 0.8, label: 'Registration' },
  ],
  seats: { banks: 3, rows: 16, cols: 13, y: 5, gap: 1.5 },
}
export const woxsenFloor: Venue = {
  name: 'Woxsen concert floor',
  site: woxsenSite,
  w: 28,
  h: 23,
  n: 800,
  doors: woxsen.doors,
  objects: [
    { kind: 'stage', x: 4, y: 0.4, w: 20, h: 3.6, label: 'Stage' },
    { kind: 'barrier', x: 6, y: 5.2, w: 16, h: 0.4, label: 'Crowd barrier' },
    { kind: 'desk', x: 12, y: 14.6, w: 4, h: 1.8, label: 'FOH console' },
    { kind: 'desk', x: 3.4, y: 21.2, w: 4.2, h: 0.8, label: 'Registration' },
    { kind: 'desk', x: 20.4, y: 21.2, w: 4.2, h: 0.8, label: 'Registration' },
  ],
  seats: { banks: 0, rows: 16, cols: 13, y: 5, gap: 1.5 },
}
// Woxsen reports four conference halls seating 100 or more. Dimensions assumed.
export const woxsenHall: Venue = {
  name: 'Woxsen conference hall',
  site: 'Woxsen University · Kamkole · dimensions assumed, 100+ seats reported',
  w: 16,
  h: 13,
  n: 120,
  doors: [
    { side: 'S', at: 8, width: 1.8 },
    { side: 'E', at: 10.4, width: 1.2 },
  ],
  objects: [
    { kind: 'stage', x: 5, y: 0.4, w: 6, h: 1.6, label: 'Podium' },
    { kind: 'desk', x: 1.2, y: 11.6, w: 3, h: 0.7, label: 'Refreshments' },
  ],
  seats: { banks: 2, rows: 9, cols: 8, y: 3, gap: 1.6 },
}
export const presets = [woxsen, woxsenFloor, woxsenHall, campus, festival, lecture]
export const movable = (f: Fixture) => f.movable ?? f.kind !== 'stage'
export const fixtureName = (f: Fixture) => f.label || f.kind[0].toUpperCase() + f.kind.slice(1)
export const base = (venue = woxsen): Scenario => ({ venue, seed: 41821, bias: true })
export function banks({ seats: s, w }: Venue): Box[] {
  const width = s.cols * pitch,
    step = width + s.gap
  return Array.from({ length: s.banks }, (_, i) => ({
    x: (w - step * s.banks + s.gap) / 2 + i * step,
    y: s.y,
    w: width,
    h: s.rows * depth,
  }))
}
export function doorPoint(v: Venue, d: Door) {
  return {
    x: d.side === 'W' ? 0 : d.side === 'E' ? v.w : d.at,
    y: d.side === 'N' ? 0 : d.side === 'S' ? v.h : d.at,
  }
}
export function intersects(a: Box, b: Box, r = 0) {
  return a.x + a.w + r > b.x && a.x - r < b.x + b.w && a.y + a.h + r > b.y && a.y - r < b.y + b.h
}
export function contains(b: Box, x: number, y: number, r: number) {
  return x > b.x - r && x < b.x + b.w + r && y > b.y - r && y < b.y + b.h + r
}
function range(x: number, min: number, max: number, int = false) {
  return Number.isFinite(x) && x >= min && x <= max && (!int || Number.isInteger(x))
}
export function invalid(v: Venue): string {
  try {
    if (typeof v.name !== 'string' || !v.name.trim() || v.name.length > 48)
      return 'Give the venue a name of 1–48 characters.'
    if (v.site !== undefined && (typeof v.site !== 'string' || v.site.length > 96))
      return 'Keep the venue source note under 96 characters.'
    if (!range(v.w, 6, 60) || !range(v.h, 6, 60)) return 'Each wall must measure 6–60 m.'
    if (!range(v.n, 1, 2000, true)) return 'Attendance must be 1–2,000 people.'
    const s = v.seats
    if (
      !range(s.banks, 0, 6, true) ||
      !range(s.cols, 1, 35, true) ||
      !range(s.rows, 1, 55, true) ||
      !range(s.gap, 1, 12) ||
      !range(s.y, 0, 60)
    )
      return 'Check the seating dimensions and allow at least 1 m between banks.'
    if (s.banks && s.banks * s.cols * s.rows < v.n) return 'Add seats or lower attendance to fit everyone.'
    if (
      !Array.isArray(v.objects) ||
      v.objects.length > 24 ||
      v.objects.some((b) => !['stage', 'desk', 'barrier'].includes(b.kind))
    )
      return 'Use up to 24 stages, desks or barriers.'
    if (
      v.objects.some(
        (b) =>
          (b.label !== undefined && (typeof b.label !== 'string' || b.label.length > 24)) ||
          (b.movable !== undefined && typeof b.movable !== 'boolean'),
      )
    )
      return 'Keep object names under 24 characters.'
    const rows = banks(v),
      boxes = [...rows, ...v.objects]
    for (const [i, b] of boxes.entries()) {
      const edge = i < rows.length ? 0.85 : 0
      if (
        !range(b.w, 0.25, v.w) ||
        !range(b.h, 0.25, v.h) ||
        !range(b.x, edge, v.w - b.w - edge + 1e-8) ||
        !range(b.y, edge, v.h - b.h - edge + 1e-8)
      )
        return 'Keep objects inside the walls and leave space around seating.'
      if (boxes.slice(i + 1).some((c) => intersects(b, c, i < rows.length ? 0.85 : 0.01)))
        return 'Objects overlap or leave too little room beside seats.'
    }
    if (!Array.isArray(v.doors) || !range(v.doors.length, 1, 8)) return 'Use 1–8 exits.'
    for (const [i, d] of v.doors.entries()) {
      if (
        !['S', 'W', 'E', 'N'].includes(d.side) ||
        !range(d.width, 0.9, 8) ||
        !range(d.at, d.width / 2 + 0.3, ('NS'.includes(d.side) ? v.w : v.h) - d.width / 2 - 0.3)
      )
        return 'Keep each exit on its wall, 0.9–8 m wide and clear of corners.'
      if (
        v.doors
          .slice(i + 1)
          .some((e) => d.side === e.side && Math.abs(d.at - e.at) < (d.width + e.width) / 2 + 0.5)
      )
        return 'Leave 0.5 m between exits.'
      const { x, y } = doorPoint(v, d),
        dx = x === d.at && 'NS'.includes(d.side) ? d.width / 2 : 0.75,
        dy = 'NS'.includes(d.side) ? 0.75 : d.width / 2
      if (boxes.some((b) => intersects(b, { x: x - dx, y: y - dy, w: dx * 2, h: dy * 2 })))
        return 'Move objects clear of doorways.'
    }
    return ''
  } catch {
    return 'This file does not contain a complete venue.'
  }
}
export function canonical(x: unknown): string {
  if (Array.isArray(x)) return '[' + x.map(canonical).join(',') + ']'
  if (x && typeof x === 'object')
    return (
      '{' +
      Object.keys(x)
        .sort()
        .map((k) => JSON.stringify(k) + ':' + canonical((x as Record<string, unknown>)[k]))
        .join(',') +
      '}'
    )
  return JSON.stringify(x)
}
export function hash(input: unknown) {
  let a = 2166136261,
    b = 0x9e3779b9
  const s = canonical(input)
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619)
    b = Math.imul(b ^ s.charCodeAt(i), 0x5bd1e995)
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, '0')).join('')
}
export function random(seed: number) {
  let n = seed >>> 0
  return () => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0
    return n / 4294967296
  }
}
