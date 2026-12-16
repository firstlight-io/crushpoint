import {
  banks,
  contains,
  depth,
  doorPoint,
  hash,
  invalid,
  pitch,
  random,
  threshold,
  version,
  type Scenario,
  type SimEvent,
  type Command,
} from './venue'
import { Navigation } from './navigation'
export const hz = 20,
  dt = 1 / hz
export const speedFactor = (density: number) =>
  density <= 0 ? 1 : Math.max(0.2, 1 - Math.exp(-1.91 * (1 / density - 1 / 5.4)))
export type Metrics = {
  tick: number
  left: number
  peak: number
  current: number
  exposure: number
  t95: number | null
  end: number | null
  flow: number[]
  trapped: number
  closed: boolean[]
  bias: boolean
}
// Optional accumulated exposure field (person-seconds per 0.5 m cell) for live views.
export type Snapshot = { stats: Metrics; points: Float32Array; exposure?: Float32Array }
// Internal only. A checkpoint is valid for the same initialized scenario and ordered log.
export type Checkpoint = Snapshot & { rows:Float32Array; routes:Int16Array; applied:number; fields?: Fields }
// Spatial measurements on a fixed grid anchored at the top-left wall corner.
// exposure: person-seconds at or above the threshold, attributed to the cell
// containing each person. occupancy: person-seconds present. peak: highest
// local density observed in the cell. All three sum or reduce the same
// per-person values that produce the scalar metrics.
export const cellSize = 0.5
export type Fields = { cols: number; rows: number; exposure: Float32Array; occupancy: Float32Array; peak: Float32Array }
export const fieldShape = (w: number, h: number) => ({ cols: Math.ceil(w / cellSize), rows: Math.ceil(h / cellSize) })
export function emptyFields(w: number, h: number): Fields {
  const { cols, rows } = fieldShape(w, h)
  return { cols, rows, exposure: new Float32Array(cols * rows), occupancy: new Float32Array(cols * rows), peak: new Float32Array(cols * rows) }
}
export const copyFields = (f: Fields): Fields => ({ ...f, exposure: f.exposure.slice(), occupancy: f.occupancy.slice(), peak: f.peak.slice() })
export interface CrowdEngine {
  initialize(s: Scenario): void
  step(ticks: number): void
  apply(c: Command): SimEvent
  snapshot(): Snapshot
  metrics(): Metrics
  stateHash(): string
}
export class Engine implements CrowdEngine {
  tick = 0
  left = 0
  peak = 0
  current = 0
  exposure = 0
  trapped = 0
  t95: number | null = null
  end: number | null = null
  bias = true
  events: SimEvent[] = []
  nav!: Navigation
  targets!: { x: number; y: number }[]
  closed: boolean[] = []
  flow: number[] = []
  queues: number[] = []
  x!: Float32Array
  y!: Float32Array
  vx!: Float32Array
  vy!: Float32Array
  radius!: Float32Array
  speed!: Float32Array
  delay!: Int16Array
  familiar!: Float32Array
  rowEnd!: Float32Array
  dest!: Int16Array
  density!: Float32Array
  // Cell-sorted neighbor index, rebuilt every tick. Within a cell, people are
  // stored in descending index order, the same visiting order as the original
  // linked list, so every floating-point sum is accumulated identically.
  start!: Int32Array
  fill!: Int32Array
  order!: Int32Array
  sx!: Float32Array
  sy!: Float32Array
  home!: Int32Array
  stride = 0
  fields!: Fields
  familiarity = 8
  constructor(public scenario: Scenario) {
    this.initialize(scenario)
  }
  initialize(s: Scenario) {
    const v = s.venue,
      err = invalid(v)
    if (err) throw Error(err)
    if (!Number.isSafeInteger(s.seed) || typeof s.bias !== 'boolean')
      throw Error('Invalid simulation parameters.')
    const p = s.params ?? {}
    for (const k of ['speed', 'delay', 'familiarity'] as const)
      if (p[k] !== undefined && !(Number.isFinite(p[k]) && p[k]! >= 0.25 && p[k]! <= 4))
        throw Error('Behavior multipliers must be between 0.25 and 4.')
    this.scenario = s
    this.familiarity = 8 * (p.familiarity ?? 1)
    this.fields = emptyFields(v.w, v.h)
    this.nav = new Navigation(v)
    this.tick = this.peak = this.current = this.exposure = this.trapped = 0
    this.t95 = this.end = null
    this.events = []
    this.bias = s.bias
    this.closed = v.doors.map(() => false)
    this.flow = v.doors.map(() => 0)
    this.queues = [...this.flow]
    this.targets = v.doors.map((d) => doorPoint(v, d))
    const n = (this.left = v.n),
      f = () => new Float32Array(n),
      j = random(s.seed),
      rng = random(s.seed ^ 0x369dea0f)
    this.x = f()
    this.y = f()
    this.vx = f()
    this.vy = f()
    this.radius = f()
    this.speed = f()
    this.familiar = f()
    this.rowEnd = f()
    this.density = f()
    this.dest = new Int16Array(n).fill(-1)
    this.delay = new Int16Array(n)
    this.stride = Math.ceil(v.w / 0.8) + 2
    const cells = this.stride * (Math.ceil(v.h / 0.8) + 2)
    this.start = new Int32Array(cells + 1)
    this.fill = new Int32Array(cells)
    this.order = new Int32Array(n)
    this.sx = new Float32Array(n)
    this.sy = new Float32Array(n)
    this.home = new Int32Array(n)
    const slots: number[][] = [],
      seat = v.seats
    if (seat.banks) {
      for (const b of banks(v))
        for (let r = 0; r < seat.rows; r++)
          for (let c = 0; c < seat.cols; c++) {
            const x = b.x + (c + 0.5) * pitch,
              y = b.y + (r + 0.5) * depth
            slots.push([
              x,
              y,
              c + 0.5 < seat.cols / 2 || (c + 0.5 === seat.cols / 2 && r % 2) ? b.x - 0.43 : b.x + b.w + 0.43,
            ])
          }
    } else {
      for (let y = 0.4; y < v.h - 0.25; y += 0.52)
        for (let x = 0.4; x < v.w - 0.25; x += 0.52) {
          if (!v.objects.some((b) => contains(b, x, y, 0.28)) && this.nav.index(x, y) >= 0)
            slots.push([x, y, 0])
        }
    }
    if (slots.length < n) throw Error('Insufficient clear floor area for this crowd.')
    for (let i = 0; i < n; i++) {
      const k = i + Math.floor(rng() * (slots.length - i))
      ;[slots[i], slots[k]] = [slots[k], slots[i]]
      const [x, y, row] = slots[i]
      this.x[i] = x
      this.y[i] = y
      this.rowEnd[i] = row
      this.speed[i] = p.speed === undefined ? 1.06 + 0.57 * j() : (1.06 + 0.57 * j()) * p.speed
      this.radius[i] = 0.174 + 0.039 * j()
      this.delay[i] = Math.floor(p.delay === undefined ? 4 + 78 * j() : (4 + 78 * j()) * p.delay)
      this.familiar[i] = j()
      const tile = this.nav.index(row || x, y)
      if (!this.nav.fields.some((field) => isFinite(field.distance[tile])))
        throw Error('Some starting positions have no route to an exit.')
    }
    this.retarget(true)
  }
  apply(cmd: Command) {
    if ('door' in cmd) {
      if (
        !Number.isInteger(cmd.door) ||
        cmd.door < 0 ||
        cmd.door >= this.closed.length ||
        typeof cmd.closed !== 'boolean'
      )
        throw Error('Unknown exit.')
      this.closed[cmd.door] = cmd.closed
    } else if (typeof cmd.bias === 'boolean') this.bias = cmd.bias
    else throw Error('Unknown command.')
    const e = { ...cmd, tick: this.tick }
    this.events.push(e)
    this.retarget(true)
    return e
  }
  retarget(force = false) {
    const { x, y, dest, nav, closed, queues } = this
    queues.fill(0)
    for (let i = 0; i < x.length; i++)
      if (dest[i] >= 0) {
        const p = this.targets[dest[i]]
        if ((x[i] - p.x) ** 2 + (y[i] - p.y) ** 2 < 16) queues[dest[i]]++
      }
    let trapped = 0
    for (let i = 0; i < x.length; i++) {
      if (x[i] < 0) continue
      if (force || dest[i] < 0 || (i + this.tick) % 24 === 0) {
        const tile = nav.index(this.rowEnd[i] || x[i], y[i])
        let best = Infinity,
          id = -1
        for (let d = 0; d < closed.length; d++)
          if (!closed[d]) {
            const f = nav.fields[d],
              cost =
                f.distance[tile] / this.speed[i] +
                queues[d] / (1.65 * f.door.width) -
                (d === 0 && this.bias ? this.familiar[i] * this.familiarity : 0) -
                (d === dest[i] ? 2.7 : 0)
            if (cost < best) {
              best = cost
              id = d
            }
          }
        dest[i] = id
      }
      if (dest[i] < 0) trapped++
    }
    this.trapped = trapped
  }
  step(ticks: number) {
    if (!Number.isInteger(ticks) || ticks < 0) throw Error('Use a nonnegative tick count.')
    for (let t = 0; t < ticks; t++) {
      if (!this.left) {
        this.tick += ticks - t
        return
      }
      this.advance()
    }
  }
  private advance() {
    const { nav, x, y, vx, vy, stride, rowEnd, dest, radius, start, fill, order, sx, sy, home } = this,
      v = nav.v,
      n = x.length
    this.retarget()
    // Counting sort of active people into 0.8 m cells.
    start.fill(0)
    for (let i = 0; i < n; i++)
      if (x[i] >= 0) {
        const k = (1 + Math.floor(y[i] / 0.8)) * stride + 1 + Math.floor(x[i] / 0.8)
        home[i] = k
        start[k + 1]++
      }
    for (let k = 1; k < start.length; k++) start[k] += start[k - 1]
    fill.set(start.subarray(0, fill.length))
    for (let i = n - 1; i >= 0; i--)
      if (x[i] >= 0) {
        const p = fill[home[i]]++
        order[p] = i
        sx[p] = x[i]
        sy[p] = y[i]
      }
    let high = 0,
      exposed = 0
    const { exposure: fe, occupancy: fo, peak: fp, cols: fc } = this.fields
    // Evaluate velocities from a single frozen set of positions.
    for (let i = 0; i < n; i++) {
      const a = x[i],
        b = y[i]
      if (a < 0) continue
      const k = home[i]
      let px = 0,
        py = 0,
        count = 0,
        headway = Infinity
      const direction = Math.sign(rowEnd[i] - a)
      for (let r = k - stride; r <= k + stride; r += stride) {
        // The three cells r-1, r, r+1 are contiguous in the sorted arrays.
        for (let q = start[r - 1], last = start[r + 2]; q < last; q++) {
            const j = order[q],
              dx = a - sx[q],
              dy = b - sy[q],
              sq = dx * dx + dy * dy
            if (sq > 0.64 || j === i) continue
            count++
            if (rowEnd[i] && dx * direction < 0 && Math.abs(dy) < 0.43) {
              const clearance = radius[i] + radius[j] + 0.055
              if (Math.abs(dy) < clearance)
                headway = Math.min(headway, Math.abs(dx) - Math.sqrt(clearance * clearance - dy * dy))
            }
            if (sq < 0.29) {
              const len = Math.sqrt(sq) || 0.0001,
                overlap = radius[i] + radius[j] + 0.09 - len
              if (overlap > 0) {
                const push = (overlap * (overlap > 0.08 ? 14 : 4)) / len
                px += dx * push
                py += dy * push
              }
            }
          }
        }
      const rho = (count + 1) / (Math.PI * 0.64)
      this.density[i] = rho
      high = Math.max(high, rho)
      const cell = Math.floor(b / cellSize) * fc + Math.floor(a / cellSize)
      fo[cell] += dt
      if (rho > fp[cell]) fp[cell] = rho
      if (rho >= threshold) {
        exposed++
        fe[cell] += dt
      }
      const id = dest[i]
      if (this.tick < this.delay[i] || id < 0) {
        vx[i] = vy[i] = 0
        continue
      }
      let dx = 0,
        dy = 0
      if (rowEnd[i]) {
        dx = rowEnd[i] - a
        py = 0
        px = 0
      } else {
        const field = nav.fields[id],
          start = nav.index(a, b)
        let tile = start
        for (let l = 0; l < 3 && tile >= 0; l++) tile = field.next[tile]
        if (tile < 0) {
          dest[i] = -1
          vx[i] = vy[i] = 0
          continue
        }
        if (field.next[tile] === tile) {
          const p = this.targets[id],
            w = field.door.width / 2 - 0.24
          dx = p.x - a
          dy = p.y - b
          if ('NS'.includes(field.door.side)) {
            dx -= Math.max(-w, Math.min(w, dx))
            dy += p.y ? 0.3 : -0.3
          } else {
            dy -= Math.max(-w, Math.min(w, dy))
            dx += p.x ? 0.3 : -0.3
          }
        } else {
          dx = nav.x(tile) - a
          dy = nav.y(tile) - b
        }
      }
      // An isolated walker experiences no crowd impedance. The instrument still counts them.
      const factor =
        (this.speed[i] * speedFactor(count / (Math.PI * 0.64))) / Math.max(0.01, Math.sqrt(dx * dx + dy * dy))
      vx[i] = 0.74 * vx[i] + 0.26 * (dx * factor + px)
      if (rowEnd[i]) vx[i] = direction * Math.min(Math.abs(vx[i]), Math.max(0, headway / 0.32))
      vy[i] = 0.74 * vy[i] + 0.26 * (dy * factor + py)
      const len = vx[i] ** 2 + vy[i] ** 2
      if (len > 3.24) {
        const f = 1.8 / Math.sqrt(len)
        vx[i] *= f
        vy[i] *= f
      }
    }
    this.current = high
    this.peak = Math.max(high, this.peak)
    this.exposure += exposed * dt
    for (let i = 0; i < n; i++) {
      if (x[i] < 0 || dest[i] < 0 || this.tick < this.delay[i]) continue
      const r = radius[i],
        a = x[i],
        b = y[i]
      let u = a + vx[i] * dt,
        z = b + vy[i] * dt
      if (rowEnd[i]) {
        z = b
        // Release as soon as the body is clear of its bank. Waiting for the
        // centerline can deadlock a row against a passing queue in a narrow aisle.
        if (Math.abs(u - rowEnd[i]) < 0.42 - r) rowEnd[i] = 0
      } else {
        const door = v.doors[dest[i]]
        // Removal requires crossing the assigned open portal with full radial clearance.
        const offset = 'NS'.includes(door.side) ? u : z
        if (
          !this.closed[dest[i]] &&
          Math.abs(offset - door.at) <= door.width / 2 - r &&
          (door.side === 'N'
            ? z <= r
            : door.side === 'S'
              ? z >= v.h - r
              : door.side === 'W'
                ? u <= r
                : u >= v.w - r)
        ) {
          x[i] = -1
          this.left--
          this.flow[dest[i]]++
          dest[i] = -1
          if (this.left <= n * 0.05 && this.t95 === null) this.t95 = (this.tick + 1) * dt
          if (!this.left) this.end = (this.tick + 1) * dt
          continue
        }
        for (const box of nav.solids) {
          if (contains(box, u, b, r + 0.001)) u = a
          if (contains(box, u, z, r + 0.001)) z = b
        }
      }
      x[i] = Math.min(v.w - r - 0.0001, Math.max(r + 0.0001, u))
      y[i] = Math.min(v.h - r - 0.0001, Math.max(r + 0.0001, z))
    }
    this.tick++
  }
  metrics(): Metrics {
    const { tick, left, peak, current, exposure, t95, end, trapped, bias } = this
    return {
      tick,
      left,
      peak,
      current,
      exposure,
      t95,
      end,
      trapped,
      bias,
      flow: [...this.flow],
      closed: [...this.closed],
    }
  }
  snapshot(withField = false): Snapshot {
    const points = new Float32Array(this.x.length * 5)
    for (let i = 0, k = 0; i < this.x.length; i++) {
      points[k++] = this.x[i]
      points[k++] = this.y[i]
      points[k++] = this.vx[i]
      points[k++] = this.vy[i]
      points[k++] = this.density[i]
    }
    return withField
      ? { stats: this.metrics(), points, exposure: this.fields.exposure.slice() }
      : { stats: this.metrics(), points }
  }
  checkpoint(withFields = false): Checkpoint {
    const c: Checkpoint = {...this.snapshot(),rows:this.rowEnd.slice(),routes:this.dest.slice(),applied:this.events.length}
    if (withFields) c.fields = copyFields(this.fields)
    return c
  }
  seek(checkpoints:Checkpoint[],events:SimEvent[],tick:number) {
    if(!Number.isInteger(tick)||tick<0)throw Error('Invalid replay time.')
    const saved=checkpoints.findLast(c=>c.stats.tick<=tick)
    if(!saved || saved.routes.length!==this.x.length)throw Error('No compatible checkpoint.')
    const {stats,points,applied}=saved
    // Positions, velocities, destination and row state change. Seeded traits and
    // route fields remain fixed. The spatial hash and queues rebuild every tick.
    Object.assign(this,stats,{closed:stats.closed.slice(),flow:stats.flow.slice()})
    this.events=events.slice(0,applied)
    this.dest.set(saved.routes)
    this.rowEnd.set(saved.rows)
    // Spatial fields restore with the checkpoint when it recorded them. Older
    // checkpoints cannot reconstruct the field, so it restarts from zero.
    this.fields = saved.fields ? copyFields(saved.fields) : emptyFields(this.scenario.venue.w, this.scenario.venue.h)
    for(let i=0,k=0;i<this.x.length;i++){
      this.x[i]=points[k++];this.y[i]=points[k++]
      this.vx[i]=points[k++];this.vy[i]=points[k++];this.density[i]=points[k++]
    }
    replay(this,events.slice(applied),tick)
  }
  stateHash() {
    return hash([
      version,
      this.scenario,
      this.events,
      this.metrics(),
      ...[
        this.x,
        this.y,
        this.vx,
        this.vy,
        this.dest,
        this.rowEnd,
        this.speed,
        this.delay,
        this.familiar,
        this.radius,
      ].map((a) => Array.from(a)),
    ])
  }
}
export function replay(e: Engine, events: SimEvent[], until: number) {
  for (const event of events) {
    if (event.tick > until) break
    e.step(event.tick - e.tick)
    e.apply(event)
  }
  e.step(until - e.tick)
  return e
}
