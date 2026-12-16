import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { banks, depth, doorPoint, fixtureName, movable, pitch, random, threshold, type Box, type Venue } from './venue'
import { cellSize, type Snapshot } from './engine'
import { contours, displayStep, splat, type Difference } from './fields'
import { aisleWidth, describeChanges, type Hotspot } from './optimizer'
import { X, ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react'
type C = CanvasRenderingContext2D
export type Layer = 'people' | 'density' | 'flow' | 'exposure'
// A sensor as drawn on the plan and the axonometric. Values come from the monitor's readings.
export type SensorView = {
  id: string
  kind: 'counter' | 'density'
  at: { x: number; y: number }
  box?: Box
  door?: number
  level?: 'info' | 'warning' | 'critical'
  value?: number
}
const sensorTone = (level?: SensorView['level']) => (level === 'critical' ? '#ff2e4d' : level === 'warning' ? '#e8c547' : '#86dacf')
export type Camera = { zoom: number; cx: number; cy: number }
export const fitCamera = (v: Venue): Camera => ({ zoom: 1, cx: v.w / 2, cy: v.h / 2 })
export type AxonCameraPose = {
  pos: [number, number, number]
  target: [number, number, number]
  zoom: number
}
export type AxonSync = {
  subscribe: (fn: (pose: AxonCameraPose | null, src?: unknown) => void) => () => void
  publish: (pose: AxonCameraPose, src?: unknown) => void
  reset: (src?: unknown) => void
}
export const createAxonSync = (): AxonSync => {
  const listeners = new Set<(pose: AxonCameraPose | null, src?: unknown) => void>()
  return {
    subscribe(fn) {
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    publish(pose, src) {
      for (const fn of listeners) fn(pose, src)
    },
    reset(src) {
      for (const fn of listeners) fn(null, src)
    },
  }
}
type View = { s: number; x: number; y: number; w: number; h: number }
export const tones = {
  ground: '#0b0c0e',
  paper: '#0f1215',
  bone: '#ece6da',
  label: '#a9a49a',
  lime: '#9be564',
  red: '#ff2e4d',
  teal: '#86dacf',
}
// Density ramp, people per m², fixed calibration 0 → 5+.
export const ramp: [number, number, number][] = [
  [14, 26, 44],
  [30, 58, 95],
  [47, 127, 143],
  [232, 197, 71],
  [240, 106, 47],
  [255, 46, 77],
]
export function rampColor(t: number) {
  const x = Math.min(4.999, Math.max(0, t)),
    lo = Math.floor(x),
    f = x - lo
  return ramp[lo].map((c, j) => c * (1 - f) + ramp[lo + 1][j] * f) as [number, number, number]
}
function line(c: C, x: number, y: number, u: number, v: number) {
  c.beginPath()
  c.moveTo(x, y)
  c.lineTo(u, v)
  c.stroke()
}
function hatch(c: C, b: Box, color: string, s: number, gap = 5, width = 1) {
  c.save()
  c.beginPath()
  c.rect(b.x, b.y, b.w, b.h)
  c.clip()
  c.strokeStyle = color
  c.lineWidth = width / s
  c.beginPath()
  const step = Math.max(0.12, gap / s)
  for (let x = b.x - b.h; x < b.x + b.w; x += step) {
    c.moveTo(x, b.y + b.h)
    c.lineTo(x + b.h, b.y)
  }
  c.stroke()
  c.restore()
}
const mono = (px: number, s: number) => px / s + 'px "Geist Mono Variable",monospace'

// Matte dark pill backing behind on-canvas telemetry numbers so labels stay crisp over dense crowds.
function pillLabel(c: C, text: string, x: number, y: number, s: number, fg: string, px = 11.5, border?: string) {
  c.save()
  c.setLineDash([])
  c.font = '600 ' + mono(px, s)
  const w = c.measureText(text).width + 9 / s
  const h = (px + 6) / s
  const r = 3 / s
  const x0 = x - w / 2
  const y0 = y - h / 2
  c.beginPath()
  c.roundRect(x0, y0, w, h, r)
  c.fillStyle = 'rgba(11, 12, 14, 0.88)'
  c.fill()
  if (border) {
    c.strokeStyle = border
    c.lineWidth = 1 / s
    c.stroke()
  }
  c.fillStyle = fg
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillText(text, x, y + 0.5 / s)
  c.restore()
}

// The architectural drawing. Line weights follow a three-step hierarchy:
// envelope (heaviest), fixed construction, then furniture and annotation.
// Print theme: dark linework on white paper with print-safe accents.
const printTone = { paper: '#ffffff', grid: '#eceae4', grid5: '#dedbd2', seat: '#f1efe9', seatLine: '#9a9892', fixture: '#f4f2ed', fixed: '#e6e3dc', hatch: '#c9c6bd', ink: '#1b1c1e', label: '#55534e', wall: '#1b1c1e', lime: '#3b8a1e', changedFill: '#e3f2d6' }
function blueprint(c: C, v: Venue, { x, y, s, w, h }: View, mini: boolean, edits: string[], contrast: boolean, print = false, original?: Venue) {
  c.clearRect(0, 0, w, h)
  c.save()
  c.translate(x, y)
  c.scale(s, s)
  const P = print ? printTone : null
  const ink = P ? P.ink : contrast ? '#ffffff' : tones.bone
  const lime = P ? P.lime : tones.lime
  const wall = Math.max(0.16, 2.2 / s)
  // Paper and survey grid.
  c.fillStyle = P ? P.paper : contrast ? '#000' : tones.paper
  c.fillRect(0, 0, v.w, v.h)
  if (!mini && s > 6) {
    c.lineWidth = 1 / s
    for (let i = 0; i <= Math.max(v.w, v.h); i++) {
      c.strokeStyle = P ? (i % 5 ? P.grid : P.grid5) : i % 5 ? '#161a1e' : '#1f252a'
      if (i <= v.w) line(c, i, 0, i, v.h)
      if (i <= v.h) line(c, 0, i, v.w, i)
    }
  }
  if (!mini) {
    // Overall dimensions with architectural ticks.
    c.strokeStyle = P ? P.label : '#7d817f'
    c.fillStyle = P ? P.label : tones.label
    c.lineWidth = 1 / s
    c.font = mono(11.5, s)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    for (let i = 0; i < 2; i++) {
      c.save()
      if (i) {
        c.translate(0, v.h)
        c.rotate(-Math.PI / 2)
      }
      const l = i ? v.h : v.w,
        k = -26 / s
      line(c, 0, k, l, k)
      for (const a of [0, l]) {
        line(c, a, k - 6 / s, a, -8 / s)
        line(c, a - 4 / s, k + 4 / s, a + 4 / s, k - 4 / s)
      }
      c.fillStyle = P ? P.paper : tones.ground
      c.fillRect(l / 2 - 36 / s, k - 9 / s, 72 / s, 18 / s)
      c.fillStyle = P ? P.label : tones.label
      c.fillText(l.toFixed(2) + ' m', l / 2, k)
      c.restore()
    }
  }
  // Seating: each bank drawn as rows of seat glyphs at sufficient zoom.
  const seat = v.seats,
    changedSeats = edits.includes('s')
  for (const b of banks(v)) {
    c.fillStyle = P ? (changedSeats ? P.changedFill : P.seat) : changedSeats ? '#1d2c19' : '#151a1f'
    c.fillRect(b.x, b.y, b.w, b.h)
    c.strokeStyle = changedSeats ? lime : P ? P.seatLine : contrast ? '#cfcfcf' : '#5b646b'
    c.lineWidth = 0.9 / s
    for (let j = 0; j < seat.rows; j++) {
      const a = b.y + depth * (j + 0.5)
      if (s < 9 || mini) {
        line(c, b.x + 0.06, a + 0.12, b.x + b.w - 0.06, a + 0.12)
        continue
      }
      c.beginPath()
      for (let i = 0; i < seat.cols; i++) {
        const u = b.x + pitch * (i + 0.5)
        c.moveTo(u - 0.22, a - 0.1)
        c.lineTo(u - 0.22, a + 0.17)
        c.quadraticCurveTo(u - 0.22, a + 0.26, u - 0.13, a + 0.26)
        c.lineTo(u + 0.13, a + 0.26)
        c.quadraticCurveTo(u + 0.22, a + 0.26, u + 0.22, a + 0.17)
        c.lineTo(u + 0.22, a - 0.1)
        if (s > 16) {
          c.moveTo(u - 0.17, a + 0.18)
          c.lineTo(u + 0.17, a + 0.18)
        }
      }
      c.stroke()
    }
    if (!mini && s > 11) {
      c.fillStyle = changedSeats ? lime : P ? P.label : tones.label
      c.font = mono(9.5, s)
      c.textAlign = 'center'
      c.textBaseline = 'top'
      c.fillText(seat.rows * seat.cols + ' seats', b.x + b.w / 2, b.y + b.h + 4 / s)
    }
  }
  // Aisle widths between banks, dimensioned below the seating.
  if (!mini && s > 11 && seat.banks > 1) {
    const list = banks(v)
    c.strokeStyle = P ? P.label : '#6d7274'
    c.fillStyle = P ? P.label : tones.label
    c.lineWidth = 1 / s
    c.font = mono(9.5, s)
    c.textAlign = 'center'
    c.textBaseline = 'top'
    // When compared with an original layout, label the change: 1.50 → 2.00.
    const before = original && edits.includes('s') ? aisleWidth(original) : null
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i].x + list[i].w,
        b = list[i + 1].x,
        yy = list[i].y + list[i].h + 17 / s
      line(c, a, yy, b, yy)
      line(c, a, yy - 3 / s, a, yy + 3 / s)
      line(c, b, yy - 3 / s, b, yy + 3 / s)
      const changed = before !== null && Math.abs(before - (b - a)) > 0.004
      c.fillStyle = changed ? lime : P ? P.label : tones.label
      c.fillText(changed ? before!.toFixed(2) + ' → ' + (b - a).toFixed(2) : (b - a).toFixed(2), (a + b) / 2, yy + 3 / s)
    }
  }
  // Fixtures. Fixed construction: solid outline, dense hatch. Movable:
  // dashed outline, sparse hatch, as in an event overlay drawing.
  v.objects.forEach((b, i) => {
    const fixed = !movable(b),
      change = edits.includes('o' + i),
      color = change ? lime : fixed ? ink : P ? '#4a4946' : '#a3aaac'
    const fill = P ? (change ? P.changedFill : fixed ? P.fixed : P.fixture) : change ? '#1f301a' : fixed ? '#191d21' : '#20252a'
    c.fillStyle = fill
    c.fillRect(b.x, b.y, b.w, b.h)
    hatch(c, b, P ? (change ? '#8fc46e' : P.hatch) : change ? '#557d3f' : fixed ? '#3a4044' : '#3d4449', s, fixed ? 4 : 7)
    c.strokeStyle = color
    c.lineWidth = (change ? 2 : fixed ? 1.6 : 1.2) / s
    c.setLineDash(fixed ? [] : [5 / s, 3 / s])
    c.strokeRect(b.x, b.y, b.w, b.h)
    c.setLineDash([])
    if (!mini && b.w * s > 24) {
      // Full name inside; a short form if it does not fit; else a small
      // annotation just below the fixture, as on an event overlay drawing.
      const full = fixtureName(b).toUpperCase(),
        first = full.split(' ')[0],
        short = first.length <= 5 ? first : first.slice(0, 3) + '.'
      c.font = mono(fixed ? 11.5 : 9.5, s)
      const spaced = fixed ? full.split('').join(' ') : full
      const pick = [spaced, full, short].find((t) => c.measureText(t).width < b.w - 6 / s)
      c.textAlign = 'center'
      c.textBaseline = 'middle'
      if (pick && b.h * s > 11) {
        const tw = c.measureText(pick).width
        c.fillStyle = fill
        c.fillRect(b.x + b.w / 2 - tw / 2 - 4 / s, b.y + b.h / 2 - 6.5 / s, tw + 8 / s, 13 / s)
        c.fillStyle = change ? lime : ink
        c.fillText(pick, b.x + b.w / 2, b.y + b.h / 2 + 0.5 / s)
      } else if (s >= 12) {
        c.font = mono(9, s)
        c.fillStyle = change ? lime : P ? P.label : tones.label
        c.textBaseline = 'top'
        c.fillText(full, b.x + b.w / 2, b.y + b.h + 3 / s)
      }
    }
  })
  // Envelope: a poché wall band drawn outside the clear interior, with
  // openings cut at each door.
  c.fillStyle = P ? P.wall : contrast ? '#fff' : '#d9d3c7'
  const cut = (side: string) =>
    v.doors
      .filter((d) => d.side === side)
      .map((d) => [d.at - d.width / 2, d.at + d.width / 2])
      .sort((a, b) => a[0] - b[0])
  const band = (side: 'N' | 'S' | 'W' | 'E') => {
    const length = 'NS'.includes(side) ? v.w : v.h
    let from = -wall
    for (const [a, b] of [...cut(side), [length + wall, length + wall]]) {
      if (a > from) {
        if (side === 'N') c.fillRect(from, -wall, a - from, wall)
        if (side === 'S') c.fillRect(from, v.h, a - from, wall)
        if (side === 'W') c.fillRect(-wall, from, wall, a - from)
        if (side === 'E') c.fillRect(v.w, from, wall, a - from)
      }
      from = Math.max(from, b)
    }
  }
  for (const side of ['N', 'S', 'W', 'E'] as const) band(side)
  // Original geometry of every changed element, as dashed ghost outlines.
  if (original && edits.length) {
    c.save()
    c.strokeStyle = P ? '#8f8c84' : 'rgba(236,230,218,0.6)'
    c.lineWidth = Math.max(1.1, mini ? 0.8 : 1.2) / s
    c.setLineDash([4 / s, 3 / s])
    if (edits.includes('s')) for (const b of banks(original)) c.strokeRect(b.x, b.y, b.w, b.h)
    original.objects.forEach((o, i) => {
      if (edits.includes('o' + i)) c.strokeRect(o.x, o.y, o.w, o.h)
    })
    c.restore()
  }
  // Scale bar.
  if (!mini && w > 520 && s > 8) {
    const length = v.w > 16 ? 5 : 2,
      bar = v.h + 30 / s
    c.strokeStyle = P ? P.ink : '#9e9f9d'
    c.lineWidth = 1 / s
    for (let k = 0; k < length; k++) {
      c.fillStyle = k % 2 ? (P ? P.paper : tones.paper) : P ? P.ink : '#9e9f9d'
      c.fillRect(k, bar - 3 / s, 1, 3 / s)
    }
    c.strokeRect(0, bar - 3 / s, length, 3 / s)
    c.fillStyle = P ? P.label : tones.label
    c.font = mono(10.5, s)
    c.textAlign = 'left'
    c.textBaseline = 'middle'
    c.fillText('0', -2 / s, bar + 9 / s)
    c.fillText(length + ' m', length + 6 / s, bar - 1 / s)
  }
  c.restore()
}

// Live layers. All drawn from the current snapshot or recorded fields.
type Field = { cols: number; rows: number; mass: Float32Array; smooth: Float32Array; ready: boolean }
function makeField(v: Venue): Field {
  const cols = Math.ceil(v.w / displayStep),
    rows = Math.ceil(v.h / displayStep)
  return { cols, rows, mass: new Float32Array(cols * rows), smooth: new Float32Array(cols * rows), ready: false }
}
// Raster layers write straight into a persistent RGBA buffer and are drawn
// scaled with bilinear smoothing, clipped to the floor minus fixtures.
type Raster = { canvas?: HTMLCanvasElement; image?: ImageData }
function rasterBuffer(r: Raster, cols: number, rows: number) {
  const m = (r.canvas ??= document.createElement('canvas'))
  if (m.width !== cols || m.height !== rows || !r.image) {
    m.width = cols
    m.height = rows
    r.image = new ImageData(cols, rows)
  }
  return r.image.data
}
// Cells under fixtures are cleared in the buffer itself, so the raster needs
// no clipping path when it is drawn: one scaled blit per frame.
const masks = new WeakMap<Venue, Map<number, Uint8Array>>()
function fixtureMask(v: Venue, cols: number, rows: number, step: number) {
  let byStep = masks.get(v)
  if (!byStep) masks.set(v, (byStep = new Map()))
  let m = byStep.get(step)
  if (!m) {
    m = new Uint8Array(cols * rows)
    for (const b of v.objects)
      for (let j = Math.max(0, Math.floor(b.y / step)); j < Math.min(rows, Math.ceil((b.y + b.h) / step)); j++)
        for (let i = Math.max(0, Math.floor(b.x / step)); i < Math.min(cols, Math.ceil((b.x + b.w) / step)); i++) m[j * cols + i] = 1
    byStep.set(step, m)
  }
  return m
}
function drawRaster(ctx: C, v: Venue, r: Raster, step: number) {
  const m = r.canvas!,
    d = r.image!.data,
    mask = fixtureMask(v, m.width, m.height, step)
  for (let i = 0; i < mask.length; i++) if (mask[i]) d[i * 4 + 3] = 0
  m.getContext('2d')!.putImageData(r.image!, 0, 0)
  ctx.imageSmoothingEnabled = true
  // Source in raster pixels, destination exactly the floor, so nothing paints past the walls.
  ctx.drawImage(m, 0, 0, v.w / step, v.h / step, 0, 0, v.w, v.h)
}
// Colour lookup: 256 steps across the calibrated 0–5 people/m² ramp.
const lut = new Uint8ClampedArray(256 * 3)
for (let k = 0; k < 256; k++) {
  const [r, g, b] = rampColor((k / 255) * 5)
  lut[k * 3] = r
  lut[k * 3 + 1] = g
  lut[k * 3 + 2] = b
}
function fillDensity(d: Uint8ClampedArray, f: Float32Array) {
  for (let i = 0, o = 0; i < f.length; i++, o += 4) {
    const t = f[i]
    if (t < 0.15) {
      d[o + 3] = 0
      continue
    }
    const k = Math.min(255, (t * 51) | 0) * 3
    d[o] = lut[k]
    d[o + 1] = lut[k + 1]
    d[o + 2] = lut[k + 2]
    d[o + 3] = t * 62 > 214 ? 214 : t * 62
  }
}
// Exposure and before/after fields: square-root scaling into the upper ramp.
function fillExposure(d: Uint8ClampedArray, f: Float32Array, scale: number, perArea: number) {
  for (let i = 0, o = 0; i < f.length; i++, o += 4) {
    const val = f[i] * perArea
    if (val <= 0.05) {
      d[o + 3] = 0
      continue
    }
    const t = Math.sqrt(Math.min(1, val / scale)),
      k = Math.min(255, ((1 + 4 * t) * 51) | 0) * 3
    d[o] = lut[k]
    d[o + 1] = lut[k + 1]
    d[o + 2] = lut[k + 2]
    d[o + 3] = 58 + 178 * t
  }
}
function fillDifference(d: Uint8ClampedArray, delta: Float32Array, scale: number) {
  for (let i = 0, o = 0; i < delta.length; i++, o += 4) {
    const x = delta[i],
      t = Math.min(1, Math.abs(x) / scale)
    if (t < 0.04) {
      d[o + 3] = 0
      continue
    }
    if (x < 0) {
      d[o] = 155
      d[o + 1] = 229
      d[o + 2] = 100
    } else {
      d[o] = 255
      d[o + 1] = 46
      d[o + 2] = 77
    }
    d[o + 3] = 40 + 200 * Math.sqrt(t)
  }
}
// Two layouts of the same building: same envelope, fixtures and exits list
// (an added opening counts as the same shell; it fades in at the end).
export function sameShell(a: Venue, b: Venue) {
  return a.w === b.w && a.h === b.h && a.objects.length === b.objects.length && a.objects.every((o, i) => o.kind === b.objects[i].kind)
}
// Exact at both ends, so a finished transition is the new layout bit for bit.
const mix = (p: number, q: number, t: number) => (t <= 0 ? p : t >= 1 ? q : p + (q - p) * t)
export function blend(a: Venue, b: Venue, t: number): Venue {
  const sameSeats = a.seats.banks === b.seats.banks && a.seats.cols === b.seats.cols && a.seats.rows === b.seats.rows
  return {
    ...b,
    objects: b.objects.map((o, i) => ({ ...o, x: mix(a.objects[i].x, o.x, t), y: mix(a.objects[i].y, o.y, t), w: mix(a.objects[i].w, o.w, t), h: mix(a.objects[i].h, o.h, t) })),
    seats: sameSeats ? { ...b.seats, gap: mix(a.seats.gap, b.seats.gap, t), y: mix(a.seats.y, b.seats.y, t) } : t < 0.5 ? a.seats : b.seats,
    doors: b.doors.map((d, i) => {
      const o = a.doors[i]
      return o && o.side === d.side ? { ...d, at: mix(o.at, d.at, t), width: mix(o.width, d.width, t) } : t < 0.85 ? { ...d, width: d.width * Math.max(0.05, (t - 0.5) / 0.35) } : d
    }),
  }
}
// Arrows from each moved element's original position to its new one, and
// numbered badges matching describeChanges(), drawn above the crowd.
function changeMarks(c: C, original: Venue, v: Venue, s: number, print: boolean, edits: string[]) {
  const rows = describeChanges(original, v),
    first = new Map<string, number>()
  for (const r of rows) if (!first.has(r.key)) first.set(r.key, r.n)
  const accent = print ? '#3b8a1e' : tones.lime
  const badge = (key: string, bx: number, by: number) => {
    const n = first.get(key)
    if (n === undefined) return
    const r = 8 / s
    c.beginPath()
    c.arc(bx, by, r, 0, Math.PI * 2)
    c.fillStyle = accent
    c.fill()
    c.lineWidth = 1.5 / s
    c.strokeStyle = print ? '#ffffff' : tones.ground
    c.stroke()
    c.fillStyle = print ? '#ffffff' : '#0b0c0e'
    c.font = '700 ' + mono(10, s)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(String(n), bx, by + 0.5 / s)
  }
  const exit = (b: Box, dx: number, dy: number) => {
    // Fraction along (dx, dy) from the box centre to its edge.
    const tx = dx ? b.w / 2 / Math.abs(dx) : Infinity,
      ty = dy ? b.h / 2 / Math.abs(dy) : Infinity
    return Math.min(tx, ty)
  }
  c.save()
  original.objects.forEach((o, i) => {
    if (!edits.includes('o' + i)) return
    const p = v.objects[i],
      ax = o.x + o.w / 2,
      ay = o.y + o.h / 2,
      bx = p.x + p.w / 2,
      by = p.y + p.h / 2,
      dx = bx - ax,
      dy = by - ay,
      len = Math.hypot(dx, dy)
    if (len > 0.4) {
      const t0 = Math.min(0.45, exit(o, dx, dy) + 0.15 / len),
        t1 = Math.max(0.55, 1 - exit(p, dx, dy) - 0.15 / len)
      const x0 = ax + dx * t0,
        y0 = ay + dy * t0,
        x1 = ax + dx * t1,
        y1 = ay + dy * t1
      c.strokeStyle = accent
      c.fillStyle = accent
      c.lineWidth = 1.6 / s
      c.setLineDash([])
      line(c, x0, y0, x1, y1)
      const ang = Math.atan2(dy, dx),
        head = 7 / s
      c.beginPath()
      c.moveTo(x1, y1)
      c.lineTo(x1 - head * Math.cos(ang - 0.42), y1 - head * Math.sin(ang - 0.42))
      c.lineTo(x1 - head * Math.cos(ang + 0.42), y1 - head * Math.sin(ang + 0.42))
      c.closePath()
      c.fill()
    }
    badge('o' + i, p.x, p.y)
  })
  if (edits.includes('s')) {
    const b = banks(v)[0]
    if (b) badge('s', b.x, b.y)
  }
  v.doors.forEach((d, i) => {
    const key = i < original.doors.length ? 'd' + i : 'n' + i
    if (!first.has(key)) return
    const p = doorPoint(v, d),
      inward = { N: [0, 1], S: [0, -1], W: [1, 0], E: [-1, 0] }[d.side],
      lx = p.x + inward[0] * 1.1,
      ly = p.y + inward[1] * 1.1
    c.fillStyle = accent
    c.font = '600 ' + mono(10, s)
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    const o = original.doors[i]
    c.fillText(o ? o.width.toFixed(1) + ' → ' + d.width.toFixed(1) + ' m' : 'NEW ' + d.width.toFixed(1) + ' m', lx + inward[0] * 0.9, ly + inward[1] * 0.9)
    badge(key, lx, ly)
  })
  c.restore()
}
const arrows = { S: ArrowDown, N: ArrowUp, W: ArrowLeft, E: ArrowRight }
export type Overlay =
  | { kind: 'difference'; diff: Difference; mode: 'delta' | 'before' | 'after' }
  | { kind: 'exposure'; field: Float32Array; cols: number; rows: number; scale: number }
export function Plan({
  venue: v,
  frame,
  mini = false,
  layers = ['people', 'density'],
  persistence = 'short',
  edits = [],
  onDoor,
  contrast = false,
  smooth = false,
  camera,
  onCamera,
  interactive = false,
  overlay,
  hotspots,
  onInspect,
  marker,
  children,
  label,
  print = false,
  doorLabels = true,
  original,
  sensors,
}: {
  sensors?: SensorView[]
  print?: boolean
  doorLabels?: boolean
  // The layout this one is compared with: shows what changed and from where.
  original?: Venue
  venue: Venue
  frame?: Snapshot
  mini?: boolean
  layers?: Layer[]
  persistence?: 'short' | 'long'
  edits?: string[]
  onDoor?: (i: number) => void
  contrast?: boolean
  smooth?: boolean
  camera?: Camera
  onCamera?: (c: Camera) => void
  interactive?: boolean
  overlay?: Overlay
  hotspots?: Hotspot[]
  onInspect?: (p: { x: number; y: number } | null) => void
  marker?: { x: number; y: number } | null
  children?: ReactNode
  label?: string
}) {
  const holder = useRef<HTMLDivElement>(null),
    paper = useRef<HTMLCanvasElement>(null),
    trails = useRef<HTMLCanvasElement>(null),
    live = useRef<HTMLCanvasElement>(null)
  const [size, resize] = useState([0, 0]),
    [w, h] = size
  const [own, setOwn] = useState<Camera>(() => fitCamera(v))
  const cam = camera ?? own,
    setCam = onCamera ?? setOwn
  // Room around the plan for dimensions, door labels and the scale bar.
  const compact = w < 650 || h < 360
  const pad = mini ? [14, 14] : [Math.max(compact ? 92 : 166, Math.min(180, w * 0.12)), Math.min(124, Math.max(compact ? 76 : 106, h * 0.17)) + (doorLabels ? 0 : 22)]
  const fit = Math.max(0.01, Math.min((w - pad[0]) / v.w, (h - pad[1]) / v.h))
  const s = fit * cam.zoom
  const x = w / 2 - cam.cx * s,
    y = h / 2 - cam.cy * s - (mini ? 0 : 4)
  const shown = useRef<Venue | null>(null)
  const field = useRef<Field | null>(null),
    raster = useRef<Raster>({}),
    overlayRaster = useRef<Raster>({}),
    segments = useRef<number[][]>([[], [], []]),
    isoTick = useRef(-1),
    coarse = useRef(new Float32Array(0))
  const prev = useRef<Snapshot | undefined>(undefined),
    trailPrev = useRef<Snapshot | undefined>(undefined),
    scratch = useRef(new Float32Array(0))
  useLayoutEffect(() => {
    const el = holder.current!,
      ro = new ResizeObserver(() => resize([el.clientWidth, el.clientHeight]))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (!camera) setOwn(fitCamera(v))
  }, [v.w, v.h])
  const ratio = Math.min(2, globalThis.devicePixelRatio || 1)
  useLayoutEffect(() => {
    if (!w || !h) return
    for (const canvas of [paper.current!, trails.current!, live.current!]) {
      canvas.width = w * ratio
      canvas.height = h * ratio
      canvas.getContext('2d')!.setTransform(ratio, 0, 0, ratio, 0, 0)
    }
    field.current = makeField(v)
    trailPrev.current = undefined
    const ctx = paper.current!.getContext('2d')!,
      view = { x, y, s, w, h },
      from = shown.current
    shown.current = v
    // Geometry transition: when the drawing switches to another arrangement of
    // the same building, fixtures, seating and openings glide from the layout
    // shown before to the new one. Display only; the simulation never sees it.
    if (!from || from === v || !sameShell(from, v) || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      blueprint(ctx, v, view, mini, edits, contrast, print, original)
      return
    }
    let raf = 0
    const start = performance.now(),
      duration = mini ? 380 : 620
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / duration),
        e = 1 - (1 - t) ** 3
      blueprint(ctx, t < 1 ? blend(from, v, e) : v, view, mini, edits, contrast, print, original)
      if (t < 1) raf = requestAnimationFrame(frame)
    }
    frame(start)
    return () => cancelAnimationFrame(raf)
  }, [v, w, h, mini, edits.join(), contrast, s, x, y, print, original])
  const flow = layers.includes('flow')
  // Flow traces: each segment joins one person's consecutive recorded
  // positions. The canvas fades by simulated time, so persistence is the same
  // at every playback speed.
  useLayoutEffect(() => {
    const t = trails.current
    if (!t || !w) return
    const c = t.getContext('2d')!
    const last = trailPrev.current
    if (!flow || !frame) {
      c.clearRect(0, 0, w, h)
      trailPrev.current = frame
      return
    }
    const a = frame.points,
      jump = !last || last.points.length !== a.length || frame.stats.tick < last.stats.tick || frame.stats.tick - last.stats.tick > 40
    if (jump) {
      c.clearRect(0, 0, w, h)
      trailPrev.current = frame
      return
    }
    const dticks = frame.stats.tick - last.stats.tick
    if (!dticks) return
    const keep = persistence === 'long' ? 0.988 : 0.955
    c.save()
    c.globalCompositeOperation = 'destination-out'
    c.fillStyle = 'rgba(0,0,0,' + (1 - keep ** dticks).toFixed(4) + ')'
    c.fillRect(0, 0, w, h)
    c.restore()
    c.save()
    c.translate(x, y)
    c.scale(s, s)
    c.lineCap = 'round'
    c.lineWidth = Math.max(1.1, s * 0.06) / s
    const b = last.points
    // Bucket by speed so each bucket strokes once.
    const buckets: number[][] = [[], [], [], []]
    for (let i = 0; i < a.length; i += 5)
      if (a[i] >= 0 && b[i] >= 0) {
        const dx = a[i] - b[i],
          dy = a[i + 1] - b[i + 1],
          v2 = Math.hypot(dx, dy) / (dticks / 20)
        if (v2 < 0.05) continue
        buckets[Math.min(3, Math.floor(v2 / 0.45))].push(b[i], b[i + 1], a[i], a[i + 1])
      }
    const shades = ['rgba(47,127,143,0.75)', 'rgba(134,218,207,0.8)', 'rgba(225,230,215,0.9)', 'rgba(255,253,244,1)']
    buckets.forEach((seg, k) => {
      if (!seg.length) return
      c.strokeStyle = shades[k]
      c.beginPath()
      for (let i = 0; i < seg.length; i += 4) {
        c.moveTo(seg[i], seg[i + 1])
        c.lineTo(seg[i + 2], seg[i + 3])
      }
      c.stroke()
    })
    c.restore()
    trailPrev.current = frame
  }, [frame, flow, persistence, w, h, s, x, y])
  useLayoutEffect(() => {
    if (!w || !h) return
    const c = live.current!.getContext('2d')!
    const last = prev.current
    prev.current = frame
    let raf = 0
    const start = performance.now()
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const paint = (now: number) => {
      c.clearRect(0, 0, w, h)
      c.save()
      c.translate(x, y)
      c.scale(s, s)
      if (overlay?.kind === 'difference') {
        const { diff, mode } = overlay
        const d = rasterBuffer(overlayRaster.current, diff.cols, diff.rows)
        if (mode === 'delta') fillDifference(d, diff.delta, diff.scale)
        else fillExposure(d, mode === 'before' ? diff.before : diff.after, diff.scale, 1)
        drawRaster(c, v, overlayRaster.current, cellSize)
        // Hatch cells where the two layouts differ in geometry.
        c.save()
        c.strokeStyle = print ? 'rgba(27,28,30,0.45)' : 'rgba(236,230,218,0.5)'
        c.lineWidth = 1 / s
        c.beginPath()
        for (let j = 0; j < diff.rows; j++)
          for (let i = 0; i < diff.cols; i++)
            if (diff.changed[j * diff.cols + i]) {
              const x0 = i * cellSize,
                y0 = j * cellSize
              c.moveTo(x0, y0 + cellSize)
              c.lineTo(x0 + cellSize, y0)
            }
        c.stroke()
        c.restore()
      } else if (overlay?.kind === 'exposure') {
        const { field: f, cols, rows, scale } = overlay
        fillExposure(rasterBuffer(overlayRaster.current, cols, rows), f, scale, 1 / (cellSize * cellSize))
        drawRaster(c, v, overlayRaster.current, cellSize)
      }
      if (frame) {
        let a = frame.points
        if (smooth && last && frame.stats.tick === last.stats.tick + 1 && last.points.length === a.length && !reduce) {
          const t = Math.min(1, Math.max(0, (now - start) / 45))
          if (t < 1) {
            if (scratch.current.length !== a.length) scratch.current = new Float32Array(a.length)
            const b = scratch.current
            b.set(a)
            for (let i = 0; i < a.length; i += 5)
              if (a[i] >= 0 && last.points[i] >= 0) {
                b[i] = last.points[i] + (a[i] - last.points[i]) * t
                b[i + 1] = last.points[i + 1] + (a[i + 1] - last.points[i + 1]) * t
              }
            a = b
            raf = requestAnimationFrame(paint)
          }
        }
        const fl = field.current
        if (fl && (layers.includes('density') || layers.includes('exposure')) && !overlay) {
          if (layers.includes('density') && frame.stats.tick > 0) {
            splat(a, fl.cols, fl.rows, fl.mass)
            // Display-only temporal smoothing across consecutive frames.
            const blend = fl.ready && !reduce ? 0.45 : 1
            for (let i = 0; i < fl.mass.length; i++) fl.smooth[i] = fl.smooth[i] * (1 - blend) + fl.mass[i] * blend
            fl.ready = true
            fillDensity(rasterBuffer(raster.current, fl.cols, fl.rows), fl.smooth)
            c.save()
            if (!print) c.globalCompositeOperation = 'lighter'
            drawRaster(c, v, raster.current, displayStep)
            c.restore()
            if (!mini) {
              // Isolines at 2, 3 (exposure threshold, dashed) and 5 people/m²,
              // traced on a 0.5 m average of the display field.
              const cc = fl.cols >> 1,
                cr = fl.rows >> 1
              // Isoline geometry updates on alternate simulation updates and is
              // reused in between: display only, at most one update behind.
              const refresh = Math.abs(frame.stats.tick - isoTick.current) >= 2 || frame.stats.tick < isoTick.current
              if (refresh) {
                isoTick.current = frame.stats.tick
                if (coarse.current.length !== cc * cr) coarse.current = new Float32Array(cc * cr)
                const g = coarse.current
                for (let j = 0; j < cr; j++)
                  for (let i = 0; i < cc; i++) {
                    const a = 2 * j * fl.cols + 2 * i
                    g[j * cc + i] = (fl.smooth[a] + fl.smooth[a + 1] + fl.smooth[a + fl.cols] + fl.smooth[a + fl.cols + 1]) / 4
                  }
              }
              ;[2, threshold, 5].forEach((level, li) => {
                const seg = refresh ? contours(coarse.current, cc, cr, displayStep * 2, level, segments.current[li]) : segments.current[li]
                if (!seg.length) return
                c.save()
                c.beginPath()
                for (let i = 0; i < seg.length; i += 4) {
                  c.moveTo(seg[i], seg[i + 1])
                  c.lineTo(seg[i + 2], seg[i + 3])
                }
                const [r, gg, b] = rampColor(level)
                c.strokeStyle = 'rgba(' + r + ',' + gg + ',' + b + ',' + (level === threshold ? 0.95 : 0.55) + ')'
                c.lineWidth = (level === threshold ? 1.4 : 0.9) / s
                if (level === threshold) c.setLineDash([4 / s, 3 / s])
                c.stroke()
                if (s > 15 && seg.length >= 24 && level >= threshold) {
                  pillLabel(c, level + '/m²', seg[0], seg[1] - 9 / s, s, tones.bone, 10.5, 'rgba(' + r + ',' + gg + ',' + b + ',0.75)')
                }
                c.restore()
              })
            }
          }
          if (layers.includes('exposure') && frame.exposure) {
            const f = frame.exposure,
              cols = Math.ceil(v.w / cellSize),
              rows = Math.ceil(v.h / cellSize)
            let max = 0
            for (let i = 0; i < f.length; i++) max = Math.max(max, f[i])
            const scale = Math.max(4, max / (cellSize * cellSize))
            fillExposure(rasterBuffer(raster.current, cols, rows), f, scale, 1 / (cellSize * cellSize))
            drawRaster(c, v, raster.current, cellSize)
          }
        }
        if (layers.includes('people') || flow) {
          const radius = Math.max(mini ? 0.62 : 1.5, s * 0.112) / s
          const dim = flow && !layers.includes('people')
          if (!dim && !mini && s > 9) {
            c.strokeStyle = '#f8f6ec80'
            c.lineWidth = radius * 0.8
            c.lineCap = 'round'
            c.beginPath()
            for (let i = 0; i < a.length; i += 5)
              if (a[i] >= 0) {
                c.moveTo(a[i], a[i + 1])
                c.lineTo(a[i] - a[i + 2] * 0.36, a[i + 1] - a[i + 3] * 0.36)
              }
            c.stroke()
          }
          if (!dim && !mini && !print && s > 9) {
            // Batch short, velocity-aligned glyphs by local density band.
            c.lineCap = 'round'
            for (let band = 0; band <= 3; band++) {
              c.beginPath()
              for (let i = 0; i < a.length; i += 5) {
                if (a[i] < 0 || Math.max(0, Math.min(3, Math.floor(a[i+4]) - 2)) !== band) continue
                const dx = a[i+2] * 0.055, dy = a[i+3] * 0.055
                c.moveTo(a[i]-dx, a[i+1]-dy)
                c.lineTo(a[i]+dx+0.001, a[i+1]+dy)
              }
              c.strokeStyle = '#060709bf'
              c.lineWidth = radius*2 + 1.5/s
              c.stroke()
              c.strokeStyle = band ? 'rgb(' + rampColor(band+2).join(',') + ')' : '#fffdf6'
              c.lineWidth = radius*2
              c.stroke()
            }
          } else {
            c.beginPath()
            for (let i = 0; i < a.length; i += 5)
              if (a[i] >= 0) {
                c.moveTo(a[i] + radius, a[i + 1])
                c.arc(a[i], a[i + 1], dim ? radius * 0.6 : radius, 0, Math.PI * 2)
              }
            c.fillStyle = print ? '#1b1c1e' : dim ? 'rgba(255,253,246,0.55)' : '#fffdf6'
            if (!dim && !print) {
              c.strokeStyle = '#060709a0'
              c.lineWidth = 1 / s
              c.stroke()
            }
            c.fill()
          }
        }
      }
      // Doors with swing arcs; blocked doors cross-hatched in red.
      v.doors.forEach((d, i) => {
        const p = doorPoint(v, d),
          blocked = frame?.stats.closed[i],
          change = edits.includes('d' + i) || edits.includes('n' + i)
        const t = d.width / 2,
          color = blocked ? tones.red : change ? (print ? '#3b8a1e' : tones.lime) : print ? '#1f6f66' : tones.teal
        c.save()
        c.translate(p.x, p.y)
        c.rotate(({ S: 0, N: 2, W: 1, E: -1 }[d.side] * Math.PI) / 2)
        c.strokeStyle = color
        c.lineWidth = Math.max(0.08, 2 / s)
        if (blocked) {
          c.fillStyle = '#5c1322'
          c.fillRect(-t, -0.26, t * 2, 0.52)
          hatch(c, { x: -t, y: -0.26, w: 2 * t, h: 0.52 }, tones.red, s, 4)
          c.strokeRect(-t, -0.26, t * 2, 0.52)
        } else {
          line(c, -t, 0, t, 0)
          if (!mini) {
            c.lineWidth = 1 / s
            c.globalAlpha = 0.6
            for (const k of [-1, 1]) {
              line(c, k * t, 0, k * t, t)
              c.beginPath()
              c.arc(k * t, 0, t, k < 0 ? 0 : Math.PI / 2, k < 0 ? Math.PI / 2 : Math.PI)
              c.stroke()
            }
            c.globalAlpha = 1
          }
        }
        c.restore()
      })
      if (original && edits.length && !mini) changeMarks(c, original, v, s, print, edits)
      if (hotspots && !mini)
        for (const p of hotspots) {
          c.save()
          c.strokeStyle = tones.bone
          c.lineWidth = 1.2 / s
          c.setLineDash([3 / s, 3 / s])
          c.beginPath()
          c.arc(p.x, p.y, 1.6, 0, Math.PI * 2)
          c.stroke()
          c.setLineDash([])
          c.fillStyle = tones.bone
          c.font = '600 ' + mono(12, s)
          c.textAlign = 'center'
          c.textBaseline = 'bottom'
          c.fillText(p.id, p.x, p.y - 1.75)
          c.restore()
        }
      if (sensors?.length && !mini) {
        c.save()
        for (const sn of sensors) {
          const tone = sensorTone(sn.level),
            hot = sn.level === 'warning' || sn.level === 'critical'
          c.strokeStyle = tone
          c.fillStyle = tone
          if (sn.kind === 'density' && sn.box) {
            const { x: bx, y: by, w: bw, h: bh } = sn.box
            if (hot) {
              c.globalAlpha = sn.level === 'critical' ? 0.2 : 0.14
              c.fillRect(bx, by, bw, bh)
            }
            c.globalAlpha = hot ? 0.95 : 0.4
            c.lineWidth = (hot ? 1.6 : 1) / s
            c.setLineDash([4 / s, 4 / s])
            c.strokeRect(bx, by, bw, bh)
            c.setLineDash([])
            // Corner ticks and the ceiling puck read as a device, not a region.
            const t = Math.min(0.5, bw / 4)
            c.lineWidth = (hot ? 2.2 : 1.5) / s
            c.globalAlpha = hot ? 1 : 0.75
            c.beginPath()
            for (const [cx, cy, dx, dy] of [
              [bx, by, 1, 1],
              [bx + bw, by, -1, 1],
              [bx, by + bh, 1, -1],
              [bx + bw, by + bh, -1, -1],
            ]) {
              c.moveTo(cx + dx * t, cy)
              c.lineTo(cx, cy)
              c.lineTo(cx, cy + dy * t)
            }
            c.stroke()
            c.beginPath()
            c.arc(bx + bw / 2, by + bh / 2, 0.17, 0, Math.PI * 2)
            c.fill()
            if (hot && s >= 12 && sn.value !== undefined && sn.door === undefined) {
              pillLabel(c, sn.value.toFixed(1) + '/m²', bx + bw / 2, by - 0.55, s, tone, 11, tone)
            }
          } else if (sn.kind === 'counter' && sn.door !== undefined && v.doors[sn.door]) {
            const d = v.doors[sn.door],
              p = doorPoint(v, d),
              half = d.width / 2,
              inset = 0.35,
              horizontal = d.side === 'N' || d.side === 'S'
            const ox = d.side === 'W' ? inset : d.side === 'E' ? -inset : 0,
              oy = d.side === 'N' ? inset : d.side === 'S' ? -inset : 0
            c.globalAlpha = hot ? 1 : 0.7
            c.lineWidth = (hot ? 2.4 : 1.4) / s
            c.beginPath()
            if (horizontal) {
              c.moveTo(p.x - half, p.y + oy)
              c.lineTo(p.x + half, p.y + oy)
            } else {
              c.moveTo(p.x + ox, p.y - half)
              c.lineTo(p.x + ox, p.y + half)
            }
            c.stroke()
            for (const k of [-1, 1]) {
              c.beginPath()
              c.arc(horizontal ? p.x + k * half : p.x + ox, horizontal ? p.y + oy : p.y + k * half, 0.12, 0, Math.PI * 2)
              c.fill()
            }
            if (hot && s >= 12 && sn.value !== undefined) {
              const lx = p.x + ox * 4.8
              const ly = p.y + oy * 3.6 + (horizontal ? 0 : -half - 0.7)
              pillLabel(c, Math.round(sn.value) + '/min', lx, ly, s, tone, 11, tone)
            }
          }
        }
        c.restore()
      }
      if (marker) {
        c.save()
        c.strokeStyle = tones.bone
        c.lineWidth = 1.5 / s
        c.strokeRect(marker.x - 1, marker.y - 1, 2, 2)
        c.restore()
      }
      c.restore()
    }
    paint(start)
    return () => cancelAnimationFrame(raf)
  }, [v, frame, w, h, layers.join(), mini, edits.join(), smooth, s, x, y, overlay, hotspots, marker, original, sensors])
  // Navigation: wheel zoom around the pointer, drag to pan, pinch on touch,
  // keyboard +, −, arrows and 0 when the drawing has focus.
  const pointers = useRef(new Map<number, { x: number; y: number }>()),
    pinch = useRef<{ d: number; zoom: number } | null>(null)
  const toVenue = (px: number, py: number) => ({ x: (px - x) / s, y: (py - y) / s })
  const zoomAt = (px: number, py: number, factor: number) => {
    const zoom = Math.min(8, Math.max(0.6, cam.zoom * factor))
    const p = toVenue(px, py),
      ns = fit * zoom
    setCam({ zoom, cx: p.x - (px - w / 2) / ns, cy: p.y - (py - h / 2 + (mini ? 0 : 4)) / ns })
  }
  useEffect(() => {
    const el = holder.current
    if (!el || !interactive) return
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      const r = el.getBoundingClientRect()
      zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0016))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  })
  const handlers = interactive
    ? {
        tabIndex: 0,
        onPointerDown: (e: React.PointerEvent) => {
          if ((e.target as Element).closest('button')) return
          ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
          pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
          if (pointers.current.size === 2) {
            const [a, b] = [...pointers.current.values()]
            pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), zoom: cam.zoom }
          }
        },
        onPointerMove: (e: React.PointerEvent) => {
          const r = holder.current!.getBoundingClientRect()
          const old = pointers.current.get(e.pointerId)
          if (old) {
            pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
            if (pointers.current.size === 2 && pinch.current) {
              const [a, b] = [...pointers.current.values()]
              const d = Math.hypot(a.x - b.x, a.y - b.y)
              const zoom = Math.min(8, Math.max(0.6, (pinch.current.zoom * d) / pinch.current.d))
              setCam({ ...cam, zoom })
            } else setCam({ ...cam, cx: cam.cx - (e.clientX - old.x) / s, cy: cam.cy - (e.clientY - old.y) / s })
          } else if (onInspect) {
            const p = toVenue(e.clientX - r.left, e.clientY - r.top)
            onInspect(p.x >= 0 && p.y >= 0 && p.x <= v.w && p.y <= v.h ? p : null)
          }
        },
        onPointerUp: (e: React.PointerEvent) => {
          pointers.current.delete(e.pointerId)
          if (pointers.current.size < 2) pinch.current = null
        },
        onPointerLeave: () => onInspect?.(null),
        onDoubleClick: () => setCam(fitCamera(v)),
        onKeyDown: (e: React.KeyboardEvent) => {
          const step = 1.5 / cam.zoom
          const map: Record<string, () => void> = {
            '+': () => zoomAt(w / 2, h / 2, 1.25),
            '=': () => zoomAt(w / 2, h / 2, 1.25),
            '-': () => zoomAt(w / 2, h / 2, 0.8),
            '0': () => setCam(fitCamera(v)),
            ArrowLeft: () => setCam({ ...cam, cx: cam.cx - step }),
            ArrowRight: () => setCam({ ...cam, cx: cam.cx + step }),
            ArrowUp: () => setCam({ ...cam, cy: cam.cy - step }),
            ArrowDown: () => setCam({ ...cam, cy: cam.cy + step }),
          }
          if (map[e.key]) {
            e.preventDefault()
            e.stopPropagation()
            map[e.key]()
          }
        },
      }
    : {}
  return (
    <div
      className={'plan' + (contrast ? ' contrast' : '') + (interactive ? ' navigable' : '') + (print ? ' printPlan' : '')}
      ref={holder}
      role="group"
      data-tick={frame?.stats.tick}
      data-zoom={cam.zoom.toFixed(2)}
      aria-label={label ?? v.name + ' floor plan' + (interactive ? '. Scroll or use plus and minus to zoom, drag or arrow keys to pan, 0 to fit.' : '')}
      {...handlers}
    >
      <canvas ref={paper} />
      <canvas ref={trails} hidden={!flow} />
      <canvas ref={live} />
      {!mini &&
        doorLabels &&
        w > 0 &&
        v.doors.map((d, i) => {
          const p = doorPoint(v, d),
            closed = frame?.stats.closed[i],
            Arrow = closed ? X : arrows[d.side],
            small = compact,
            off = small ? 24 : 50
          const left = x + p.x * s + (d.side === 'W' ? -off : d.side === 'E' ? off : 0),
            top = y + p.y * s + (d.side === 'N' ? (small ? -20 : -38) : d.side === 'S' ? (small ? 20 : 38) : 0)
          if (left < 0 || top < 0 || left > w || top > h) return null
          return (
            <button
              key={i}
              className={'door ' + (closed ? 'closed' : '') + (small ? ' tiny' : '')}
              style={{ left, top }}
              disabled={!onDoor}
              aria-label={(closed ? 'Reopen' : 'Block') + ' D' + (i + 1)}
              onClick={() => onDoor?.(i)}
              title={'D' + (i + 1) + ' · ' + d.width.toFixed(2) + ' m · ' + (closed ? 'Blocked' : 'Open')}
            >
              <Arrow size={14} />D{i + 1}
            </button>
          )
        })}
      {children}
    </div>
  )
}

// Woxsen site key: the campus boundary and adjacent roads from OpenStreetMap.
import { site } from './site'
export const SiteKey = memo(function SiteKey() {
  const pts = site.boundary
  const xs = [...pts.map((p) => p[0]), ...site.roads.flatMap((r) => r.points.map((p) => p[0]))],
    ys = [...pts.map((p) => p[1]), ...site.roads.flatMap((r) => r.points.map((p) => p[1]))]
  const minX = Math.min(...pts.map((p) => p[0])) - 140,
    maxX = Math.max(...pts.map((p) => p[0])) + 140,
    minY = Math.min(...pts.map((p) => p[1])) - 140,
    maxY = Math.max(...pts.map((p) => p[1])) + 140
  void xs
  void ys
  const W = maxX - minX,
    H = maxY - minY
  const path = (p: readonly (readonly number[])[]) => p.map((q, i) => (i ? 'L' : 'M') + (q[0] - minX).toFixed(0) + ' ' + (q[1] - minY).toFixed(0)).join('')
  return (
    <figure className="siteKey">
      <svg viewBox={'0 0 ' + W.toFixed(0) + ' ' + H.toFixed(0)} role="img" aria-label="Woxsen University campus boundary and adjacent highway, from OpenStreetMap">
        <defs>
          <clipPath id="siteClip">
            <rect width={W} height={H} />
          </clipPath>
        </defs>
        <g clipPath="url(#siteClip)">
          {site.roads.map((r, i) => (
            <path key={i} d={path(r.points)} className={r.kind.startsWith('trunk') ? 'road major' : 'road'} />
          ))}
          <path d={path(pts) + 'Z'} className="campus" />
          <path d={path(site.admin) + 'Z'} className="building" />
        </g>
        <g transform={'translate(' + (W - 90) + ' 110)'} className="north">
          <path d="M0 -70 L22 10 L0 -6 L-22 10Z" />
          <text y="60">N</text>
        </g>
      </svg>
      <figcaption>
        Woxsen University, Kamkole
        <span className="mono">
          {site.lat.toFixed(4)}° N {site.lon.toFixed(4)}° E
        </span>
        <small>Campus boundary and NH 65 · © OpenStreetMap contributors. The auditorium is not mapped there, so no location is shown.</small>
      </figcaption>
    </figure>
  )
})

// Opening: converging streams through a narrow architectural opening. Each
// mark integrates through an analytic stream tube; three depth layers move at
// different speeds and weights. Reduced motion shows a still composition.
export function Passage() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = ref.current!,
      c = el.getContext('2d')!,
      rng = random(9302),
      reduce = matchMedia('(prefers-reduced-motion: reduce)')
    const dots = Array.from({ length: 2100 }, () => {
      const layer = rng() < 0.18 ? 2 : rng() < 0.5 ? 1 : 0
      return [rng(), rng() * 2 - 1, 0.45 + rng() * 0.55, layer]
    })
    let id = 0,
      last = performance.now()
    const width = (x: number) => 0.05 + 0.92 * (1 - Math.exp(-Math.pow(Math.abs(x - 0.5) * 7, 1.7)))
    const table = new Float32Array(2001)
    for (let i = 1; i < table.length; i++) table[i] = table[i - 1] + width(i / 2000) + 0.16
    function pos(u: number) {
      let a = 0,
        b = 2000
      while (b - a > 1) {
        const k = (a + b) >> 1
        if (table[k] < u * table[2000]) a = k
        else b = k
      }
      return (a + (u * table[2000] - table[a]) / (table[b] - table[a])) / 2000
    }
    function draw(now: number) {
      const w = el.clientWidth,
        h = el.clientHeight,
        r = Math.min(2, devicePixelRatio)
      if (el.width !== Math.floor(w * r) || el.height !== Math.floor(h * r)) {
        el.width = w * r
        el.height = h * r
        c.setTransform(r, 0, 0, r, 0, 0)
      }
      const dt = reduce.matches ? 0 : Math.min(0.06, (now - last) / 1000)
      last = now
      c.clearRect(0, 0, w, h)
      const mid = h * 0.43,
        amp = h * 0.36
      // The opening: two wall stubs with door leaves, drawn as a plan detail.
      // The opening drawn as a plan detail: thin wall leaves either side of a
      // narrow door, each with a quarter-circle swing.
      c.lineWidth = 1
      for (const k of [-1, 1]) {
        const y = mid + k * amp * 0.055
        c.strokeStyle = '#8a8d8c'
        line(c, w / 2 - 2, y, w / 2 - 2, mid + k * amp * 1.12)
        line(c, w / 2 + 2, y, w / 2 + 2, mid + k * amp * 1.12)
        line(c, w / 2 - 5, y, w / 2 + 5, y)
        c.globalAlpha = 0.45
        c.beginPath()
        c.moveTo(w / 2 + 2, y)
        c.lineTo(w / 2 + 2 + amp * 0.055, y)
        c.arc(w / 2 + 2, y, amp * 0.055, 0, (k * Math.PI) / 2, k < 0)
        c.stroke()
        c.globalAlpha = 1
      }
      for (const layer of [0, 1, 2])
        for (const d of dots) {
          if (d[3] !== layer) continue
          const speed = [0.045, 0.068, 0.095][layer]
          d[0] = (d[0] + dt * speed * d[2]) % 1
          const x = pos(d[0]),
            yy = mid + amp * d[1] * width(x) * [0.82, 1, 1.1][layer]
          const fade = Math.min(1, 9 * x, 9 * (1 - x))
          c.globalAlpha = fade * [0.35, 0.7, 0.95][layer] * d[2]
          c.strokeStyle = layer === 2 ? '#fffcf0' : '#e8e3d2'
          c.lineWidth = [0.6, 0.85, 1.15][layer]
          c.beginPath()
          c.moveTo(w * x, yy)
          for (let i = 1; i <= 6; i++) {
            const l = pos(Math.max(0, d[0] - i * 0.0022 * d[2] * (1 + layer * 0.3)))
            c.lineTo(w * l, mid + amp * d[1] * width(l) * [0.82, 1, 1.1][layer])
          }
          c.stroke()
          c.fillStyle = '#fffcf0'
          c.beginPath()
          c.arc(w * x, yy, [0.55, 0.9, 1.45][layer], 0, 2 * Math.PI)
          c.fill()
        }
      c.globalAlpha = 1
      id = requestAnimationFrame(draw)
    }
    id = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(id)
  }, [])
  return <canvas className="passage" ref={ref} aria-hidden />
}
