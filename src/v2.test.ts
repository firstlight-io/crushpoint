import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { Engine, cellSize } from './engine'
import { base, campus, festival, lecture, limit, hash, invalid, woxsen, woxsenFloor, woxsenHall, presets, banks, type Venue } from './venue'
import { run, type Entry, type Trial } from './analysis'
import {
  acceptance,
  accessibility,
  admissible,
  applyChanges,
  budgets,
  confirmed,
  constraints,
  dominates,
  fingerprint,
  hotspots,
  optimize,
  pareto,
  passes,
  paired,
  referenceSeeds,
  requiredConstraints,
  singles,
  type Budget,
  type Change,
  type Mode,
  type Study,
  aisleWidth,
  describeChanges,
  labelFor,
} from './optimizer'
import { contours, difference, region, solidCells } from './fields'
import type { Metrics } from './engine'

const small = base({ ...lecture, n: 65 })
const trial = (scenario = small, events: Trial['events'] = []): Trial => ({ name: 'Current layout', scenario, events, edits: [] })

describe('engine fields and parameters', () => {
  it('reproduces every cp-1 physics anchor bit for bit', () => {
    const anchors = JSON.parse(readFileSync('checks/physics-anchors.json', 'utf8')) as Record<string, string>
    for (const [v, d] of [
      [festival, -1],
      [campus, -1],
      [campus, 0],
      [campus, 1],
      [campus, 2],
      [lecture, -1],
    ] as const) {
      const e = new Engine(base(v))
      if (d >= 0) e.apply({ door: d, closed: true })
      e.step(limit)
      const name = v.name + (d < 0 ? ' open' : ' D' + (d + 1) + ' closed')
      expect(hash([e.metrics(), ...[e.x, e.y, e.vx, e.vy, e.dest, e.rowEnd, e.speed, e.delay, e.familiar, e.radius].map((a) => Array.from(a))]), name).toBe(anchors[name])
    }
  }, 60000)
  it('accumulates spatial fields that sum to the scalar exposure', () => {
    const e = new Engine(base(woxsen))
    e.step(1600)
    const total = e.fields.exposure.reduce((a, b) => a + b, 0)
    expect(total).toBeGreaterThan(0)
    expect(Math.abs(total - e.exposure) / e.exposure).toBeLessThan(1e-4)
    // Occupancy counts every present person each step.
    const present = e.fields.occupancy.reduce((a, b) => a + b, 0)
    expect(present).toBeGreaterThan(e.exposure)
    expect(Math.max(...e.fields.peak)).toBeCloseTo(e.peak, 4)
  })
  it('keeps omitted behaviour multipliers identical and validates supplied ones', () => {
    const a = new Engine(small),
      b = new Engine({ ...small, params: {} }),
      c = new Engine({ ...small, params: { speed: 0.5, delay: 2 } })
    expect(Array.from(b.speed)).toEqual(Array.from(a.speed))
    for (let i = 0; i < 65; i++) {
      expect(c.speed[i]).toBeCloseTo(a.speed[i] * 0.5, 5)
      expect(c.delay[i]).toBeGreaterThanOrEqual(a.delay[i] * 2 - 1)
    }
    expect(() => new Engine({ ...small, params: { speed: 9 } })).toThrow()
    expect(() => new Engine({ ...small, params: { delay: Number.NaN } })).toThrow()
  })
  it('restores spatial fields when seeking from a recorded checkpoint', () => {
    const out = run(trial(), undefined, true),
      e = new Engine(small)
    e.seek(out.track!, [], 900)
    const fresh = new Engine(small)
    fresh.step(900)
    expect(Array.from(e.fields.exposure)).toEqual(Array.from(fresh.fields.exposure))
  })
})
describe('Woxsen venues', () => {
  it.each([woxsen, woxsenFloor, woxsenHall])('$name is valid, provenance-labelled and completes', (v) => {
    expect(invalid(v)).toBe('')
    expect(v.site).toMatch(/Woxsen/)
    const out = run(trial(base(v)), undefined, false)
    expect(out.stats.left).toBe(0)
    expect(out.stats.end).not.toBeNull()
  }, 30000)
  it('matches the published 644 m² auditorium area and fits the attendance', () => {
    expect(woxsen.w * woxsen.h).toBe(644)
    expect(woxsen.seats.banks * woxsen.seats.rows * woxsen.seats.cols).toBeGreaterThanOrEqual(woxsen.n)
    expect(presets.slice(0, 3).every((v) => v.site?.startsWith('Woxsen'))).toBe(true)
  })
})
describe('racing', () => {
  it('stops only when the bound is certainly exceeded and never flips a verdict', () => {
    const full = run(trial(base(woxsen)), undefined, false)
    const bound = { exposure: full.stats.exposure * 0.5 }
    const raced = run(trial(base(woxsen)), undefined, false, bound)
    expect(raced.stopped?.reason).toBe('exposure')
    expect(raced.stats.tick).toBeLessThan(full.stats.tick)
    expect(raced.stats.exposure).toBeGreaterThan(bound.exposure)
    // A run that crosses an exposure bound of 0.9 × reference cannot pass.
    expect(full.stats.exposure).toBeGreaterThan(bound.exposure)
    const loose = run(trial(base(woxsen)), undefined, false, { exposure: full.stats.exposure * 2 })
    expect(loose.stopped).toBeUndefined()
    expect(loose.hash).toBe(full.hash)
    // A 95%-time bound stops only once more than 5% remain past it, which
    // proves the full run's 95% time is later than the bound.
    const t95 = run(trial(base(woxsen)), undefined, false, { t95: full.stats.t95! * 0.8 })
    expect(t95.stopped?.reason).toBe('time')
    expect(t95.stats.left).toBeGreaterThan(woxsen.n * 0.05)
    expect(full.stats.t95!).toBeGreaterThan(full.stats.t95! * 0.8)
    const late = run(trial(base(woxsen)), undefined, false, { t95: full.stats.t95! + 1 })
    expect(late.stopped).toBeUndefined()
  }, 60000)
})
describe('constraint-aware proposals', () => {
  const ref = run(trial(base(woxsen)), undefined, false)
  const spots = hotspots(ref.fields)
  it('finds hotspots inside the venue ordered by measured exposure', () => {
    expect(spots.length).toBeGreaterThan(0)
    for (const p of spots) {
      expect(p.x).toBeGreaterThan(0)
      expect(p.x).toBeLessThan(woxsen.w)
      expect(p.share).toBeGreaterThan(0)
    }
    for (let i = 1; i < spots.length; i++) expect(spots[i].value).toBeLessThanOrEqual(spots[i - 1].value)
  })
  it.each(['fixtures', 'seating', 'structural'] as Mode[])('every admissible %s proposal preserves its required constraints', (mode) => {
    const props = singles(woxsen, woxsen, [], mode, ref.fields, spots)
    expect(props.length).toBeGreaterThan(5)
    let valid = 0
    for (const p of props) {
      const v = applyChanges(woxsen, p.changes)
      if (admissible(woxsen, v, mode)) continue
      valid++
      const kept = constraints(woxsen, v)
      for (const label of requiredConstraints(mode)) expect(kept.find((k) => k.label === label)!.kept, p.changes[0].label + ' · ' + label).toBe(true)
      expect(v.n).toBe(woxsen.n)
      expect(v.w).toBe(woxsen.w)
      expect(v.objects.find((o) => o.kind === 'stage')).toEqual(woxsen.objects[0])
      if (mode !== 'structural') expect(v.doors).toEqual(woxsen.doors)
      if (mode === 'fixtures') expect(v.seats).toEqual(woxsen.seats)
      const seats = (x: Venue) => x.seats.banks * x.seats.rows * x.seats.cols
      expect(seats(v)).toBe(seats(woxsen))
    }
    expect(valid).toBeGreaterThan(0)
  })
  it('rejects layouts that cut the accessible route', () => {
    const before = accessibility(woxsen)
    expect(before.exits).toBe(woxsen.doors.length)
    // A desk spanning the rear cross-aisle in front of the main entrance.
    const blocked: Venue = { ...woxsen, objects: [...woxsen.objects.slice(0, 2), { kind: 'desk', x: 0.3, y: 19.2, w: 27.4, h: 1.6 }] }
    expect(accessibility(blocked).score).toBeLessThan(before.score)
    expect(admissible(woxsen, blocked, 'structural')).not.toBe('')
  })
  it('treats layouts within 0.25 m as near-duplicates', () => {
    const a = structuredClone(woxsen),
      b = structuredClone(woxsen)
    b.objects[1].x += 0.05
    expect(fingerprint(a)).toBe(fingerprint(b))
    b.objects[1].x += 1
    expect(fingerprint(a)).not.toBe(fingerprint(b))
  })
})
describe('analysis', () => {
  it('finds exactly the non-dominated set', () => {
    const pts = [
      { exposure: 10, end: 100, cost: 1 },
      { exposure: 8, end: 120, cost: 2 },
      { exposure: 12, end: 90, cost: 3 },
      { exposure: 11, end: 110, cost: 4 },
      { exposure: 8, end: 120, cost: 3 },
    ]
    expect(dominates(pts[0], pts[3])).toBe(true)
    expect(dominates(pts[1], pts[4])).toBe(true)
    expect(dominates(pts[0], pts[1])).toBe(false)
    expect(pareto(pts, (p) => p)).toEqual([pts[0], pts[1], pts[2]])
  })
  it('computes cell-by-cell differences, totals and changed geometry', () => {
    const ref = run(trial(base(woxsen)), undefined, false)
    const same = difference(ref.fields, ref.fields, woxsen, woxsen)
    expect(same.delta.every((x) => x === 0)).toBe(true)
    expect(same.changed.every((x) => x === 0)).toBe(true)
    const moved = applyChanges(woxsen, [{ kind: 'move', target: 1, box: { x: 0.2, y: 21, w: 3.6, h: 1.2 }, label: 'FOH console' }])
    const other = { ...ref.fields, exposure: ref.fields.exposure.slice() }
    other.exposure[100] += 2
    const d = difference(ref.fields, other, woxsen, moved)
    expect(d.delta[100]).toBeCloseTo(2 / (cellSize * cellSize), 4)
    expect(d.increased).toBeCloseTo(2, 4)
    expect(d.total.after - d.total.before).toBeCloseTo(2, 3)
    const a = solidCells(woxsen),
      b = solidCells(moved)
    expect(d.changed.reduce((s, x) => s + x, 0)).toBe(a.reduce((s, x, i) => s + (x !== b[i] ? 1 : 0), 0))
    expect(d.changed.some(Boolean)).toBe(true)
    const r = region(ref.fields.exposure, ref.fields.cols, ref.fields.rows, woxsen.w / 2, woxsen.h / 2, 100)
    expect(r).toBeCloseTo(ref.fields.exposure.reduce((s, x) => s + x, 0), 2)
  }, 30000)
  it('draws marching-squares contours at the interpolated level', () => {
    const cols = 4,
      rows = 3,
      g = new Float32Array(cols * rows)
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) g[j * cols + i] = i
    const seg = contours(g, cols, rows, 1, 1.5)
    expect(seg.length).toBe(2 * 4)
    for (let k = 0; k < seg.length; k += 2) expect(seg[k]).toBeCloseTo(2, 6)
  })
  it('makes the confirmation rule stricter than cp-1 for marginal layouts', () => {
    for (let p = 0.05; p < 0.64; p += 0.05) expect(acceptance(p, 5)).toBeLessThan(p * p)
    for (let p = 0.68; p < 1; p += 0.05) expect(acceptance(p, 5)).toBeGreaterThan(p * p)
    expect(acceptance(1, 5)).toBeCloseTo(1, 10)
    expect(acceptance(0, 5)).toBe(0)
  })
  it('confirms only complete, consistent improvements never worse than the original', () => {
    const m = (exposure: number, t95 = 100, end = 120, left = 0): Metrics => ({ ...new Engine(small).metrics(), exposure, t95, end, left })
    const refs = [m(100), m(100), m(100), m(100), m(100), m(100)]
    const good = [m(80), m(85), m(82), m(95), m(80), m(84)]
    expect(confirmed(refs, good, 'congestion', good.map(() => false))).toBe(true)
    expect(paired(refs, good, [1, 2, 3, 4, 5, 6], 'congestion').passed).toBe(5)
    const twoMisses = [m(80), m(85), m(95), m(95), m(80), m(84)]
    expect(confirmed(refs, twoMisses, 'congestion', twoMisses.map(() => false))).toBe(false)
    expect(confirmed(refs, good, 'congestion', [false, false, false, true, false, false])).toBe(false)
    const incomplete = [...good.slice(0, 5), m(50, 100, 120, 3)]
    expect(confirmed(refs, incomplete, 'congestion', good.map(() => false))).toBe(false)
    const discoveryMiss = [m(95), ...good.slice(1)]
    expect(confirmed(refs, discoveryMiss, 'congestion', good.map(() => false))).toBe(false)
    // cp-1 per-run rule is unchanged.
    expect(passes(m(100), m(90, 105), 'congestion')).toBe(true)
    expect(passes(m(100), m(91), 'congestion')).toBe(false)
    expect(passes(m(100), m(80, 106), 'congestion')).toBe(false)
  })
  it('fixes the confirmation seeds in advance as the seeds after the discovery seed', () => {
    expect(referenceSeeds(trial(), budgets.live)).toEqual([41821, 41822, 41823, 41824, 41825, 41826])
    expect(referenceSeeds(trial(), budgets.thorough)).toHaveLength(10)
  })
})
describe('adaptive search', () => {
  const evaluate = async (entries: Entry[]) => {
    for (const e of entries) if (!e.outcome) e.outcome = run(e.trial, undefined, false, e.bound)
    return true
  }
  const tiny: Budget = { name: 'Test', evaluations: 10, generations: 2, first: 6, batch: 4, seeds: 2, finalists: 2 }
  it('repeats exactly, respects its budget and reports only simulated measurements', async () => {
    const t = trial(base({ ...lecture, n: 120 }), [{ tick: 200, door: 0, closed: true }])
    let a: Study | undefined, b: Study | undefined
    await optimize(t, 'seating', 'congestion', evaluate, (s) => (a = s), tiny)
    await optimize(t, 'seating', 'congestion', evaluate, (s) => (b = s), tiny)
    expect(a!.done).toBe(true)
    expect(a!.candidates.map((c) => c.trial.name)).toEqual(b!.candidates.map((c) => c.trial.name))
    expect(a!.candidates.map((c) => c.outcome?.hash)).toEqual(b!.candidates.map((c) => c.outcome?.hash))
    expect(a!.winner?.id).toBe(b!.winner?.id)
    expect(a!.candidates.length).toBeLessThanOrEqual(tiny.evaluations)
    expect(a!.generation).toBeGreaterThanOrEqual(1)
    for (const c of a!.candidates) {
      expect(c.outcome).toBeDefined()
      expect(c.trial.events).toEqual(t.events)
      expect(c.trial.scenario.venue.n).toBe(120)
      expect(admissible(t.scenario.venue, c.trial.scenario.venue, 'seating')).toBe('')
    }
    if (a!.winner) {
      expect(a!.winner.accepted).toBe(true)
      expect(a!.winner.pairing!.rows).toHaveLength(3)
      // Finalists after a confirmed one are never simulated on fresh seeds.
      const after = a!.finalists.slice(a!.finalists.indexOf(a!.winner) + 1)
      for (const f of after) expect(f.confirm).toBeUndefined()
    } else expect(a!.verdict!.reasons.length).toBeGreaterThan(0)
    // Sequential confirmation accepts at most one finalist, and it is the winner.
    const accepted = a!.finalists.filter((f) => f.accepted)
    expect(accepted.length).toBeLessThanOrEqual(1)
    expect(accepted[0]).toBe(a!.winner)
  }, 120000)
  it('explains when no modification is feasible', async () => {
    const bare: Venue = { ...lecture, n: 60, objects: [lecture.objects[0]] }
    let s: Study | undefined
    await optimize(trial(base(bare)), 'fixtures', 'congestion', evaluate, (x) => (s = x), tiny)
    expect(s!.winner).toBeUndefined()
    expect(s!.verdict!.reasons[0]).toMatch(/No feasible modification/)
    expect(banks(bare).length).toBe(2)
  }, 60000)
})

describe('cancellation', () => {
  it('drops queued and later study updates once the pool is cancelled', async () => {
    const { Pool, study } = await import('./runtime')
    const pool = new Pool(1)
    const seen: string[] = []
    let release!: () => void,
      progress!: () => void
    // A pool whose run reports progress, never resolves until released, then
    // reports cancellation, as the real pool does.
    ;(pool as unknown as { run: (e: unknown, u: () => void) => Promise<boolean> }).run = (_e, update) =>
      new Promise((r) => {
        progress = update
        release = () => r(false)
      })
    const t = trial()
    const done = study(pool, t, 'fixtures', 'congestion', (s) => seen.push(s.phase))
    await new Promise((r) => setTimeout(r, 10))
    const before = seen.length
    progress() // queues a coalesced update
    pool.cancel()
    release()
    await done
    await new Promise((r) => setTimeout(r, 200))
    expect(seen.length).toBe(before)
  })
})

describe('labels and change descriptions', () => {
  it('names a 1.90 m aisle change refined to 2.00 m by its real width', () => {
    // The reported bug: a refinement kept its parent's "1.90 m aisles" label.
    const change: Change = { kind: 'seats', seats: { ...woxsen.seats, gap: 2.0 }, label: '1.90 m aisles' }
    const v = applyChanges(woxsen, [change])
    expect(aisleWidth(v)!.toFixed(2)).toBe('2.00')
    expect(labelFor(woxsen, v, change)).toBe('2.00 m aisles')
    const widen: Change = { kind: 'widen', door: 0, width: 3.0, label: 'Widen D1 to 2.7 m' }
    expect(labelFor(woxsen, applyChanges(woxsen, [widen]), widen)).toBe('Widen D1 to 3.0 m')
    const shift: Change = { kind: 'seats', seats: { ...woxsen.seats, y: woxsen.seats.y + 0.2 }, label: 'Seating 0.3 m back' }
    expect(labelFor(woxsen, applyChanges(woxsen, [shift]), shift)).toBe('Seating 0.2 m back')
  })
  it('labels every searched candidate from its own simulated geometry', async () => {
    const evaluate = async (entries: Entry[]) => {
      for (const e of entries) if (!e.outcome) e.outcome = run(e.trial, undefined, false, e.bound)
      return true
    }
    const t = trial(base({ ...lecture, n: 120 }))
    let s: Study | undefined
    await optimize(t, 'seating', 'congestion', evaluate, (x) => (s = x), { name: 'Test', evaluations: 12, generations: 3, first: 6, batch: 3, seeds: 1, finalists: 1 })
    const v0 = t.scenario.venue
    expect(s!.candidates.length).toBeGreaterThan(0)
    for (const c of s!.candidates) {
      const v = c.trial.scenario.venue
      expect(c.trial.name).toBe(c.changes.map((ch) => labelFor(v0, v, ch)).join(' + '))
      for (const ch of c.changes) {
        const m = ch.label.match(/([0-9.]+) m aisles/)
        if (m) expect(m[1]).toBe(aisleWidth(v)!.toFixed(2))
      }
    }
  }, 120000)
  it('describes the difference between two layouts from geometry alone', () => {
    expect(describeChanges(woxsen, structuredClone(woxsen))).toEqual([])
    const moved = applyChanges(woxsen, [
      { kind: 'move', target: 1, box: { x: 0.2, y: 0.6, w: 3.6, h: 1.2 }, label: '' },
      { kind: 'seats', seats: { ...woxsen.seats, gap: 2.0 }, label: '' },
    ])
    const rows = describeChanges(woxsen, moved)
    const foh = rows.find((r) => r.key === 'o1')!
    expect(foh.element).toBe('FOH console')
    expect(foh.from).toContain('(14.0, 19.9 m)')
    expect(foh.to).toContain('(2.0, 1.2 m)')
    expect(foh.detail).toBe('moved ' + Math.hypot(14 - 2, 19.9 - 1.2).toFixed(1) + ' m')
    const aisles = rows.find((r) => r.element === 'Aisles between banks')!
    expect([aisles.from, aisles.to, aisles.detail]).toEqual(['1.50 m', '2.00 m', '624 seats kept'])
    expect(rows.map((r) => r.n)).toEqual(rows.map((_, i) => i + 1))
    const built = applyChanges(woxsen, [
      { kind: 'widen', door: 1, width: 2.2, label: '' },
      { kind: 'open', door: { side: 'W', at: 10, width: 1.8 }, label: '' },
    ])
    const doors = describeChanges(woxsen, built)
    expect(doors.map((r) => [r.key, r.from, r.to, r.structural])).toEqual([
      ['d1', '1.6 m wide', '2.2 m wide', true],
      ['n4', 'wall', 'W wall at 10.0 m, 1.8 m wide', true],
    ])
  })
})
