// Crushpoint adaptive layout search (cp-2).
//
// Method: a deterministic, measurement-guided evolutionary search.
// 1. Simulate the reference layout and record spatial exposure fields.
// 2. Locate exposure hotspots and propose single edits derived from the
//    actual editable geometry (fixture moves, seating repartitions, openings).
// 3. Reject edits that break geometry, constraint or accessibility rules
//    before any simulation, and skip near-identical layouts by fingerprint.
// 4. Rank the remaining proposals with a cheap spatial prior (exposure freed
//    minus exposure obstructed), keep diversity, and simulate a batch.
// 5. Later generations combine compatible elites, refine their parameters and
//    re-target the hotspots measured in each elite's own simulation.
// 6. Stop at convergence or when the evaluation budget is spent. Finalists are
//    then re-run against the reference on additional paired seeds.
// Every random choice uses a seed derived from the inputs, so a search with the
// same scenario, events, mode, objective and budget repeats exactly.
import {
  banks,
  contains,
  depth,
  doorPoint,
  fixtureName,
  hash,
  intersects,
  invalid,
  movable,
  pitch,
  random,
  type Box,
  type Door,
  type Venue,
} from './venue'
import { cellSize, fieldShape, type Fields, type Metrics } from './engine'
import type { Bound, Entry, Trial } from './analysis'

export type Mode = 'fixtures' | 'seating' | 'structural'
export const modeList: Mode[] = ['fixtures', 'seating', 'structural']
export const modeInfo: Record<Mode, { letter: string; title: string; summary: string }> = {
  fixtures: {
    letter: 'A',
    title: 'Zero construction',
    summary: 'Only movable fixtures change. Building, openings, attendance and seating stay as they are.',
  },
  seating: {
    letter: 'B',
    title: 'Movable seating',
    summary: 'Seats may be re-laid with the same seat count. Assumes loose chairs. Building and openings stay.',
  },
  structural: {
    letter: 'C',
    title: 'Hypothetical redesign',
    summary: 'Also tests wider or new openings. Concepts only, requiring professional assessment.',
  },
}
export type Objective = 'congestion' | 'clearance' | 'disruption' | 'balanced'
export const objectiveList: Objective[] = ['congestion', 'clearance', 'disruption', 'balanced']
export const objectiveInfo: Record<Objective, { title: string; measure: string; rule: string }> = {
  congestion: {
    title: 'Reduce congestion',
    measure: 'Accumulated exposure at or above 3 people/m²',
    rule: 'Completes, at least 10% less exposure, at most 5% longer to get 95% out.',
  },
  clearance: {
    title: 'Faster clearance',
    measure: 'Time until the last person leaves',
    rule: 'Completes, at least 5% faster final clearance, 95% out no later, exposure at most 5% higher.',
  },
  disruption: {
    title: 'Least disruption',
    measure: 'Physical change score',
    rule: 'Meets the congestion rule with the fewest and smallest physical changes.',
  },
  balanced: {
    title: 'Balanced',
    measure: '0.5 exposure + 0.3 time to 95% + 0.2 clearance, relative to the original',
    rule: 'Completes, composite at least 7% better, no single measure more than 5% worse.',
  },
}

export type Change =
  | { kind: 'move'; target: number; box: Box; label: string }
  | { kind: 'seats'; seats: Venue['seats']; label: string }
  | { kind: 'widen'; door: number; width: number; label: string }
  | { kind: 'open'; door: Door; label: string }
export const changeKey = (c: Change) =>
  c.kind === 'move' ? 'o' + c.target : c.kind === 'seats' ? 's' : c.kind === 'widen' ? 'd' + c.door : 'n' + c.door.side
export const structural = (c: Change) => c.kind === 'widen' || c.kind === 'open'

export function applyChanges(original: Venue, changes: Change[]): Venue {
  const v = structuredClone(original)
  for (const c of changes) {
    if (c.kind === 'move') Object.assign(v.objects[c.target], c.box)
    else if (c.kind === 'seats') v.seats = { ...c.seats }
    else if (c.kind === 'widen') v.doors[c.door].width = c.width
    else v.doors.push({ ...c.door })
  }
  return v
}
// Render keys: o<i> fixture, s seating, d<i> widened door, n<i> new door index.
export function renderKeys(original: Venue, changes: Change[]) {
  let added = original.doors.length
  return changes.map((c) =>
    c.kind === 'move' ? 'o' + c.target : c.kind === 'seats' ? 's' : c.kind === 'widen' ? 'd' + c.door : 'n' + added++,
  )
}

const centre = (b: Box) => [b.x + b.w / 2, b.y + b.h / 2]
export function disruption(original: Venue, changes: Change[]) {
  let score = 0
  for (const c of changes) {
    if (c.kind === 'move') {
      const o = original.objects[c.target],
        [a, b] = centre(o),
        [x, y] = centre(c.box)
      score += 1 + Math.hypot(x - a, y - b) / 5 + (Math.abs(c.box.w - o.w) > 1e-6 ? 0.5 : 0)
    } else if (c.kind === 'seats') {
      const s = original.seats,
        t = c.seats
      score += s.banks !== t.banks || s.cols !== t.cols || s.rows !== t.rows ? 4 : 0
      score += Math.abs(s.gap - t.gap) > 1e-6 ? 1.5 : 0
      score += Math.abs(s.y - t.y) > 1e-6 ? 1 : 0
    } else if (c.kind === 'widen') score += 6 + (c.width - original.doors[c.door].width)
    else score += 10
  }
  return Math.round(score * 10) / 10
}

// Near-identical layouts share a fingerprint: positions snap to 0.25 m,
// aisle widths to 0.05 m and seating offsets to 0.1 m.
export function fingerprint(v: Venue) {
  const q = (x: number, s: number) => Math.round(x / s)
  return hash({
    w: v.w,
    h: v.h,
    n: v.n,
    doors: v.doors.map((d) => [d.side, q(d.at, 0.1), q(d.width, 0.1)]),
    objects: v.objects.map((o) => [o.kind, q(o.x, 0.25), q(o.y, 0.25), q(o.w, 0.25), q(o.h, 0.25)]),
    seats: [v.seats.banks, v.seats.rows, v.seats.cols, q(v.seats.gap, 0.05), q(v.seats.y, 0.1)],
  })
}

// Wheelchair route check on a 0.25 m grid. A cell is passable when a 0.9 m
// wide body centred there clears every wall, seating bank and fixture.
// Score = exits reachable from the main entrance + banks with a reachable end.
// Obstacles are rasterised over their own footprint only, and door approaches
// scan a small window, so a check costs well under a millisecond.
export function accessibility(v: Venue) {
  const g = 0.25,
    cols = Math.ceil(v.w / g),
    rows = Math.ceil(v.h / g),
    r = 0.45,
    free = new Uint8Array(cols * rows)
  const lo = Math.ceil(r / g - 0.5),
    hiX = Math.floor((v.w - r) / g - 0.5),
    hiY = Math.floor((v.h - r) / g - 0.5)
  for (let j = lo; j <= hiY; j++) free.fill(1, j * cols + lo, j * cols + hiX + 1)
  for (const b of [...v.objects, ...banks(v)]) {
    // Cells whose centre lies strictly within r of the box are blocked.
    const i0 = Math.max(0, Math.floor((b.x - r) / g - 0.5)),
      i1 = Math.min(cols - 1, Math.ceil((b.x + b.w + r) / g - 0.5)),
      j0 = Math.max(0, Math.floor((b.y - r) / g - 0.5)),
      j1 = Math.min(rows - 1, Math.ceil((b.y + b.h + r) / g - 0.5))
    for (let j = j0; j <= j1; j++) {
      const y = (j + 0.5) * g
      if (!(y > b.y - r && y < b.y + b.h + r)) continue
      for (let i = i0; i <= i1; i++) {
        const x = (i + 0.5) * g
        if (x > b.x - r && x < b.x + b.w + r) free[j * cols + i] = 0
      }
    }
  }
  const approach = (d: Door) => {
    const p = doorPoint(v, d),
      cells: number[] = [],
      flat = 'NS'.includes(d.side),
      half = Math.max(0.05, d.width / 2 - r + 0.13)
    const xs = flat ? [p.x - half, p.x + half] : [p.x - 1.1, p.x + 1.1],
      ys = flat ? [p.y - 1.1, p.y + 1.1] : [p.y - half, p.y + half]
    for (let j = Math.max(0, Math.floor(ys[0] / g)); j <= Math.min(rows - 1, Math.ceil(ys[1] / g)); j++)
      for (let i = Math.max(0, Math.floor(xs[0] / g)); i <= Math.min(cols - 1, Math.ceil(xs[1] / g)); i++) {
        if (!free[j * cols + i]) continue
        const x = (i + 0.5) * g,
          y = (j + 0.5) * g,
          along = flat ? Math.abs(x - p.x) : Math.abs(y - p.y),
          inward = flat ? Math.abs(y - p.y) : Math.abs(x - p.x)
        if (along <= half && inward <= 1.1) cells.push(j * cols + i)
      }
    return cells
  }
  const seen = new Uint8Array(cols * rows),
    stack = approach(v.doors[0])
  for (const c of stack) seen[c] = 1
  while (stack.length) {
    const c = stack.pop()!,
      i = c % cols
    if (i > 0 && free[c - 1] && !seen[c - 1]) (seen[c - 1] = 1), stack.push(c - 1)
    if (i < cols - 1 && free[c + 1] && !seen[c + 1]) (seen[c + 1] = 1), stack.push(c + 1)
    if (c >= cols && free[c - cols] && !seen[c - cols]) (seen[c - cols] = 1), stack.push(c - cols)
    if (c + cols < free.length && free[c + cols] && !seen[c + cols]) (seen[c + cols] = 1), stack.push(c + cols)
  }
  let exits = 0
  for (const d of v.doors) if (approach(d).some((c) => seen[c])) exits++
  let seating = 0
  for (const b of banks(v)) {
    const y = Math.floor((b.y + b.h / 2) / g)
    const ends = [Math.floor((b.x - 0.6) / g), Math.floor((b.x + b.w + 0.6) / g)]
    if (ends.some((i) => i >= 0 && i < cols && seen[y * cols + i])) seating++
  }
  return { exits, seating, score: exits + seating, doors: v.doors.length, banks: v.seats.banks }
}

export type Constraint = { label: string; kept: boolean }
export function constraints(original: Venue, v: Venue): Constraint[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const seats = (x: Venue) => x.seats.banks * x.seats.rows * x.seats.cols
  const fixed = (x: Venue) => x.objects.filter((o) => !movable(o))
  return [
    { label: 'Building footprint', kept: v.w === original.w && v.h === original.h },
    { label: 'Existing openings', kept: same(v.doors, original.doors) },
    { label: 'Attendance', kept: v.n === original.n },
    { label: 'Seat count', kept: !original.seats.banks || seats(v) === seats(original) },
    { label: 'Seating layout', kept: same(v.seats, original.seats) },
    { label: 'Fixed elements', kept: same(fixed(v), fixed(original)) },
    {
      label: 'Fixture inventory',
      kept: same(
        v.objects.map((o) => [o.kind, o.label, Math.round(o.w * o.h * 100)]),
        original.objects.map((o) => [o.kind, o.label, Math.round(o.w * o.h * 100)]),
      ),
    },
  ]
}
const required: Record<Mode, string[]> = {
  fixtures: ['Building footprint', 'Existing openings', 'Attendance', 'Seat count', 'Seating layout', 'Fixed elements', 'Fixture inventory'],
  seating: ['Building footprint', 'Existing openings', 'Attendance', 'Seat count', 'Fixed elements', 'Fixture inventory'],
  structural: ['Building footprint', 'Attendance', 'Seat count', 'Fixed elements', 'Fixture inventory'],
}
export const requiredConstraints = (mode: Mode) => required[mode]
// Returns '' when the layout may be simulated, otherwise the first reason it may not.
export function admissible(original: Venue, v: Venue, mode: Mode, baseline = accessibility(original)) {
  const geometry = invalid(v)
  if (geometry) return 'geometry'
  if (v.doors.length > original.doors.length + 2) return 'constraint'
  const kept = constraints(original, v)
  if (required[mode].some((label) => !kept.find((c) => c.label === label)!.kept)) return 'constraint'
  const a = accessibility(v)
  if (a.exits < Math.min(baseline.exits, v.doors.length) || a.seating < baseline.seating) return 'accessibility'
  return ''
}

// ---------------------------------------------------------------- measurement
export type Hotspot = { id: string; x: number; y: number; value: number; share: number }
function blur(f: Fields, src: Float32Array, radius: number) {
  const { cols, rows } = f,
    out = new Float32Array(src.length)
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      let sum = 0
      for (let b = Math.max(0, j - radius); b <= Math.min(rows - 1, j + radius); b++)
        for (let a = Math.max(0, i - radius); a <= Math.min(cols - 1, i + radius); a++) sum += src[b * cols + a]
      out[j * cols + i] = sum
    }
  return out
}
export function hotspots(f: Fields, count = 3): Hotspot[] {
  const total = f.exposure.reduce((a, b) => a + b, 0)
  if (total <= 0) return []
  const smooth = blur(f, f.exposure, 3),
    order = [...smooth.keys()].sort((a, b) => smooth[b] - smooth[a]),
    picked: Hotspot[] = []
  for (const c of order) {
    if (picked.length === count || smooth[c] <= 0) break
    const x = ((c % f.cols) + 0.5) * cellSize,
      y = (Math.floor(c / f.cols) + 0.5) * cellSize
    if (picked.some((p) => Math.hypot(p.x - x, p.y - y) < 4)) continue
    picked.push({ id: String.fromCharCode(65 + picked.length), x, y, value: smooth[c], share: smooth[c] / total })
  }
  return picked
}
function solidMask(v: Venue, cols: number, rows: number) {
  const mask = new Uint8Array(cols * rows),
    solids = [...v.objects, ...banks(v)]
  for (const b of solids)
    for (let j = Math.max(0, Math.floor(b.y / cellSize)); j < Math.min(rows, Math.ceil((b.y + b.h) / cellSize)); j++)
      for (let i = Math.max(0, Math.floor(b.x / cellSize)); i < Math.min(cols, Math.ceil((b.x + b.w) / cellSize)); i++)
        mask[j * cols + i] = 1
  return mask
}
// Cheap spatial prior. Exposure measured near cells a change frees, minus
// exposure and traffic near cells it newly obstructs. Used only to order the
// queue; every reported number comes from a full simulation.
const priorCache = new WeakMap<Fields, { venue: Venue; hot: Float32Array; busy: Float32Array; mask: Uint8Array; total: number; traffic: number }>()
export function prior(parent: Venue, f: Fields, child: Venue) {
  const { cols, rows } = fieldShape(parent.w, parent.h)
  if (cols !== f.cols || rows !== f.rows) return 0
  // The parent's blurred fields and solid mask are computed once per parent.
  let k = priorCache.get(f)
  if (!k || k.venue !== parent) {
    k = {
      venue: parent,
      hot: blur(f, f.exposure, 2),
      busy: blur(f, f.occupancy, 1),
      mask: solidMask(parent, cols, rows),
      total: Math.max(1, f.exposure.reduce((a, b) => a + b, 0)),
      traffic: Math.max(1, f.occupancy.reduce((a, b) => a + b, 0)),
    }
    priorCache.set(f, k)
  }
  const { hot, busy, mask: a, total, traffic } = k
  const b = solidMask(child, cols, rows)
  let score = 0
  for (let i = 0; i < a.length; i++) {
    if (a[i] && !b[i]) score += hot[i] / total
    else if (!a[i] && b[i]) score -= 1.3 * (hot[i] / total) + 0.6 * (busy[i] / traffic) * 25
  }
  // Openings change no solid cells, so score them by the exposure measured
  // within 4 m of the capacity they add, scaled by the added width.
  child.doors.forEach((d, i) => {
    const old = parent.doors[i],
      extra = old && old.side === d.side && Math.abs(old.at - d.at) < 1e-6 ? d.width - old.width : d.width
    if (extra <= 0) return
    const p = doorPoint(child, d)
    let near = 0
    for (let j = Math.max(0, Math.floor((p.y - 4) / cellSize)); j < Math.min(rows, Math.ceil((p.y + 4) / cellSize)); j++)
      for (let q = Math.max(0, Math.floor((p.x - 4) / cellSize)); q < Math.min(cols, Math.ceil((p.x + 4) / cellSize)); q++) {
        const x = (q + 0.5) * cellSize,
          y = (j + 0.5) * cellSize
        if ((x - p.x) ** 2 + (y - p.y) ** 2 <= 16) near += f.exposure[j * cols + q]
      }
    score += (near / total) * Math.min(1.5, extra / 1.8) * 2
  })
  return score
}

// ---------------------------------------------------------------- proposals
const round = (x: number, s = 0.05) => Math.round(x / s) * s
function where(v: Venue, b: Box) {
  const [x, y] = centre(b)
  const across = x < v.w / 3 ? 'left' : x > (2 * v.w) / 3 ? 'right' : 'centre'
  const along = y < v.h / 3 ? 'front' : y > (2 * v.h) / 3 ? 'rear' : 'middle'
  const wall =
    b.x < 0.6 ? ' on west wall' : b.x + b.w > v.w - 0.6 ? ' on east wall' : b.y + b.h > v.h - 0.6 ? ' on rear wall' : ''
  return along + (across === 'centre' ? ' centre' : '-' + across) + wall
}
function twin(v: Venue, i: number) {
  const b = v.objects[i]
  return v.objects.findIndex(
    (c, j) =>
      j !== i &&
      movable(c) &&
      c.kind === b.kind &&
      (c.label ?? '') === (b.label ?? '') &&
      Math.abs(c.w - b.w) < 0.05 &&
      Math.abs(c.h - b.h) < 0.05 &&
      Math.abs(c.y - b.y) < 0.05 &&
      Math.abs(c.x + b.x + b.w - v.w) < 0.05,
  )
}
function boxFits(v: Venue, b: Box) {
  return b.x >= 0 && b.y >= 0 && b.x + b.w <= v.w && b.y + b.h <= v.h
}
// Candidate placements for one fixture, all derived from the venue model and
// the measured fields. Each carries a class so the first generation can cover
// every kind of move before exploiting the most promising ones:
// nudge (axis offsets), rotate, wall (wall-aligned), corner (room corners),
// stage (alongside fixed elements), away (from the nearest hotspot) and site
// (least-used free space by measured traffic and exposure).
type Place = { box: Box; kind: string }
function placements(v: Venue, i: number, f: Fields | undefined, spots: Hotspot[]) {
  const b = v.objects[i],
    out: Place[] = [],
    turn = Math.abs(b.w - b.h) > 0.2,
    shapes = turn ? [[b.w, b.h], [b.h, b.w]] : [[b.w, b.h]],
    add = (kind: string, x: number, y: number, w = b.w, h = b.h) => {
      const box = { x: round(x), y: round(y), w, h }
      if (boxFits(v, box)) out.push({ box, kind })
    }
  for (const d of [0.6, 1.2, 2.4, 4])
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ])
      add('nudge', b.x + dx * d, b.y + dy * d)
  const [cx, cy] = centre(b)
  if (turn) add('rotate', cx - b.h / 2, cy - b.w / 2, b.h, b.w)
  add('wall', 0.15, b.y)
  add('wall', v.w - b.w - 0.15, b.y)
  add('wall', b.x, v.h - b.h - 0.15)
  if (turn) {
    add('wall', 0.15, cy - b.w / 2, b.h, b.w)
    add('wall', v.w - b.h - 0.15, cy - b.w / 2, b.h, b.w)
  }
  for (const [w, h] of shapes)
    for (const [x, y] of [
      [0.15, 0.15],
      [v.w - w - 0.15, 0.15],
      [0.15, v.h - h - 0.15],
      [v.w - w - 0.15, v.h - h - 0.15],
    ])
      add('corner', x, y, w, h)
  // Wall-relative rules from cp-1, generic to any venue: rear corner with
  // clearance, rotated against the rear wall, beside the centreline, and
  // toward the nearer side wall.
  const left = cx < v.w / 2
  add('rule', left ? 1 : v.w - 1 - b.w, v.h - b.h - 0.45)
  if (turn) add('rule', b.x + (b.w - b.h) / 2, v.h - b.w - 0.5, b.h, b.w)
  add('rule', (v.w - b.w) * 0.5 + (left ? -1 : 1) * (0.5 + b.w * 0.5), v.h - b.h - 2)
  add('rule', left ? 1 : v.w - b.w - 1, b.y + 1.1)
  if (turn) add('rule', left ? 0.1 : v.w - 0.1 - Math.min(b.w, b.h), 0.6, Math.min(b.w, b.h), Math.max(b.w, b.h))
  for (const s of v.objects)
    if (!movable(s))
      for (const [w, h] of shapes) {
        add('stage', s.x - w - 0.4, s.y, w, h)
        add('stage', s.x + s.w + 0.4, s.y, w, h)
      }
  const near = spots.slice().sort((p, q) => Math.hypot(p.x - cx, p.y - cy) - Math.hypot(q.x - cx, q.y - cy))[0]
  if (near) {
    const dx = cx - near.x,
      dy = cy - near.y,
      len = Math.hypot(dx, dy) || 1
    for (const d of [1.5, 3]) add('away', b.x + (dx / len) * d, b.y + (dy / len) * d)
  }
  if (f) {
    const scored: [number, Box][] = []
    const solids = [...banks(v), ...v.objects.filter((_, j) => j !== i)]
    for (const [w, h] of shapes)
      for (let y = 0.15; y + h <= v.h; y += 0.5)
        for (let x = 0.15; x + w <= v.w; x += 0.5) {
          const box = { x, y, w, h }
          if (solids.some((s) => intersects(s, box, 0.9))) continue
          let cost = 0
          for (let jy = Math.max(0, Math.floor((y - 1) / cellSize)); jy < Math.min(f.rows, Math.ceil((y + h + 1) / cellSize)); jy++)
            for (let jx = Math.max(0, Math.floor((x - 1) / cellSize)); jx < Math.min(f.cols, Math.ceil((x + w + 1) / cellSize)); jx++)
              cost += f.occupancy[jy * f.cols + jx] + 4 * f.exposure[jy * f.cols + jx]
          const wallGap = Math.min(x, y, v.w - x - w, v.h - y - h)
          scored.push([cost * (1 + wallGap / 3), box])
        }
    scored.sort((p, q) => p[0] - q[0])
    const sites: Box[] = []
    for (const [, box] of scored) {
      if (sites.length === 4) break
      if (sites.some((s) => Math.hypot(s.x - box.x, s.y - box.y) < 2.5)) continue
      sites.push(box)
      add('site', box.x, box.y, box.w, box.h)
    }
  }
  return out
}
// stratum groups proposals that test the same idea on the same element.
export type Proposal = { changes: Change[]; family: string; note: string; stratum: string }
export function singles(original: Venue, current: Venue, applied: Change[], mode: Mode, f: Fields | undefined, spots: Hotspot[]) {
  const taken = new Set(applied.map(changeKey)),
    out: Proposal[] = [],
    done = new Set<number>()
  const hotNote = (b: Box) => {
    const [x, y] = centre(b)
    const s = spots.slice().sort((p, q) => Math.hypot(p.x - x, p.y - y) - Math.hypot(q.x - x, q.y - y))[0]
    return s && Math.hypot(s.x - x, s.y - y) < 7 ? ' near hotspot ' + s.id : ''
  }
  current.objects.forEach((o, i) => {
    if (!movable(o) || taken.has('o' + i) || done.has(i)) return
    const pair = twin(current, i)
    const name = fixtureName(o)
    for (const { box, kind } of placements(current, i, f, spots)) {
      const move: Change = { kind: 'move', target: i, box, label: name + ' to ' + where(current, box) }
      out.push({ changes: [move], family: 'fixture', note: 'Moves ' + name + hotNote(o), stratum: 'o' + i + ':' + kind })
      if (pair >= 0 && !taken.has('o' + pair)) {
        const p = current.objects[pair],
          mirror = { x: round(current.w - box.x - box.w), y: box.y, w: box.w, h: box.h }
        if (boxFits(current, mirror))
          out.push({
            changes: [
              move,
              { kind: 'move', target: pair, box: mirror, label: fixtureName(p) + ' to ' + where(current, mirror) },
            ],
            family: 'pair',
            note: 'Moves the mirrored ' + name.toLowerCase() + ' pair together',
            stratum: 'p' + Math.min(i, pair) + ':' + kind,
          })
      }
    }
    if (pair >= 0) done.add(pair)
  })
  const s = current.seats
  if (mode !== 'fixtures' && s.banks && !taken.has('s')) {
    const total = s.banks * s.rows * s.cols,
      seen = new Set<string>()
    const seat = (seats: Venue['seats'], label: string, note: string, stratum: string) => {
      const id = JSON.stringify(seats)
      if (seen.has(id) || id === JSON.stringify(s)) return
      seen.add(id)
      out.push({ changes: [{ kind: 'seats', seats, label }], family: 'seating', note, stratum })
    }
    for (let b = 1; b <= 6; b++)
      for (let r = Math.max(1, s.rows - 4); r <= s.rows + 4; r++) {
        if (total % (b * r)) continue
        const c = total / (b * r)
        if (c < 4 || c > 35 || (b === s.banks && r === s.rows)) continue
        const clear = current.w - b * c * pitch
        const options =
          b === 1
            ? [0]
            : [clear / (b + 1), (clear - 2 * 1.1) / (b - 1), (clear - 2 * 0.9) / (b - 1), clear / (b + 1.6)]
        for (const g of options) {
          const gap = Math.floor(Math.max(1, Math.min(4, g)) * 20) / 20
          const y = round(Math.min(s.y, current.h - r * depth - 2.5), 0.1)
          seat(
            { banks: b, rows: r, cols: c, gap: b === 1 ? s.gap : gap, y },
            b + ' banks of ' + c + ' × ' + r + (b > 1 ? ' · ' + gap.toFixed(2) + ' m aisles' : ''),
            'Re-lays ' + total + ' seats',
            'seats:' + (b > s.banks ? 'more' : b < s.banks ? 'fewer' : 'reshape') + (r === s.rows ? '' : ':rows'),
          )
        }
      }
    for (const g of [s.gap - 0.4, s.gap - 0.2, s.gap + 0.2, s.gap + 0.4, s.gap + 0.6, 1.4, 1.8, 2.1, 2.8, 3.1, 3.5])
      seat({ ...s, gap: round(g) }, round(g).toFixed(2) + ' m aisles', 'Changes aisle width', 'seats:aisle' + (g > s.gap ? '+' : '-'))
    for (const d of [-0.6, -0.3, 0.3, 0.6])
      seat({ ...s, y: round(s.y + d, 0.1) }, 'Seating ' + Math.abs(d) + ' m ' + (d < 0 ? 'forward' : 'back'), 'Shifts the seating block', 'seats:shift')
  }
  if (mode === 'structural') {
    current.doors.forEach((d, i) => {
      if (i >= original.doors.length || taken.has('d' + i)) return
      for (const extra of [0.6, 1, 1.4])
        out.push({
          changes: [{ kind: 'widen', door: i, width: round(d.width + extra), label: 'Widen D' + (i + 1) + ' to ' + round(d.width + extra).toFixed(1) + ' m' }],
          family: 'opening',
          note: 'Hypothetical structural change',
          stratum: 'widen:' + i,
        })
    })
    if (current.doors.length < original.doors.length + 1)
      for (const side of ['N', 'S', 'W', 'E'] as const) {
        const length = 'NS'.includes(side) ? current.w : current.h
        const spotsAt = spots.map((p) => ('NS'.includes(side) ? p.x : p.y))
        for (const at of [...spotsAt, length * 0.35, length * 0.5, length * 0.65]) {
          const door = { side, at: round(Math.min(length - 1.4, Math.max(1.4, at)), 0.1), width: 1.8 }
          out.push({
            changes: [{ kind: 'open', door, label: 'New 1.8 m opening, ' + side + ' wall at ' + door.at.toFixed(1) + ' m' }],
            family: 'opening',
            note: 'Hypothetical structural change',
            stratum: 'open:' + side,
          })
        }
      }
  }
  return out
}
function refinements(c: Change): Change[] {
  if (c.kind === 'move')
    return [
      [0.5, 0],
      [-0.5, 0],
      [0, 0.5],
      [0, -0.5],
    ].map(([dx, dy]) => ({ ...c, box: { ...c.box, x: round(c.box.x + dx), y: round(c.box.y + dy) } }))
  if (c.kind === 'seats')
    return [
      { ...c, seats: { ...c.seats, gap: round(c.seats.gap + 0.1) } },
      { ...c, seats: { ...c.seats, gap: round(c.seats.gap - 0.1) } },
      { ...c, seats: { ...c.seats, y: round(c.seats.y + 0.2, 0.1) } },
      { ...c, seats: { ...c.seats, y: round(c.seats.y - 0.2, 0.1) } },
    ]
  if (c.kind === 'widen') return [{ ...c, width: round(c.width + 0.3) }]
  return [-0.8, 0.8].map((d) => ({ ...c, door: { ...c.door, at: round(c.door.at + d, 0.1) } }))
}
// Aisle width exactly as the blueprint dimensions it: the clear distance
// between the first two seating banks. Null for one bank or a standing floor.
export function aisleWidth(v: Venue) {
  const list = banks(v)
  return list.length > 1 ? list[1].x - (list[0].x + list[0].w) : null
}
const seatCount = (v: Venue) => v.seats.banks * v.seats.rows * v.seats.cols
const near = (a: number, b: number) => Math.abs(a - b) < 0.004
// Every label is computed from the geometry that will be simulated, compared
// with the original, so a refined change can never keep its parent's name.
export function labelFor(original: Venue, venue: Venue, c: Change): string {
  if (c.kind === 'move') {
    const o = venue.objects[c.target]
    return fixtureName(o) + ' to ' + where(venue, o)
  }
  if (c.kind === 'seats') {
    const s = original.seats,
      t = venue.seats,
      parts: string[] = []
    const partition = s.banks !== t.banks || s.cols !== t.cols || s.rows !== t.rows
    if (partition) parts.push(t.banks + (t.banks === 1 ? ' bank of ' : ' banks of ') + t.cols + ' × ' + t.rows)
    const a = aisleWidth(original),
      b = aisleWidth(venue)
    if (b !== null && (partition || a === null || !near(a, b))) parts.push(b.toFixed(2) + ' m aisles')
    const dy = t.y - s.y
    if (!near(dy, 0)) parts.push('seating ' + Math.abs(dy).toFixed(1) + ' m ' + (dy < 0 ? 'forward' : 'back'))
    const text = parts.join(' · ') || 'seating unchanged'
    return text[0].toUpperCase() + text.slice(1)
  }
  if (c.kind === 'widen') return 'Widen D' + (c.door + 1) + ' to ' + venue.doors[c.door].width.toFixed(1) + ' m'
  const d = venue.doors.slice(original.doors.length).find((x) => x.side === c.door.side) ?? c.door
  return 'New ' + d.width.toFixed(1) + ' m opening, ' + d.side + ' wall at ' + d.at.toFixed(1) + ' m'
}
export type ChangeRow = { n: number; key: string; element: string; from: string; to: string; detail: string; structural: boolean }
// The difference between two layouts of the same building, from geometry
// alone. Keys match renderKeys() so plan badges and listed rows share numbers.
export function describeChanges(original: Venue, proposed: Venue): ChangeRow[] {
  const rows: Omit<ChangeRow, 'n'>[] = []
  const at = (v: Venue, b: Box) => {
    const [x, y] = centre(b)
    return where(v, b) + ' (' + x.toFixed(1) + ', ' + y.toFixed(1) + ' m)'
  }
  proposed.objects.forEach((p, i) => {
    const o = original.objects[i]
    if (!o || (near(o.x, p.x) && near(o.y, p.y) && near(o.w, p.w) && near(o.h, p.h))) return
    const [a, b] = centre(o),
      [x, y] = centre(p)
    const turned = near(o.w, p.h) && near(o.h, p.w) && !near(o.w, o.h)
    rows.push({ key: 'o' + i, element: fixtureName(p), from: at(original, o), to: at(proposed, p), detail: 'moved ' + Math.hypot(x - a, y - b).toFixed(1) + ' m' + (turned ? ', rotated' : ''), structural: false })
  })
  const s = original.seats,
    t = proposed.seats
  const seatNote = seatCount(original) === seatCount(proposed) ? seatCount(proposed) + ' seats kept' : seatCount(original) + ' → ' + seatCount(proposed) + ' seats'
  if (s.banks !== t.banks || s.cols !== t.cols || s.rows !== t.rows)
    rows.push({ key: 's', element: 'Seating banks', from: s.banks + ' × ' + s.cols + ' seats × ' + s.rows + ' rows', to: t.banks + ' × ' + t.cols + ' seats × ' + t.rows + ' rows', detail: seatNote, structural: false })
  const a = aisleWidth(original),
    b = aisleWidth(proposed)
  if ((a !== null || b !== null) && !(a !== null && b !== null && near(a, b)))
    rows.push({ key: 's', element: 'Aisles between banks', from: a === null ? 'none' : a.toFixed(2) + ' m', to: b === null ? 'none' : b.toFixed(2) + ' m', detail: seatNote, structural: false })
  if (!near(s.y, t.y))
    rows.push({ key: 's', element: 'Seating block', from: 'front row at ' + s.y.toFixed(1) + ' m', to: 'front row at ' + t.y.toFixed(1) + ' m', detail: 'moved ' + Math.abs(t.y - s.y).toFixed(1) + ' m ' + (t.y < s.y ? 'forward' : 'back'), structural: false })
  proposed.doors.forEach((d, i) => {
    const o = original.doors[i]
    if (!o)
      rows.push({ key: 'n' + i, element: 'New opening D' + (i + 1), from: 'wall', to: d.side + ' wall at ' + d.at.toFixed(1) + ' m, ' + d.width.toFixed(1) + ' m wide', detail: 'hypothetical, needs professional assessment', structural: true })
    else if (!near(o.width, d.width) || o.side !== d.side || !near(o.at, d.at))
      rows.push({ key: 'd' + i, element: 'D' + (i + 1), from: o.width.toFixed(1) + ' m wide', to: d.width.toFixed(1) + ' m wide', detail: 'hypothetical, needs professional assessment', structural: true })
  })
  return rows.map((r, i) => ({ ...r, n: i + 1 }))
}

// ---------------------------------------------------------------- scoring
export function scalar(ref: Metrics, m: Metrics, objective: Objective, cost: number) {
  if (m.left) return 10 + m.left / Math.max(1, ref.left || 1)
  const e = ref.exposure > 0 ? m.exposure / ref.exposure : m.exposure > 0 ? 2 : 1
  const t = ref.t95 && m.t95 ? m.t95 / ref.t95 : 1
  const c = ref.end && m.end ? m.end / ref.end : 1
  const late = Math.max(0, t - 1.05) * 4
  if (objective === 'clearance') return c + Math.max(0, e - 1.05) * 2 + Math.max(0, t - 1) * 2
  if (objective === 'disruption') return e + late + 0.03 * cost
  if (objective === 'balanced') return 0.5 * e + 0.3 * t + 0.2 * c + 0.02 * cost
  return e + late
}
// Separate, transparent rules per objective. 'congestion' and 'disruption' use
// the original cp-1 criteria unchanged.
export function passes(ref: Metrics, m: Metrics, objective: Objective) {
  if (m.left || m.end === null) return false
  if (ref.left) return true
  if (objective === 'congestion' || objective === 'disruption')
    return ref.exposure > 0 && m.exposure <= ref.exposure * 0.9 && m.t95 !== null && ref.t95 !== null && m.t95 <= ref.t95 * 1.05
  if (!ref.end || !ref.t95 || m.t95 === null) return false
  if (objective === 'clearance')
    return m.end <= ref.end * 0.95 && m.t95 <= ref.t95 && m.exposure <= Math.max(ref.exposure * 1.05, ref.exposure + 1)
  const e = ref.exposure > 0 ? m.exposure / ref.exposure : 1,
    t = m.t95 / ref.t95,
    c = m.end / ref.end
  return 0.5 * e + 0.3 * t + 0.2 * c <= 0.93 && e <= 1.05 && t <= 1.05 && c <= 1.05
}
export function whyNot(ref: Metrics, m: Metrics, objective: Objective) {
  if (m.left) return m.trapped ? m.trapped + ' could not reach an exit' : m.left + ' still inside at 180 s'
  if (ref.left) return ''
  const pct = (a: number, b: number) => ((b - a) / a) * 100
  const e = pct(ref.exposure, m.exposure),
    t = ref.t95 && m.t95 ? pct(ref.t95, m.t95) : 0,
    c = ref.end && m.end ? pct(ref.end, m.end) : 0
  const f = (x: number) => (x > 0 ? '+' : '') + x.toFixed(1) + '%'
  if (objective === 'clearance') {
    if (c > -5) return 'clearance ' + f(c) + ', needs −5%'
    if (t > 0) return '95% out ' + f(t) + ', must not be later'
    return 'exposure ' + f(e) + ', limit +5%'
  }
  if (objective === 'balanced') {
    if (e > 5 || t > 5 || c > 5) return 'a measure worsened more than 5%'
    return 'composite gain under 7%'
  }
  if (e > -10) return 'exposure ' + f(e) + ', needs −10%'
  return '95% out ' + f(t) + ', limit +5%'
}
type Point = { exposure: number; end: number; cost: number }
export function dominates(a: Point, b: Point) {
  return a.exposure <= b.exposure && a.end <= b.end && a.cost <= b.cost && (a.exposure < b.exposure || a.end < b.end || a.cost < b.cost)
}
export function pareto<T>(items: T[], point: (t: T) => Point | null) {
  const pts = items.map((t) => [t, point(t)] as const).filter((x): x is readonly [T, Point] => !!x[1])
  return pts.filter(([, p]) => !pts.some(([, q]) => dominates(q, p))).map(([t]) => t)
}
export type Summary = { n: number; mean: number; median: number; min: number; max: number; sd: number }
export function summarize(values: number[]): Summary {
  const n = values.length,
    s = values.slice().sort((a, b) => a - b)
  if (!n) return { n, mean: NaN, median: NaN, min: NaN, max: NaN, sd: NaN }
  const mean = s.reduce((a, b) => a + b, 0) / n
  const sd = n > 1 ? Math.sqrt(s.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0
  return { n, mean, median: n % 2 ? s[(n - 1) >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2, min: s[0], max: s[n - 1], sd }
}
export type PairRow = { seed: number; pass: boolean; why: string; exposure: number; t95: number | null; end: number | null; complete: boolean; refIncomplete: boolean }
// Paired comparison across seeds: each row shares the seed (and so the
// pedestrian attributes) between reference and candidate.
export function paired(refs: Metrics[], runs: Metrics[], seeds: number[], objective: Objective) {
  const rows: PairRow[] = runs.map((m, i) => {
    const r = refs[i]
    return {
      seed: seeds[i],
      pass: passes(r, m, objective),
      why: passes(r, m, objective) ? '' : whyNot(r, m, objective),
      exposure: r.exposure > 0 ? ((m.exposure - r.exposure) / r.exposure) * 100 : 0,
      t95: r.t95 !== null && m.t95 !== null ? m.t95 - r.t95 : null,
      end: r.end !== null && m.end !== null ? m.end - r.end : null,
      complete: !m.left,
      refIncomplete: !!r.left,
    }
  })
  return {
    rows,
    passed: rows.filter((r) => r.pass).length,
    improved: rows.filter((r) => r.exposure < 0).length,
    exposure: summarize(rows.map((r) => r.exposure)),
    t95: summarize(rows.flatMap((r) => (r.t95 === null ? [] : [r.t95]))),
    end: summarize(rows.flatMap((r) => (r.end === null ? [] : [r.end]))),
    complete: rows.filter((r) => r.complete).length,
  }
}
export type Pairing = ReturnType<typeof paired>
// Confirmation rule (cp-2), applied after discovery on one seed:
//  1. the rule holds on the discovery seed,
//  2. every seed completes and is no worse than the original on that seed,
//  3. the rule holds on all fresh seeds but at most one,
//  4. the rule holds on the seed-averaged measurements.
// For a candidate that passes one fresh seed with probability p, cp-1 (both of
// two fresh seeds) accepted with p². This rule accepts with 5p⁴(1-p) + p⁵ on
// five fresh seeds: lower than p² for every p below 0.65, so marginal layouts
// are rejected more often, while consistent layouts are no longer discarded
// for a single noisy seed. See acceptance() and its tests.
export function acceptance(p: number, fresh: number, misses = 1) {
  let total = 0
  for (let k = fresh - misses; k <= fresh; k++) total += choose(fresh, k) * p ** k * (1 - p) ** (fresh - k)
  return total
}
function choose(n: number, k: number) {
  let r = 1
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i
  return r
}
export function mean(ms: Metrics[]): Metrics {
  const avg = (f: (m: Metrics) => number) => ms.reduce((s, m) => s + f(m), 0) / ms.length
  const nul = (f: (m: Metrics) => number | null) => (ms.some((m) => f(m) === null) ? null : avg((m) => f(m)!))
  return { ...ms[0], exposure: avg((m) => m.exposure), t95: nul((m) => m.t95), end: nul((m) => m.end), left: Math.max(...ms.map((m) => m.left)), peak: avg((m) => m.peak) }
}
export function confirmed(refs: Metrics[], runs: Metrics[], objective: Objective, worse: boolean[]) {
  if (!runs.length || runs.some((m) => m.left) || worse.some(Boolean)) return false
  if (!passes(refs[0], runs[0], objective)) return false
  const misses = runs.slice(1).filter((m, i) => !passes(refs[i + 1], m, objective)).length
  return misses <= 1 && passes(mean(refs), mean(runs), objective)
}

// ---------------------------------------------------------------- search
export type Candidate = Entry & {
  id: number
  generation: number
  family: string
  note: string
  stratum: string
  changes: Change[]
  parents: number[]
  cost: number
  structural: boolean
  prior: number
  print: string
  score?: number
  passed?: boolean
  why?: string
  pairing?: Pairing
  accepted?: boolean
  confirm?: Entry[]
}
export type Budget = { name: string; evaluations: number; generations: number; first: number; batch: number; seeds: number; finalists: number }
// Live fits a two-minute demonstration on a laptop. Thorough explores further
// and confirms on more seeds. Both are fixed evaluation counts, never wall
// clock limits, so a search repeats exactly on any machine.
export const budgets = {
  live: { name: 'Live', evaluations: 13, generations: 3, first: 7, batch: 3, seeds: 5, finalists: 3 },
  thorough: { name: 'Thorough', evaluations: 72, generations: 6, first: 16, batch: 12, seeds: 9, finalists: 3 },
} satisfies Record<string, Budget>
export const defaultBudget: Budget = budgets.live
// Reference runs a study needs regardless of what it discovers. The interface
// may start these while the user chooses constraints.
export const referenceSeeds = (t: Trial, b: Budget) => [t.scenario.seed, ...Array.from({ length: b.seeds }, (_, i) => t.scenario.seed + 1 + i)]
export const seededTrial = (t: Trial, seed: number): Trial => ({ ...t, scenario: { ...t.scenario, seed } })
// Race bounds. Discovery stops runs already worse than the original; confirmation
// stops runs that can no longer meet the rule on that seed.
// Both stages stop a run once it is certainly worse than the original on that
// seed, which also fails the confirmation rule.
export function raceBound(ref: Metrics, objective: Objective, stage: 'discover' | 'confirm'): Bound | undefined {
  if (ref.left || ref.end === null || ref.t95 === null) return undefined
  // Clearance: later to 95% out or to the last person than the original is
  // worse than the original, in either stage.
  if (objective === 'clearance') return { seconds: ref.end, t95: ref.t95 }
  if (objective === 'balanced') return { exposure: ref.exposure * 1.05, ...(stage === 'discover' ? { t95: ref.t95 * 1.05 } : {}) }
  // Congestion: in discovery a run past 105% of the original's 95% time cannot
  // meet the rule on this seed.
  return { exposure: ref.exposure, ...(stage === 'discover' ? { t95: ref.t95 * 1.05 } : {}) }
}
const stoppedNote = (c: Entry) =>
  c.outcome?.stopped
    ? 'stopped at ' + (c.outcome.stopped.tick / 20).toFixed(0) + ' s: ' + (c.outcome.stopped.reason === 'exposure' ? 'exposure passed the bound' : 'clearance passed the bound')
    : ''
export type Study = {
  mode: Mode
  objective: Objective
  budget: Budget
  reference: Entry
  hotspots: Hotspot[]
  candidates: Candidate[]
  generation: number
  phase: string
  counts: { proposed: number; geometry: number; constraint: number; accessibility: number; duplicate: number; evaluated: number; cached: number }
  history: { evaluations: number; best: number; generation: number }[]
  finalists: Candidate[]
  seeds: number[]
  confirmRefs: Entry[]
  winner?: Candidate
  verdict?: { status: 'confirmed' | 'none'; reasons: string[] }
  converged: boolean
  done: boolean
}
export type Evaluate = (entries: Entry[], opts: { track: boolean }) => Promise<boolean>

export async function optimize(
  original: Trial,
  mode: Mode,
  objective: Objective,
  evaluate: Evaluate,
  notify: (s: Study) => void,
  budget: Budget = defaultBudget,
) {
  const v0 = original.scenario.venue
  const rng = random(parseInt(hash([fingerprint(v0), original.events, mode, objective]).slice(0, 8), 16))
  const reference: Entry = { trial: original }
  const s: Study = {
    mode,
    objective,
    budget,
    reference,
    hotspots: [],
    candidates: [],
    generation: 0,
    phase: 'Measuring the current layout',
    counts: { proposed: 0, geometry: 0, constraint: 0, accessibility: 0, duplicate: 0, evaluated: 0, cached: 0 },
    history: [],
    finalists: [],
    seeds: [],
    confirmRefs: [],
    converged: false,
    done: false,
  }
  const emit = () => notify({ ...s, candidates: [...s.candidates], counts: { ...s.counts }, history: [...s.history] })
  emit()
  if (!(await evaluate([reference], { track: true }))) return s
  const ref = reference.outcome
  if (!ref || reference.error) {
    s.phase = 'The reference run failed. Recompute before comparing.'
    s.verdict = { status: 'none', reasons: [reference.error || 'Reference unavailable'] }
    s.done = true
    emit()
    return s
  }
  s.hotspots = hotspots(ref.fields)
  const base = accessibility(v0),
    prints = new Set([fingerprint(v0)])
  let id = 0
  const score = (c: Candidate) => (c.outcome ? scalar(ref.stats, c.outcome.stats, objective, c.cost) : Infinity)
  const build = (changes: Change[], family: string, note: string, parents: number[], parent: { venue: Venue; fields?: Fields }, stratum = family) => {
    s.counts.proposed++
    const venue = applyChanges(v0, changes)
    // Cheap duplicate test first; the accessible-route check is the costliest.
    const print = fingerprint(venue)
    if (prints.has(print)) {
      s.counts.duplicate++
      return null
    }
    const reason = admissible(v0, venue, mode, base)
    if (reason) {
      s.counts[reason as 'geometry' | 'constraint' | 'accessibility']++
      return null
    }
    prints.add(print)
    const fixed = changes.map((c) => ({ ...c, label: labelFor(v0, venue, c) }))
    const c: Candidate = {
      trial: {
        ...original,
        name: fixed.map((c) => c.label).join(' + '),
        scenario: { ...original.scenario, venue },
        edits: renderKeys(v0, fixed),
      },
      id: id++,
      generation: s.generation,
      family,
      note,
      stratum,
      changes: fixed,
      parents,
      cost: disruption(v0, fixed),
      structural: fixed.some(structural),
      prior: parent.fields ? prior(parent.venue, parent.fields, venue) : 0,
      print,
    }
    return c
  }
  // First generation: cover every stratum (element × kind of move) before
  // exploiting. Strata are visited in order of their best prior, alternating
  // families so one family cannot exhaust the batch.
  const stratified = (pool: Candidate[], size: number) => {
    const groups = new Map<string, Candidate[]>()
    for (const c of pool.slice().sort((a, b) => b.prior - a.prior || a.id - b.id)) {
      if (!groups.has(c.stratum)) groups.set(c.stratum, [])
      groups.get(c.stratum)!.push(c)
    }
    const families = new Map<string, Candidate[][]>()
    for (const g of [...groups.values()].sort((a, b) => b[0].prior - a[0].prior)) {
      const f = g[0].family === 'pair' ? 'fixture' : g[0].family
      if (!families.has(f)) families.set(f, [])
      families.get(f)!.push(g)
    }
    const picked: Candidate[] = []
    for (let depth = 0; picked.length < size; depth++) {
      let any = false
      const lanes = [...families.values()]
      for (let k = 0; picked.length < size; k++) {
        let progressed = false
        for (const lane of lanes) {
          const g = lane[k]
          if (!g || picked.length >= size) continue
          progressed = true
          if (g[depth]) {
            picked.push(g[depth])
            any = true
          }
        }
        if (!progressed) break
      }
      if (!any) break
    }
    return picked
  }
  // Later generations: rank by prior with diversity, at most two candidates
  // per edited element set, and a seeded exploration share.
  const choose = (pool: Candidate[], size: number) => {
    const sorted = pool.slice().sort((a, b) => b.prior - a.prior || a.id - b.id),
      picked: Candidate[] = [],
      perKey = new Map<string, number>()
    const explore = Math.round(size * 0.25)
    for (const c of sorted) {
      if (picked.length >= size - explore) break
      const k = c.changes.map(changeKey).sort().join('+') + ':' + c.family
      if ((perKey.get(k) ?? 0) >= 2) continue
      perKey.set(k, (perKey.get(k) ?? 0) + 1)
      picked.push(c)
    }
    const rest = sorted.filter((c) => !picked.includes(c))
    while (picked.length < size && rest.length) picked.push(rest.splice(Math.floor(rng() * rest.length), 1)[0])
    return picked
  }
  const runBatch = async (batch: Candidate[]) => {
    s.candidates.push(...batch)
    emit()
    for (const c of batch) c.bound = raceBound(ref.stats, objective, 'discover')
    if (!(await evaluate(batch, { track: false }))) return false
    for (const c of batch) {
      if (c.cached) s.counts.cached++
      s.counts.evaluated++
      c.score = score(c)
      c.passed = !!c.outcome && !c.outcome.stopped && passes(ref.stats, c.outcome.stats, objective)
      c.why = c.outcome && !c.passed ? stoppedNote(c) || whyNot(ref.stats, c.outcome.stats, objective) : c.error ?? ''
      const best = Math.min(s.history.at(-1)?.best ?? 1, c.score)
      s.history.push({ evaluations: s.counts.evaluated, best, generation: s.generation })
    }
    emit()
    return true
  }
  // Generation 0: single edits targeted by the reference measurements.
  s.phase = 'Generating single changes from measured hotspots'
  const first = singles(v0, v0, [], mode, ref.fields, s.hotspots)
    .map((p) => build(p.changes, p.family, p.note, [], { venue: v0, fields: ref.fields }, p.stratum))
    .filter((c): c is Candidate => !!c)
  if (!first.length) {
    s.phase = 'No feasible change'
    s.verdict = { status: 'none', reasons: ['No feasible modification exists within the selected constraints.'] }
    s.done = true
    emit()
    return s
  }
  s.phase = 'Generation 1 · simulating ' + Math.min(budget.first, first.length) + ' single changes'
  if (!(await runBatch(stratified(first, Math.min(budget.first, budget.evaluations))))) return s
  let stale = 0
  for (let g = 1; g < budget.generations && s.counts.evaluated < budget.evaluations; g++) {
    s.generation = g
    const ranked = s.candidates.filter((c) => c.outcome && !c.error).sort((a, b) => score(a) - score(b))
    const elites: Candidate[] = []
    for (const c of ranked) {
      if (elites.length === 5) break
      const k = c.changes.map(changeKey).sort().join('+')
      if (elites.filter((e) => e.changes.map(changeKey).sort().join('+') === k).length < 2) elites.push(c)
    }
    const offspring: Candidate[] = []
    // Combine compatible elites: disjoint edited elements.
    for (let i = 0; i < elites.length; i++)
      for (let j = i + 1; j < elites.length; j++) {
        const a = elites[i],
          b = elites[j]
        const keys = new Set(a.changes.map(changeKey))
        if (b.changes.some((c) => keys.has(changeKey(c)))) continue
        const c = build([...a.changes, ...b.changes], 'combination', 'Combines ' + a.id + ' and ' + b.id, [a.id, b.id], {
          venue: a.trial.scenario.venue,
          fields: a.outcome!.fields,
        })
        if (c) offspring.push(c)
      }
    // Refine each elite's parameters and re-target its own measured hotspots.
    for (const e of elites) {
      const venue = e.trial.scenario.venue,
        fields = e.outcome!.fields
      e.changes.forEach((ch, k) => {
        for (const r of refinements(ch)) {
          const changes = e.changes.slice()
          changes[k] = r
          const c = build(changes, 'refinement', 'Refines ' + e.id, [e.id], { venue, fields })
          if (c) offspring.push(c)
        }
      })
      if (e.changes.length < 3)
        for (const p of singles(v0, venue, e.changes, mode, fields, hotspots(fields))) {
          const c = build([...e.changes, ...p.changes], 'adaptive', p.note + ' after ' + e.id, [e.id], { venue, fields }, 'adaptive:' + p.stratum)
          if (c) offspring.push(c)
        }
    }
    if (!offspring.length) {
      s.converged = true
      break
    }
    const before = s.history.at(-1)?.best ?? 1
    const size = Math.min(budget.batch, budget.evaluations - s.counts.evaluated)
    // Half of each later generation combines the best measured elites, ranked
    // by their parents' measured scores; the rest are refinements and
    // re-targeted changes ranked by the spatial prior.
    const byId = new Map(s.candidates.map((c) => [c.id, c]))
    const parentScore = (c: Candidate) => c.parents.reduce((t, id) => t + (byId.get(id)?.score ?? 9), 0)
    const combos = offspring.filter((c) => c.family === 'combination').sort((a, b) => parentScore(a) - parentScore(b) || a.id - b.id)
    const pairs = combos.slice(0, Math.ceil(size / 2))
    const batch = [...pairs, ...choose(offspring.filter((c) => !pairs.includes(c)), size - pairs.length)]
    s.phase = 'Generation ' + (g + 1) + ' · simulating ' + Math.min(size, offspring.length) + ' of ' + offspring.length + ' offspring'
    if (!(await runBatch(batch))) return s
    const after = s.history.at(-1)?.best ?? 1
    stale = before - after < 0.005 ? stale + 1 : 0
    if (stale >= 2) {
      s.converged = true
      break
    }
  }
  // Finalists: candidates qualifying on the discovery seed, ordered by the
  // objective, then the qualifying Pareto representatives for other trade-offs.
  const qualified = s.candidates.filter((c) => c.passed).sort((a, b) => score(a) - score(b))
  const front = pareto(qualified, (c) => ({ exposure: c.outcome!.stats.exposure, end: c.outcome!.stats.end ?? Infinity, cost: c.cost }))
  const finalists: Candidate[] = []
  const pick = (c?: Candidate) => c && !finalists.includes(c) && finalists.length < budget.finalists && finalists.push(c)
  pick(qualified[0])
  pick(front.slice().sort((a, b) => a.cost - b.cost || score(a) - score(b))[0])
  pick(front.slice().sort((a, b) => a.outcome!.stats.end! - b.outcome!.stats.end!)[0])
  for (const c of qualified) pick(c)
  s.finalists = finalists
  const reasons: string[] = []
  if (!finalists.length) {
    const measured = s.candidates.filter((c) => c.outcome)
    const best = measured.sort((a, b) => score(a) - score(b))[0]
    if (!measured.length) reasons.push('No candidate produced a measurement.')
    else {
      reasons.push('No layout met the ' + objectiveInfo[objective].title.toLowerCase() + ' rule on the discovery seed.')
      if (best?.why) reasons.push('Closest: ' + best.trial.name + ' · ' + best.why + '.')
    }
    if (!s.converged) reasons.push('Budget of ' + budget.evaluations + ' simulations reached before the search converged.')
    s.verdict = { status: 'none', reasons }
    s.phase = 'No improvement found'
    s.done = true
    emit()
    return s
  }
  // Confirmation on paired seeds. Seeds follow the discovery seed in order;
  // none are skipped or chosen after seeing results.
  s.seeds = referenceSeeds(original, budget).slice(1)
  s.confirmRefs = s.seeds.map((seed) => ({ trial: seededTrial(original, seed) }))
  for (const f of finalists) f.confirm = s.seeds.map((seed) => ({ trial: seededTrial(f.trial, seed) }))
  s.phase = 'Confirming ' + finalists.length + ' finalist' + (finalists.length > 1 ? 's' : '') + ' on ' + budget.seeds + ' more paired seeds'
  emit()
  if (!(await evaluate(s.confirmRefs, { track: false }))) return s
  // Finalists are confirmed one at a time, strongest first; the next is only
  // simulated if the previous one fails, so a confirmed result costs one set.
  for (const f of finalists) {
    f.confirm!.forEach((e, i) => {
      const r = s.confirmRefs[i].outcome
      if (r) e.bound = raceBound(r.stats, objective, 'confirm')
    })
    emit()
    if (!(await evaluate(f.confirm!, { track: false }))) return s
    const refs = [ref.stats, ...s.confirmRefs.map((e) => e.outcome?.stats)],
      runs = [f as Entry, ...f.confirm!].map((e) => e.outcome?.stats)
    if (refs.every(Boolean) && runs.every(Boolean)) {
      const worse = [f as Entry, ...f.confirm!].map((e) => !!e.outcome?.stopped)
      if (confirmed(refs as Metrics[], runs as Metrics[], objective, worse)) break
    }
  }
  const seeds = [original.scenario.seed, ...s.seeds]
  for (const f of finalists) {
    if (f.confirm!.some((e) => !e.outcome)) {
      // Not simulated: an earlier finalist confirmed first.
      f.confirm = undefined
      continue
    }
    const refs = [ref.stats, ...s.confirmRefs.map((e) => e.outcome?.stats)],
      entries = [f as Entry, ...f.confirm!],
      runs = entries.map((e) => e.outcome?.stats)
    if (refs.some((m) => !m) || runs.some((m) => !m)) {
      f.pairing = undefined
      continue
    }
    f.pairing = paired(refs as Metrics[], runs as Metrics[], seeds, objective)
    f.pairing.rows.forEach((row, i) => {
      if (entries[i].outcome?.stopped) {
        row.pass = false
        row.why = 'worse than the original on this seed (' + stoppedNote(entries[i]) + ')'
      }
    })
    f.pairing.passed = f.pairing.rows.filter((r) => r.pass).length
    f.accepted = confirmed(refs as Metrics[], runs as Metrics[], objective, entries.map((e) => !!e.outcome?.stopped))
  }
  const confirmed_ = finalists.filter((f) => f.pairing && f.accepted)
  const order = (a: Candidate, b: Candidate) =>
    objective === 'disruption'
      ? a.cost - b.cost || score(a) - score(b)
      : objective === 'clearance'
        ? a.pairing!.end.mean - b.pairing!.end.mean
        : objective === 'balanced'
          ? score(a) - score(b)
          : a.pairing!.exposure.mean - b.pairing!.exposure.mean
  s.winner = confirmed_.sort(order)[0]
  if (s.winner) {
    s.verdict = {
      status: 'confirmed',
      reasons: [
        'Met the rule on ' + s.winner.pairing!.passed + ' of ' + seeds.length + ' paired seeds and on the seed average, never worse than the original.',
        ...(s.converged ? ['Search converged after ' + s.counts.evaluated + ' simulations.'] : ['Stopped at the budget of ' + budget.evaluations + ' simulations.']),
      ],
    }
    s.phase = 'Improvement confirmed on ' + s.winner.pairing!.passed + ' of ' + seeds.length + ' seeds'
  } else {
    const best = finalists.filter((f) => f.pairing).sort((a, b) => b.pairing!.passed - a.pairing!.passed)[0]
    reasons.push(
      best
        ? 'Inconsistent across seeds: the strongest finalist met the rule on ' + best.pairing!.passed + ' of ' + seeds.length + ', and confirmation needs all fresh seeds but one, the seed average and no seed worse than the original.'
        : 'Confirmation runs did not complete.',
    )
    const miss = best?.pairing?.rows.find((r) => !r.pass)
    if (miss) reasons.push('Seed ' + miss.seed + ': ' + miss.why + '.')
    s.verdict = { status: 'none', reasons }
    s.phase = 'No confirmed improvement'
  }
  s.done = true
  emit()
  return s
}
