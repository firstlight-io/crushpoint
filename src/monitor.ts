/**
 * Crushpoint Live — pure, deterministic, sensor-only crowd-safety monitor.
 *
 * Strictly separated from simulator internals:
 * - SensorBus.sample() reads only Snapshot.stats.tick, Snapshot.stats.flow[] and Snapshot.points
 *   (never Metrics.closed, Metrics.left, Metrics.peak, Metrics.current or Metrics.exposure).
 * - Monitor.update() consumes ONLY Readings (timestamp + sensor id -> numeric value).
 */

import { hz, type Snapshot } from './engine'
import { banks, depth, doorPoint, type Command, type Venue } from './venue'

// ---------------------------------------------------------------------------
// Fixed, documented detection thresholds (tuned ONLY on seeds 0-19)
// ---------------------------------------------------------------------------

/** Multiplicative density-sensor noise amplitude (±8%), deterministic per (seed, tick, sensor). */
export const DENSITY_NOISE_AMP = 0.08
/** Rolling window (seconds) for door beam counter people/min rate (6 samples = 5 s delta). */
export const COUNTER_WINDOW_S = 5

/** Minimum prior door flow (people/min) within the lookback window (>=2 people in 5 s, ignoring single stragglers). */
export const BLOCKED_PRIOR_FLOW_PPM = 20
/** Lookback window (seconds) in which the door must have carried >= BLOCKED_PRIOR_FLOW_PPM. */
export const BLOCKED_PRIOR_WINDOW_S = 15
/** Counter ceiling (people/min) indicating near-zero throughput at a potentially blocked exit. */
export const BLOCKED_LOW_FLOW_PPM = 2
/** Consecutive seconds at <= BLOCKED_LOW_FLOW_PPM required before raising a blocked-exit alert. */
export const BLOCKED_HOLD_S = 4
/** Minimum estimated remaining occupancy fraction of venue.n for a blocked-exit alert. */
export const BLOCKED_MIN_INSIDE_FRAC = 0.15
/** Minimum current flow (people/min) at some other exit confirming evacuation is still active. */
export const BLOCKED_OTHER_FLOW_PPM = 20
/** Maximum distance (m) from a door to associate an aisle-mouth density sensor with that door. */
export const BLOCKED_LOCAL_RADIUS_M = 8.0
/**
 * Minimum mean nearby density (people/m² at the door's approach box or an aisle mouth within 8 m)
 * over the 4 s counter-decay window immediately preceding zero flow. Separates an active blockage
 * (crowd still present while the 5 s counter decays) from a naturally emptied door sector (0.0).
 */
export const BLOCKED_MIN_DECAY_DENSITY = 0.25
/** Approach (or nearest neighbour) density (people/m²) that escalates a blocked alert from warning to critical. */
export const BLOCKED_CRITICAL_DENSITY = 2.5
/** Counter flow (people/min) needed to confirm an exit has cleared again. */
export const BLOCKED_CLEAR_FLOW_PPM = 10
/** Consecutive seconds at >= BLOCKED_CLEAR_FLOW_PPM required to clear a blocked alert. */
export const BLOCKED_CLEAR_HOLD_S = 3
/** Simulated seconds after dispatch before a steward reopens a blocked exit. */
export const STEWARD_DELAY_S = 15

/** Fruin Level-of-Service E threshold (people/m²) for crowd-pressure warning. */
export const CRUSH_WARN_DENSITY = 4.0
/** Consecutive seconds at >= CRUSH_WARN_DENSITY required to raise a crush warning. */
export const CRUSH_WARN_HOLD_S = 4
/** Fruin Level-of-Service F threshold (people/m²) for critical crowd pressure. */
export const CRUSH_CRIT_DENSITY = 5.5
/** Consecutive seconds at >= CRUSH_CRIT_DENSITY required to escalate to critical. */
export const CRUSH_CRIT_HOLD_S = 3
/** Density ceiling (people/m²) below which a crush alert begins clearing (hysteresis). */
export const CRUSH_CLEAR_DENSITY = 3.5
/** Consecutive seconds below CRUSH_CLEAR_DENSITY required to clear a crush alert. */
export const CRUSH_CLEAR_HOLD_S = 3

/** Window (seconds) for evaluating door flow share imbalance. */
export const IMBALANCE_WINDOW_S = 10
/** Share of total venue outflow above which a single door is considered overloaded. */
export const IMBALANCE_SHARE = 0.55
/** Minimum total venue outflow (people/min) over IMBALANCE_WINDOW_S to evaluate imbalance. */
export const IMBALANCE_MIN_TOTAL_PPM = 40
/** Approach density ceiling (people/m²) identifying an under-utilised alternative exit. */
export const IMBALANCE_UNDERUSED_DENSITY = 1.0

// ---------------------------------------------------------------------------
// Public interface (exact contract shared with UI and worker wiring)
// ---------------------------------------------------------------------------

export type Box = { x: number; y: number; w: number; h: number }
export type Sensor =
  | { id: string; kind: 'counter'; label: string; door: number; at: { x: number; y: number } }
  | { id: string; kind: 'density'; label: string; box: Box; door?: number; at: { x: number; y: number } }

export type Readings = { tick: number; t: number; values: Record<string, number> }

export type Level = 'info' | 'warning' | 'critical'
export type Action =
  | { kind: 'steward'; door: number; label: string; command: Command; delay: number }
  | { kind: 'announce'; label: string; command: Command }

export type Alert = {
  id: string
  kind: 'blocked' | 'crush' | 'imbalance'
  level: Level
  title: string
  evidence: string[]
  sensors: string[]
  since: number
  actions: Action[]
}

// ---------------------------------------------------------------------------
// Geometry helpers & deterministic sensor placement
// ---------------------------------------------------------------------------

function clamp(val: number, lo: number, hi: number): number {
  return val < lo ? lo : val > hi ? hi : val
}

function overlapArea(a: Box, b: Box): number {
  const ox = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x))
  const oy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  return ox * oy
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

/** Deterministic layout derived from venue geometry. Works for every preset. */
export function sensorLayout(v: Venue): Sensor[] {
  const sensors: Sensor[] = []

  // 1. Door beam counters (one per door at doorPoint)
  for (let d = 0; d < v.doors.length; d++) {
    const pt = doorPoint(v, v.doors[d])
    const name = `D${d + 1}`
    sensors.push({
      id: `C-${name}`,
      kind: 'counter',
      label: `${name} door counter`,
      door: d,
      at: { x: round2(pt.x), y: round2(pt.y) },
    })
  }

  // 2. Door approach density boxes (3 m along wall x 3 m into room, centred on door, clamped inside room)
  for (let d = 0; d < v.doors.length; d++) {
    const door = v.doors[d]
    const name = `D${d + 1}`
    const bw = Math.min(3, v.w)
    const bh = Math.min(3, v.h)
    let x: number
    let y: number
    if (door.side === 'S') {
      x = clamp(door.at - bw / 2, 0, v.w - bw)
      y = clamp(v.h - bh, 0, v.h - bh)
    } else if (door.side === 'N') {
      x = clamp(door.at - bw / 2, 0, v.w - bw)
      y = 0
    } else if (door.side === 'W') {
      x = 0
      y = clamp(door.at - bh / 2, 0, v.h - bh)
    } else {
      // 'E'
      x = clamp(v.w - bw, 0, v.w - bw)
      y = clamp(door.at - bh / 2, 0, v.h - bh)
    }
    const box: Box = { x: round2(x), y: round2(y), w: round2(bw), h: round2(bh) }
    sensors.push({
      id: `A-${name}`,
      kind: 'density',
      label: `${name} approach`,
      door: d,
      box,
      at: { x: round2(box.x + box.w / 2), y: round2(box.y + box.h / 2) },
    })
  }

  // 3. Aisle-mouth density boxes immediately below seat banks (2 m wide x 3 m deep), left to right
  const seatBanks = banks(v)
  if (seatBanks.length > 0) {
    const banksBottom = v.seats.y + v.seats.rows * depth
    const aisleXs: number[] = []
    // Left outer aisle
    aisleXs.push(seatBanks[0].x / 2)
    // Interior aisles between adjacent banks
    for (let i = 0; i < seatBanks.length - 1; i++) {
      const leftEdge = seatBanks[i].x + seatBanks[i].w
      const rightEdge = seatBanks[i + 1].x
      aisleXs.push((leftEdge + rightEdge) / 2)
    }
    // Right outer aisle
    const last = seatBanks[seatBanks.length - 1]
    aisleXs.push((last.x + last.w + v.w) / 2)

    const bw = 2
    // Keep the sampling footprint entirely within the available aisle.
    const bh = Math.min(3, Math.floor((v.h - round2(banksBottom)) * 100 + 1e-6) / 100)
    let aisleNum = 0
    for (const cx of aisleXs) {
      if (banksBottom < 0 || bh <= 0) continue
      const bx = clamp(cx - bw / 2, 0, Math.max(0, v.w - bw))
      if (bx + bw > v.w + 1e-6) continue
      const box: Box = { x: round2(bx), y: round2(banksBottom), w: bw, h: bh }
      const area = box.w * box.h

      // Skip if >50% overlaps any fixture in v.objects
      let maxFixtureOverlap = 0
      for (const obj of v.objects) {
        const ov = overlapArea(box, obj)
        if (ov > maxFixtureOverlap) maxFixtureOverlap = ov
      }
      if (maxFixtureOverlap > area * 0.5) continue

      aisleNum++
      sensors.push({
        id: `S-${aisleNum}`,
        kind: 'density',
        label: `Aisle ${aisleNum} mouth`,
        box,
        at: { x: round2(box.x + box.w / 2), y: round2(box.y + box.h / 2) },
      })
    }
  }

  return sensors
}

// ---------------------------------------------------------------------------
// Deterministic sensor sampling (SensorBus)
// ---------------------------------------------------------------------------

/** Deterministic hash mapping (seed, tick, sensorIndex) -> u in [-1, 1]. No Math.random. */
function seededNoiseUnit(seed: number, tick: number, sensorIndex: number): number {
  let h =
    (Math.imul(seed | 0, 0x9e3779b1) ^
      Math.imul(tick | 0, 0x85ebca6b) ^
      Math.imul((sensorIndex + 1) | 0, 0xc2b2ae35)) >>>
    0
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0
  h = (h ^ (h >>> 15)) >>> 0
  return (h / 0xffffffff) * 2 - 1
}

type CounterSample = { t: number; count: number }

export class SensorBus {
  private readonly layout: Sensor[]
  private readonly seed: number
  // Pre-extracted flat arrays for fast <1 ms sampling at 2,000 people
  private readonly counterIdx: number[] = []
  private readonly counterDoor: number[] = []
  private readonly counterId: string[] = []
  private readonly densityIdx: number[] = []
  private readonly densityId: string[] = []
  private readonly boxX0: Float64Array
  private readonly boxX1: Float64Array
  private readonly boxY0: Float64Array
  private readonly boxY1: Float64Array
  private readonly boxInvArea: Float64Array
  private readonly counts: Int32Array
  private lastSec = -1
  private ring: CounterSample[][] = []

  constructor(layout: Sensor[], _venue: Venue, seed: number) {
    this.layout = layout
    this.seed = seed | 0

    const dBoxes: Box[] = []
    for (let i = 0; i < layout.length; i++) {
      const s = layout[i]
      if (s.kind === 'counter') {
        this.counterIdx.push(i)
        this.counterDoor.push(s.door)
        this.counterId.push(s.id)
      } else {
        this.densityIdx.push(i)
        this.densityId.push(s.id)
        dBoxes.push(s.box)
      }
    }

    const m = dBoxes.length
    this.boxX0 = new Float64Array(m)
    this.boxX1 = new Float64Array(m)
    this.boxY0 = new Float64Array(m)
    this.boxY1 = new Float64Array(m)
    this.boxInvArea = new Float64Array(m)
    this.counts = new Int32Array(m)
    for (let i = 0; i < m; i++) {
      const b = dBoxes[i]
      this.boxX0[i] = b.x
      this.boxX1[i] = b.x + b.w
      this.boxY0[i] = b.y
      this.boxY1[i] = b.y + b.h
      this.boxInvArea[i] = b.w * b.h > 0 ? 1 / (b.w * b.h) : 0
    }
    this.reset()
  }

  reset(): void {
    this.lastSec = -1
    this.ring = this.counterDoor.map(() => [])
  }

  /**
   * Returns readings once per whole simulated second (when stats.tick crosses into a new second
   * since the last sample), else null. Never mutates s.
   */
  sample(s: Snapshot): Readings | null {
    const tick = s.stats.tick
    const sec = Math.floor(tick / hz)
    if (sec <= this.lastSec) return null
    this.lastSec = sec
    const t = tick / hz
    const values: Record<string, number> = {}

    // 1. Door beam counters (exact beam counts, no noise; people/min over last 5 s)
    const flow = s.stats.flow
    for (let i = 0; i < this.counterDoor.length; i++) {
      const door = this.counterDoor[i]
      const curCount = flow[door] ?? 0
      const buf = this.ring[i]
      buf.push({ t, count: curCount })
      while (buf.length && t - buf[0].t > COUNTER_WINDOW_S) buf.shift()

      let rate = 0
      if (buf.length >= 2) {
        const oldest = buf[0]
        const dtSec = t - oldest.t
        if (dtSec > 0) {
          rate = ((curCount - oldest.count) / dtSec) * 60
        }
      }
      values[this.counterId[i]] = Math.max(0, Math.round(rate * 10) / 10)
    }

    // 2. Density boxes (people inside box / box area, with deterministic ±8% noise)
    const m = this.densityId.length
    this.counts.fill(0)
    const pts = s.points
    const len = pts.length
    const x0 = this.boxX0
    const x1 = this.boxX1
    const y0 = this.boxY0
    const y1 = this.boxY1
    const counts = this.counts

    for (let p = 0; p < len; p += 5) {
      const px = pts[p]
      if (px < 0) continue
      const py = pts[p + 1]
      for (let b = 0; b < m; b++) {
        if (px >= x0[b] && px <= x1[b] && py >= y0[b] && py <= y1[b]) {
          counts[b]++
        }
      }
    }

    for (let b = 0; b < m; b++) {
      const raw = counts[b] * this.boxInvArea[b]
      const u = seededNoiseUnit(this.seed, tick, this.densityIdx[b])
      const noisy = raw * (1 + DENSITY_NOISE_AMP * u)
      values[this.densityId[b]] = Math.max(0, Math.round(noisy * 10) / 10)
    }

    return { tick, t, values }
  }
}

// ---------------------------------------------------------------------------
// Sensor-only safety monitor (Monitor)
// ---------------------------------------------------------------------------

type CounterSensor = Extract<Sensor, { kind: 'counter' }>
type DensitySensor = Extract<Sensor, { kind: 'density' }>

function announceAction(): Action {
  return {
    kind: 'announce',
    label: 'Announce: use your nearest exit',
    command: { bias: false },
  }
}

function stewardAction(door: number): Action {
  return {
    kind: 'steward',
    door,
    label: `Send steward to clear D${door + 1}`,
    command: { door, closed: false },
    delay: STEWARD_DELAY_S,
  }
}

const LEVEL_RANK: Record<Level, number> = { critical: 0, warning: 1, info: 2 }

export class Monitor {
  private readonly counters: CounterSensor[]
  private readonly densities: DensitySensor[]
  private readonly capacity: number
  private readonly approachByDoor: Map<number, DensitySensor>
  private readonly localDensityByDoor: Map<number, DensitySensor[]>
  private readonly nearestNeighbourDensity: Map<number, DensitySensor>

  // Per-door state
  private counterHistory: { t: number; v: number }[][] = []
  private localDensityHistory: { t: number; d: number }[][] = []
  private decayLocalDensity: number[] = []
  private everFlowed: boolean[] = []
  private lowStreak: number[] = []
  private clearStreak: number[] = []
  private peakBeforeDrop: number[] = []
  private blockedSince: (number | null)[] = []
  private anyDensityObserved = false

  // Per-density-sensor state
  private warnStreak: number[] = []
  private critStreak: number[] = []
  private crushClearStreak: number[] = []
  private crushSince: (number | null)[] = []
  private crushLevel: (Level | null)[] = []

  // Imbalance state
  private imbalanceSince: Map<number, number> = new Map()
  private priorImbalance?: Alert
  private quietSeconds = 0

  // Estimated cumulative exits reconstructed purely from counter readings:
  // Each reading reports a 5-second rolling people/min rate; integrating rate * dt / 60
  // over 1-second steps recovers total people exited (each person contributes +12 ppm for 5 s -> 5*(12/60) = 1.0).
  private estimatedExited = 0
  private lastT: number | null = null

  /** Uses the venue only for door count, door widths and capacity n; never for state. */
  constructor(layout: Sensor[], venue: Venue) {
    this.capacity = venue.n
    this.counters = layout
      .filter((s): s is CounterSensor => s.kind === 'counter')
      .sort((a, b) => a.door - b.door)
    this.densities = layout.filter((s): s is DensitySensor => s.kind === 'density')

    this.approachByDoor = new Map()
    for (const ds of this.densities) {
      if (ds.door !== undefined) this.approachByDoor.set(ds.door, ds)
    }

    // Local density sensors per door: own approach box + nearest aisle-mouth sensor(s)
    // (purely geometric from layout) to separate an active blockage from a sector that naturally emptied.
    this.localDensityByDoor = new Map()
    this.nearestNeighbourDensity = new Map()
    const aisleSensors = this.densities.filter((ds) => ds.door === undefined)
    for (const c of this.counters) {
      const local: DensitySensor[] = []
      const app = this.approachByDoor.get(c.door)
      if (app) local.push(app)

      let best: DensitySensor | undefined
      let bestDist = Infinity
      for (const ds of this.densities) {
        if (ds.door === c.door) continue
        const d2 = (ds.at.x - c.at.x) ** 2 + (ds.at.y - c.at.y) ** 2
        if (d2 < bestDist) {
          bestDist = d2
          best = ds
        }
      }
      if (best) this.nearestNeighbourDensity.set(c.door, best)

      if (aisleSensors.length > 0) {
        // Attach only genuinely nearby aisle-mouth sensors (within BLOCKED_LOCAL_RADIUS_M)
        for (const ds of aisleSensors) {
          const dist = Math.hypot(ds.at.x - c.at.x, ds.at.y - c.at.y)
          if (dist <= BLOCKED_LOCAL_RADIUS_M) local.push(ds)
        }
      }
      this.localDensityByDoor.set(c.door, local)
    }

    this.reset()
  }

  reset(): void {
    const dc = this.counters.length
    this.counterHistory = Array.from({ length: dc }, () => [])
    this.localDensityHistory = Array.from({ length: dc }, () => [])
    this.decayLocalDensity = Array(dc).fill(0)
    this.everFlowed = Array(dc).fill(false)
    this.lowStreak = Array(dc).fill(0)
    this.clearStreak = Array(dc).fill(0)
    this.peakBeforeDrop = Array(dc).fill(0)
    this.blockedSince = Array(dc).fill(null)
    this.anyDensityObserved = false

    const m = this.densities.length
    this.warnStreak = Array(m).fill(0)
    this.critStreak = Array(m).fill(0)
    this.crushClearStreak = Array(m).fill(0)
    this.crushSince = Array(m).fill(null)
    this.crushLevel = Array(m).fill(null)

    this.imbalanceSince = new Map()
    this.priorImbalance = undefined
    this.quietSeconds = 0
    this.estimatedExited = 0
    this.lastT = null
  }

  /** Active alerts after this reading. An alert keeps the same id while its condition holds. */
  update(r: Readings): Alert[] {
    const t = r.t
    const dt = this.lastT === null ? 1 : Math.max(0, Math.min(5, t - this.lastT))
    if (this.lastT !== null && t - this.lastT > 1) {
      // A gap cannot prove a sustained condition. LiveSession always provides 1 Hz data.
      for (const streak of [this.lowStreak, this.clearStreak, this.warnStreak, this.critStreak, this.crushClearStreak]) streak.fill(0)
      this.quietSeconds = 0
      this.priorImbalance = undefined
    }
    this.lastT = t

    const vals = r.values
    const dc = this.counters.length
    const curFlows: number[] = new Array(dc)

    // 1. Update counter histories and integrate estimated cumulative exits
    for (let i = 0; i < dc; i++) {
      const c = this.counters[i]
      const v = vals[c.id] ?? 0
      curFlows[i] = v
      if (v >= BLOCKED_PRIOR_FLOW_PPM) this.everFlowed[i] = true
      this.estimatedExited += (v * dt) / 60

      const hist = this.counterHistory[i]
      hist.push({ t, v })
      const cutoff = t - Math.max(BLOCKED_PRIOR_WINDOW_S, IMBALANCE_WINDOW_S) - 1
      while (hist.length > 0 && hist[0].t < cutoff) hist.shift()
    }

    // Track whether density sensors are populated in the incoming Readings stream
    for (let i = 0; i < this.densities.length; i++) {
      if ((vals[this.densities[i].id] ?? 0) > 0) {
        this.anyDensityObserved = true
        break
      }
    }

    const estInside = Math.max(0, Math.round(this.capacity - this.estimatedExited))
    this.quietSeconds = estInside === 0 && curFlows.every(rate => rate === 0) ? this.quietSeconds + 1 : 0
    const alerts: Alert[] = []

    // 2. Blocked-exit rule
    for (let i = 0; i < dc; i++) {
      const c = this.counters[i]
      const door = c.door
      const v = curFlows[i]
      const hist = this.counterHistory[i]

      // Compute current nearby density (approach box + aisle mouths within BLOCKED_LOCAL_RADIUS_M)
      const localSensors = this.localDensityByDoor.get(door) ?? []
      let curNearbyDensity = 0
      for (const ls of localSensors) {
        const dv = vals[ls.id] ?? 0
        if (dv > curNearbyDensity) curNearbyDensity = dv
      }
      const dHist = this.localDensityHistory[i]

      if (v <= BLOCKED_LOW_FLOW_PPM) {
        this.lowStreak[i]++
        this.clearStreak[i] = 0
        // On the exact second flow first reaches <= BLOCKED_LOW_FLOW_PPM, snapshot mean nearby density
        // over the preceding 4 s counter-decay window [t - 4, t - 1].
        if (this.lowStreak[i] === 1) {
          let sum = 0
          let cnt = 0
          for (let k = 0; k < dHist.length; k++) {
            if (dHist[k].t >= t - 4 && dHist[k].t < t) {
              sum += dHist[k].d
              cnt++
            }
          }
          this.decayLocalDensity[i] = cnt > 0 ? sum / cnt : curNearbyDensity
        }
      } else {
        this.lowStreak[i] = 0
        this.decayLocalDensity[i] = 0
        if (v >= BLOCKED_CLEAR_FLOW_PPM) {
          this.clearStreak[i]++
        } else {
          this.clearStreak[i] = 0
        }
      }

      dHist.push({ t, d: curNearbyDensity })
      while (dHist.length > 0 && dHist[0].t < t - COUNTER_WINDOW_S - BLOCKED_HOLD_S) dHist.shift()

      // Max flow carried in the previous BLOCKED_PRIOR_WINDOW_S seconds
      let priorPeak = 0
      const lookbackStart = t - BLOCKED_PRIOR_WINDOW_S
      for (let k = 0; k < hist.length; k++) {
        if (hist[k].t >= lookbackStart && hist[k].v > priorPeak) {
          priorPeak = hist[k].v
        }
      }

      // Check whether any other door is actively flowing >= BLOCKED_OTHER_FLOW_PPM
      const activeOthers: { name: string; flow: number }[] = []
      for (let j = 0; j < dc; j++) {
        if (j === i) continue
        if (curFlows[j] >= BLOCKED_OTHER_FLOW_PPM) {
          activeOthers.push({ name: `D${this.counters[j].door + 1}`, flow: curFlows[j] })
        }
      }

      const hasLocalCrowd = !this.anyDensityObserved || this.decayLocalDensity[i] >= BLOCKED_MIN_DECAY_DENSITY

      const wasBlocked = this.blockedSince[i] !== null
      if (!wasBlocked) {
        if (
          priorPeak >= BLOCKED_PRIOR_FLOW_PPM &&
          this.lowStreak[i] >= BLOCKED_HOLD_S &&
          estInside >= this.capacity * BLOCKED_MIN_INSIDE_FRAC &&
          activeOthers.length > 0 &&
          hasLocalCrowd
        ) {
          this.blockedSince[i] = t
          this.peakBeforeDrop[i] = priorPeak
        }
      } else if (this.clearStreak[i] >= BLOCKED_CLEAR_HOLD_S || this.quietSeconds >= COUNTER_WINDOW_S) {
        this.blockedSince[i] = null
        this.peakBeforeDrop[i] = 0
      }

      const since = this.blockedSince[i]
      if (since !== null) {
        const approach = this.approachByDoor.get(door)
        const neighbour = this.nearestNeighbourDensity.get(door)
        const appDensity = approach ? (vals[approach.id] ?? 0) : 0
        const nbDensity = neighbour ? (vals[neighbour.id] ?? 0) : 0
        const maxLocalDensity = Math.max(appDensity, nbDensity)
        const level: Level = maxLocalDensity >= BLOCKED_CRITICAL_DENSITY ? 'critical' : 'warning'

        const name = `D${door + 1}`
        const peakTxt = Math.round(this.peakBeforeDrop[i] || priorPeak)
        const lowDur = this.lowStreak[i]
        const evidence: string[] = [
          v > BLOCKED_LOW_FLOW_PPM
            ? `Flow resumed at ${Math.round(v)} people/min. Checking for sustained recovery.`
            : `${name} fell from ${peakTxt} to ${Math.round(v)} people/min. Low flow for ${lowDur} s.`,
        ]
        if (activeOthers.length > 0) {
          const flows = activeOthers.map(o => o.name + ' ' + Math.round(o.flow)).join(' · ')
          evidence.push('Other counters (people/min) · ' + flows)
        }
        evidence.push(`About ${estInside} people still inside.`)
        if (maxLocalDensity >= BLOCKED_CRITICAL_DENSITY) {
          evidence.push(`Nearby crowd density reached ${maxLocalDensity.toFixed(1)} people/m².`)
        }

        const triggerSensors = [c.id]
        if (approach) triggerSensors.push(approach.id)
        if (neighbour && nbDensity >= BLOCKED_CRITICAL_DENSITY) triggerSensors.push(neighbour.id)

        alerts.push({
          id: `blocked-${name}`,
          kind: 'blocked',
          level,
          title: `Exit ${name} likely blocked`,
          evidence,
          sensors: triggerSensors,
          since,
          actions: [stewardAction(door), announceAction()],
        })
      }
    }

    // 3. Crush-risk rule (Fruin LoS E / F)
    for (let i = 0; i < this.densities.length; i++) {
      const ds = this.densities[i]
      const val = vals[ds.id] ?? 0

      if (val >= CRUSH_WARN_DENSITY) {
        this.warnStreak[i]++
      } else {
        this.warnStreak[i] = 0
      }

      if (val >= CRUSH_CRIT_DENSITY) {
        this.critStreak[i]++
      } else {
        this.critStreak[i] = 0
      }

      if (val < CRUSH_CLEAR_DENSITY) {
        this.crushClearStreak[i]++
      } else {
        this.crushClearStreak[i] = 0
      }

      if (this.crushSince[i] === null) {
        if (this.warnStreak[i] >= CRUSH_WARN_HOLD_S) {
          this.crushSince[i] = t
          this.crushLevel[i] = this.critStreak[i] >= CRUSH_CRIT_HOLD_S ? 'critical' : 'warning'
        }
      } else {
        if (this.crushClearStreak[i] >= CRUSH_CLEAR_HOLD_S) {
          this.crushSince[i] = null
          this.crushLevel[i] = null
        } else if (this.critStreak[i] >= CRUSH_CRIT_HOLD_S) {
          this.crushLevel[i] = 'critical'
        } else if (val < CRUSH_CRIT_DENSITY) {
          this.crushLevel[i] = 'warning'
        }
      }

      const since = this.crushSince[i]
      const level = this.crushLevel[i]
      if (since !== null && level !== null) {
        const isCrit = level === 'critical'
        const los = isCrit ? 'Fruin LoS F' : 'Fruin LoS E'
        const dur = Math.max(CRUSH_WARN_HOLD_S, Math.round(t - since) + CRUSH_WARN_HOLD_S)
        alerts.push({
          id: `crush-${ds.id}`,
          kind: 'crush',
          level,
          title: `Crowd pressure at ${ds.label}`,
          evidence: [
            `${ds.label} (${ds.id}) reads ${val.toFixed(1)} people/m² (${los}).`,
            val < CRUSH_WARN_DENSITY
              ? 'Below the warning threshold. Checking for sustained recovery.'
              : `Elevated density first observed ${dur} s ago (threshold ${CRUSH_WARN_DENSITY.toFixed(1)} people/m²).`,
          ],
          sensors: [ds.id],
          since,
          actions: [announceAction()],
        })
      }
    }

    // 4. Exit flow imbalance rule (over last IMBALANCE_WINDOW_S seconds)
    const meanFlows = new Array<number>(dc).fill(0)
    let totalMeanFlow = 0
    const imbStart = t - IMBALANCE_WINDOW_S
    for (let i = 0; i < dc; i++) {
      const hist = this.counterHistory[i]
      let sum = 0
      let cnt = 0
      for (let k = 0; k < hist.length; k++) {
        if (hist[k].t > imbStart) {
          sum += hist[k].v
          cnt++
        }
      }
      meanFlows[i] = cnt > 0 ? sum / cnt : 0
      totalMeanFlow += meanFlows[i]
    }

    let activeImbalanceDoor: number | null = null
    if (totalMeanFlow >= IMBALANCE_MIN_TOTAL_PPM && dc >= 2) {
      let maxIdx = 0
      for (let i = 1; i < dc; i++) {
        if (meanFlows[i] > meanFlows[maxIdx]) maxIdx = i
      }
      const share = meanFlows[maxIdx] / totalMeanFlow
      if (share > IMBALANCE_SHARE) {
        // Look for an open-looking alternative door (flowed before & not currently blocked) with low approach density
        const underused: { door: number; sensorId: string; density: number }[] = []
        for (let j = 0; j < dc; j++) {
          if (j === maxIdx) continue
          if (!this.everFlowed[j] || this.blockedSince[j] !== null) continue
          const app = this.approachByDoor.get(this.counters[j].door)
          if (!app) continue
          const dVal = vals[app.id] ?? 0
          if (dVal < IMBALANCE_UNDERUSED_DENSITY) {
            underused.push({ door: this.counters[j].door, sensorId: app.id, density: dVal })
          }
        }

        if (underused.length > 0) {
          const domDoor = this.counters[maxIdx].door
          activeImbalanceDoor = domDoor
          if (!this.imbalanceSince.has(domDoor)) {
            this.imbalanceSince.set(domDoor, t)
          }
          const since = this.imbalanceSince.get(domDoor)!
          const domName = `D${domDoor + 1}`
          const pct = Math.round(share * 100)
          const altNames = underused.map((u) => `D${u.door + 1}`).join(', ')
          const minAlt = underused.reduce((a, b) => (a.density <= b.density ? a : b))

          alerts.push({
            id: `imbalance-${domName}`,
            kind: 'imbalance',
            level: 'info',
            title: `Exit flow imbalance at ${domName}`,
            evidence: [
              `${domName} carried ${pct}% of total outflow (${Math.round(meanFlows[maxIdx])} of ${Math.round(totalMeanFlow)} people/min) over the last ${IMBALANCE_WINDOW_S} s.`,
              `Alternative exit ${altNames} open with low approach density (${minAlt.density.toFixed(1)} people/m²).`,
            ],
            sensors: [this.counters[maxIdx].id, ...underused.map((u) => u.sensorId)],
            since,
            actions: [announceAction()],
          })
        }
      }
    }
    // Bridge one noisy sample without repeating the old measurement as current.
    const imbalance = alerts.find(a => a.kind === 'imbalance')
    if (!imbalance && this.priorImbalance && totalMeanFlow >= IMBALANCE_MIN_TOTAL_PPM && estInside > 0) {
      alerts.push({ ...this.priorImbalance, evidence: ['Flow is balancing. Checking the next reading.'], actions: [] })
      this.priorImbalance = undefined
      activeImbalanceDoor = this.imbalanceSince.keys().next().value ?? null
    } else this.priorImbalance = imbalance
    // Clear stale imbalance timers
    for (const d of [...this.imbalanceSince.keys()]) {
      if (d !== activeImbalanceDoor) this.imbalanceSince.delete(d)
    }

    alerts.sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || a.since - b.since || a.id.localeCompare(b.id))
    return alerts
  }
}
