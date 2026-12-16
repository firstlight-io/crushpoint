import { describe, it, expect } from 'vitest'
import { Engine, hz } from './engine'
import { base, invalid, limit, presets, woxsen, type Command, type SimEvent, type Venue } from './venue'
import { Monitor, SensorBus, sensorLayout, type Readings } from './monitor'

describe('sensorLayout', () => {
  it('returns 12 sensors with unique ids for Woxsen auditorium and keeps every box inside the room', () => {
    const layout = sensorLayout(woxsen)
    expect(layout).toHaveLength(12)

    const ids = layout.map((s) => s.id)
    expect(new Set(ids).size).toBe(12)
    expect(layout.filter((s) => s.kind === 'counter')).toHaveLength(4)
    expect(layout.filter((s) => s.kind === 'density' && s.door !== undefined)).toHaveLength(4)
    expect(layout.filter((s) => s.kind === 'density' && s.door === undefined)).toHaveLength(4)

    for (const v of presets) {
      const sensors = sensorLayout(v)
      expect(new Set(sensors.map((s) => s.id)).size).toBe(sensors.length)
      for (const s of sensors) {
        expect(s.at.x).toBeGreaterThanOrEqual(0)
        expect(s.at.x).toBeLessThanOrEqual(v.w)
        expect(s.at.y).toBeGreaterThanOrEqual(0)
        expect(s.at.y).toBeLessThanOrEqual(v.h)
        if (s.kind === 'density') {
          expect(s.box.x).toBeGreaterThanOrEqual(0)
          expect(s.box.y).toBeGreaterThanOrEqual(0)
          expect(s.box.x + s.box.w).toBeLessThanOrEqual(v.w + 1e-6)
          expect(s.box.y + s.box.h).toBeLessThanOrEqual(v.h + 1e-6)
        }
      }
    }
  })
})

describe('Monitor sensor-only contract', () => {
  it('works from hand-built Readings with no Engine or Snapshot and flags D2 blocked within 5 readings', () => {
    const layout = sensorLayout(woxsen)
    const monitor = new Monitor(layout, woxsen)

    const makeReading = (t: number, overrides: Record<string, number>): Readings => {
      const values: Record<string, number> = {}
      for (const s of layout) values[s.id] = 0
      Object.assign(values, overrides)
      return { tick: t * hz, t, values }
    }

    // Active egress across D1 and D2 for 3 seconds
    for (let t = 1; t <= 3; t++) {
      const alerts = monitor.update(makeReading(t, { 'C-D1': 40, 'C-D2': 30, 'C-D3': 25, 'A-D2': 1.8 }))
      expect(alerts.filter((a) => a.kind === 'blocked')).toHaveLength(0)
    }

    // D2 drops from 30 to 0 while D1 stays at 40
    let detectedAt: number | null = null
    let blockedAlert = null
    for (let t = 4; t <= 8; t++) {
      const alerts = monitor.update(makeReading(t, { 'C-D1': 40, 'C-D2': 0, 'C-D3': 25, 'A-D2': 2.6 }))
      const found = alerts.find((a) => a.kind === 'blocked' && a.id === 'blocked-D2')
      if (found) {
        detectedAt = t - 3
        blockedAlert = found
        break
      }
    }

    expect(detectedAt).not.toBeNull()
    expect(detectedAt!).toBeLessThanOrEqual(5)
    expect(blockedAlert?.title).toBe('Exit D2 likely blocked')
    expect(blockedAlert?.level).toBe('critical')
    expect(blockedAlert?.actions.some((a) => a.kind === 'steward' && a.door === 1 && a.delay === 15)).toBe(true)
    expect(blockedAlert?.actions.some((a) => a.kind === 'announce')).toBe(true)
  })

  it('raises crush warning at Fruin LoS E and escalates to critical at LoS F', () => {
    const layout = sensorLayout(woxsen)
    const monitor = new Monitor(layout, woxsen)
    const baseVals: Record<string, number> = {}
    for (const s of layout) baseVals[s.id] = 0

    let warnAlert = null
    for (let t = 1; t <= 4; t++) {
      const alerts = monitor.update({ tick: t * hz, t, values: { ...baseVals, 'A-D1': 4.4 } })
      warnAlert = alerts.find((a) => a.id === 'crush-A-D1') ?? null
    }
    expect(warnAlert).not.toBeNull()
    expect(warnAlert?.level).toBe('warning')
    expect(warnAlert?.evidence.join(' ')).toContain('Fruin LoS E')

    let critAlert = null
    for (let t = 5; t <= 7; t++) {
      const alerts = monitor.update({ tick: t * hz, t, values: { ...baseVals, 'A-D1': 5.8 } })
      critAlert = alerts.find((a) => a.id === 'crush-A-D1') ?? null
    }
    expect(critAlert?.level).toBe('critical')
    expect(critAlert?.since).toBe(4)
    expect(critAlert?.evidence.join(' ')).toContain('Fruin LoS F')
  })
})

describe('SensorBus determinism & performance', () => {
  it('produces bit-identical readings for two SensorBus instances with the same seed', () => {
    const scenario = base(woxsen)
    const layout = sensorLayout(woxsen)
    const e = new Engine(scenario)
    const busA = new SensorBus(layout, woxsen, scenario.seed)
    const busB = new SensorBus(layout, woxsen, scenario.seed)

    for (let step = 0; step < 30; step++) {
      const snap = e.snapshot()
      const a = busA.sample(snap)
      const b = busB.sample(snap)
      expect(a).toEqual(b)
      // Second call within same simulated second returns null
      expect(busA.sample(snap)).toBeNull()
      e.step(hz)
    }
  })
})

describe('Integration with Engine', () => {
  it('detects D2 blocked at tick 200 (10 s) on base(woxsen) within 8 simulated seconds', () => {
    const scenario = base(woxsen)
    const layout = sensorLayout(woxsen)
    const e = new Engine(scenario)
    const bus = new SensorBus(layout, woxsen, scenario.seed)
    const monitor = new Monitor(layout, woxsen)

    let detectTime: number | null = null
    for (let tick = 0; tick <= 600; tick += hz) {
      if (tick === 200) e.apply({ door: 1, closed: true })
      const r = bus.sample(e.snapshot())
      if (r) {
        const alerts = monitor.update(r)
        const d2 = alerts.find((a) => a.kind === 'blocked' && a.id === 'blocked-D2')
        if (d2 && detectTime === null) {
          detectTime = r.t - 10
          break
        }
      }
      e.step(hz)
    }

    expect(detectTime).not.toBeNull()
    expect(detectTime!).toBeGreaterThanOrEqual(0)
    expect(detectTime!).toBeLessThanOrEqual(8)
  })

  it('raises no false blocked alarm on unblocked baselines for base(woxsen) and seeds 1, 2, 3', () => {
    const seeds = [base(woxsen).seed, 1, 2, 3]
    const layout = sensorLayout(woxsen)

    for (const seed of seeds) {
      const scenario = { ...base(woxsen), seed }
      const e = new Engine(scenario)
      const bus = new SensorBus(layout, woxsen, seed)
      const monitor = new Monitor(layout, woxsen)
      const falseBlocked: string[] = []

      while (e.tick <= limit && e.left > 0) {
        const r = bus.sample(e.snapshot())
        if (r) {
          const alerts = monitor.update(r)
          for (const a of alerts) {
            if (a.kind === 'blocked') falseBlocked.push(`${a.id}@t=${r.t}`)
          }
        }
        e.step(hz)
      }

      expect(falseBlocked, `Seed ${seed} raised false blocked alerts: ${falseBlocked.join(', ')}`).toHaveLength(0)
    }
  }, 20_000)

  it('replays deterministically to the same stateHash when monitor actions are applied', () => {
    const runWithMonitor = (): { hash: string; events: SimEvent[] } => {
      const scenario = base(woxsen)
      const layout = sensorLayout(woxsen)
      const e = new Engine(scenario)
      const bus = new SensorBus(layout, woxsen, scenario.seed)
      const monitor = new Monitor(layout, woxsen)

      const scheduled: { tick: number; cmd: Command }[] = []
      const seenCmd = new Set<string>()

      while (e.tick < limit && e.left > 0) {
        if (e.tick === 200) e.apply({ door: 1, closed: true })

        // Apply any due scheduled steward actions at exact simulation tick
        for (let i = scheduled.length - 1; i >= 0; i--) {
          if (scheduled[i].tick === e.tick) {
            e.apply(scheduled[i].cmd)
            scheduled.splice(i, 1)
          }
        }

        const r = bus.sample(e.snapshot())
        if (r) {
          const alerts = monitor.update(r)
          for (const a of alerts) {
            for (const act of a.actions) {
              const key = JSON.stringify(act.command)
              if (seenCmd.has(key)) continue
              seenCmd.add(key)
              if (act.kind === 'steward') {
                scheduled.push({ tick: e.tick + act.delay * hz, cmd: act.command })
              } else {
                e.apply(act.command)
              }
            }
          }
        }
        e.step(hz)
      }
      return { hash: e.stateHash(), events: e.events }
    }

    const a = runWithMonitor()
    const b = runWithMonitor()
    expect(a.events.length).toBeGreaterThanOrEqual(2)
    expect(a.events).toEqual(b.events)
    expect(a.hash).toBe(b.hash)
  }, 20_000)

  it('keeps sample() + update() under 1 ms per second for 2,000 people', () => {
    const layout = sensorLayout(woxsen)
    const bus = new SensorBus(layout, woxsen, 42)
    const monitor = new Monitor(layout, woxsen)
    const pts = new Float32Array(2000 * 5)
    for (let i = 0; i < 2000; i++) {
      pts[i * 5] = (i % 50) * 0.5 + 1
      pts[i * 5 + 1] = Math.floor(i / 50) * 0.5 + 1
    }
    const baseStats = {
      tick: 0,
      left: 2000,
      peak: 0,
      current: 0,
      exposure: 0,
      t95: null,
      end: null,
      flow: [0, 0, 0, 0],
      trapped: 0,
      closed: [false, false, false, false],
      bias: true,
    }
    // Warm up JIT
    for (let s = 0; s < 5; s++) {
      const r = bus.sample({ stats: { ...baseStats, tick: s * hz }, points: pts })
      if (r) monitor.update(r)
    }
    const iterations = 100
    const t0 = performance.now()
    for (let s = 5; s < 5 + iterations; s++) {
      const r = bus.sample({ stats: { ...baseStats, tick: s * hz }, points: pts })
      if (r) monitor.update(r)
    }
    const avgMs = (performance.now() - t0) / iterations
    expect(avgMs).toBeLessThan(1.0)
  })

  it('recovers and clears blocked-D2 after reopening D2 on base(woxsen)', () => {
    const scenario = base(woxsen)
    const layout = sensorLayout(woxsen)
    const e = new Engine(scenario)
    const bus = new SensorBus(layout, woxsen, scenario.seed)
    const monitor = new Monitor(layout, woxsen)

    let raisedAt: number | null = null
    let clearedAt: number | null = null
    const reopenTick = 25 * hz

    for (let tick = 0; tick <= 55 * hz && e.left > 0; tick += hz) {
      if (tick === 200) e.apply({ door: 1, closed: true })
      if (tick === reopenTick) e.apply({ door: 1, closed: false })

      const r = bus.sample(e.snapshot())
      if (r) {
        const alerts = monitor.update(r)
        const d2 = alerts.find((a) => a.id === 'blocked-D2')
        if (d2 && raisedAt === null) raisedAt = r.t
        if (raisedAt !== null && tick > reopenTick && !d2 && clearedAt === null) {
          clearedAt = r.t
          break
        }
      }
      e.step(hz)
    }

    expect(raisedAt).not.toBeNull()
    expect(raisedAt! - 10).toBeLessThanOrEqual(8)
    expect(clearedAt).not.toBeNull()
    expect(clearedAt!).toBeGreaterThan(25)
    expect(clearedAt! - 25).toBeLessThanOrEqual(10)
  }, 15_000)

  it('re-raises blocked-D2 with a fresh since timestamp on a synthetic second blockage after recovery', () => {
    const layout = sensorLayout(woxsen)
    const monitor = new Monitor(layout, woxsen)
    const makeReading = (t: number, overrides: Record<string, number>): Readings => {
      const values: Record<string, number> = {}
      for (const s of layout) values[s.id] = 0
      Object.assign(values, overrides)
      return { tick: t * hz, t, values }
    }

    // 1. Initial normal flow (t = 1..3)
    for (let t = 1; t <= 3; t++) {
      monitor.update(makeReading(t, { 'C-D1': 45, 'C-D2': 36, 'A-D2': 1.5 }))
    }

    // 2. First blockage (t = 4..7) -> alert raises at t = 7
    let firstSince: number | null = null
    for (let t = 4; t <= 7; t++) {
      const d2 = monitor.update(makeReading(t, { 'C-D1': 45, 'C-D2': 0, 'A-D2': 1.6 })).find((a) => a.id === 'blocked-D2')
      if (d2 && firstSince === null) firstSince = d2.since
    }
    expect(firstSince).toBe(7)

    // 3. Recovery: D2 resumes >= 10 ppm for 3 consecutive seconds (t = 8..10) -> alert clears at t = 10
    let cleared = false
    for (let t = 8; t <= 12; t++) {
      const d2 = monitor.update(makeReading(t, { 'C-D1': 45, 'C-D2': 36, 'A-D2': 1.4 })).find((a) => a.id === 'blocked-D2')
      if (t >= 10 && !d2) cleared = true
    }
    expect(cleared).toBe(true)

    // 4. Second blockage (t = 13..16) -> alert re-raises at t = 16 with new since and critical severity
    let secondAlert = null
    for (let t = 13; t <= 16; t++) {
      const d2 = monitor.update(makeReading(t, { 'C-D1': 48, 'C-D2': 0, 'A-D2': 2.8 })).find((a) => a.id === 'blocked-D2')
      if (d2) secondAlert = d2
    }
    expect(secondAlert).not.toBeNull()
    expect(secondAlert!.since).toBe(16)
    expect(secondAlert!.since).toBeGreaterThan(firstSince!)
    expect(secondAlert!.level).toBe('critical')
  })

  it('works cleanly on a custom 5-door venue for layout, baseline and 5th-door blockage', () => {
    const customFiveDoor: Venue = {
      name: 'Custom 5-door hall',
      w: 30,
      h: 24,
      n: 420,
      doors: [
        { side: 'S', at: 15, width: 2.4 },
        { side: 'W', at: 20, width: 1.6 },
        { side: 'E', at: 20, width: 1.6 },
        { side: 'W', at: 6, width: 1.4 },
        { side: 'E', at: 6, width: 1.4 },
      ],
      objects: [{ kind: 'stage', x: 6, y: 0.4, w: 18, h: 3.0, label: 'Stage' }],
      seats: { banks: 3, rows: 12, cols: 12, y: 5.0, gap: 1.8 },
    }
    expect(invalid(customFiveDoor)).toBe('')

    const layout = sensorLayout(customFiveDoor)
    expect(layout.filter((s) => s.kind === 'counter')).toHaveLength(5)
    expect(layout.filter((s) => s.kind === 'density' && s.door !== undefined)).toHaveLength(5)
    expect(new Set(layout.map((s) => s.id)).size).toBe(layout.length)
    for (const s of layout) {
      if (s.kind === 'density') {
        expect(s.box.x).toBeGreaterThanOrEqual(0)
        expect(s.box.y).toBeGreaterThanOrEqual(0)
        expect(s.box.x + s.box.w).toBeLessThanOrEqual(customFiveDoor.w + 1e-6)
        expect(s.box.y + s.box.h).toBeLessThanOrEqual(customFiveDoor.h + 1e-6)
      }
    }

    // Unblocked baseline should produce 0 false blocked alarms
    const baseScenario = { ...base(customFiveDoor), seed: 77 }
    const eBase = new Engine(baseScenario)
    const busBase = new SensorBus(layout, customFiveDoor, 77)
    const monBase = new Monitor(layout, customFiveDoor)
    const falseBlocked: string[] = []
    while (eBase.tick <= limit && eBase.left > 0) {
      const r = busBase.sample(eBase.snapshot())
      if (r) {
        for (const a of monBase.update(r)) {
          if (a.kind === 'blocked') falseBlocked.push(`${a.id}@${r.t}`)
        }
      }
      eBase.step(hz)
    }
    expect(falseBlocked).toHaveLength(0)

    // Block door index 4 (D5) at 10 s -> detects blocked-D5 within 8 s
    const eBlock = new Engine(baseScenario)
    const busBlock = new SensorBus(layout, customFiveDoor, 77)
    const monBlock = new Monitor(layout, customFiveDoor)
    let d5Alert = null
    let d5DetectS: number | null = null
    for (let tick = 0; tick <= 30 * hz && eBlock.left > 0; tick += hz) {
      if (tick === 200) eBlock.apply({ door: 4, closed: true })
      const r = busBlock.sample(eBlock.snapshot())
      if (r) {
        const found = monBlock.update(r).find((a) => a.id === 'blocked-D5')
        if (found) {
          d5Alert = found
          d5DetectS = r.t - 10
          break
        }
      }
      eBlock.step(hz)
    }
    expect(d5Alert).not.toBeNull()
    expect(d5Alert!.title).toBe('Exit D5 likely blocked')
    expect(d5Alert!.actions.some((a) => a.kind === 'steward' && a.door === 4 && a.label === 'Send steward to clear D5')).toBe(true)
    expect(d5DetectS!).toBeLessThanOrEqual(8)
  }, 20_000)
})
