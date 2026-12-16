import { Engine, copyFields, replay, speedFactor, type Fields, type Metrics, type Snapshot, type Checkpoint } from './engine'
import { hash, limit, version, type Scenario, type SimEvent } from './venue'
export type Trial = { name: string; scenario: Scenario; events: SimEvent[]; edits: string[] }
export type Outcome = {
  stats: Metrics
  hash: string
  peak: Snapshot
  // Checkpoints every 5 s for synchronized replay. Omitted for exploratory
  // candidates to bound memory; a comparison recomputes them on demand.
  track?: Checkpoint[]
  // People inside and cumulative exposure every 5 s.
  curve: { tick: number; left: number; exposure: number }[]
  fields: Fields
  speeds: { count: number; target: number; observed: number }[]
  // Set when a race bound proved the run cannot qualify. Stats are then partial.
  stopped?: { tick: number; reason: 'exposure' | 'time' }
}
// Early-stopping bound. Exposure never decreases and time only advances, so a
// run that crosses either bound has a certain outcome against its rule.
// t95: stop once more than 5% remain after this many seconds, which proves
// the 95% time exceeds it.
export type Bound = { exposure?: number; seconds?: number; t95?: number }
export type Entry = {
  trial: Trial
  progress?: Snapshot
  outcome?: Outcome
  cached?: boolean
  match?: boolean
  error?: string
  bound?: Bound
}
export const key = (t: Trial) => hash([version, t.scenario, t.events, limit])
export function run(t: Trial, progress?: (s: Snapshot) => void, keep = true, bound?: Bound): Outcome {
  const e = new Engine(t.scenario)
  const speeds = Array.from({ length: 6 }, () => ({ count: 0, target: 0, observed: 0 }))
  let index=0
  while(t.events[index]?.tick===0)e.apply(t.events[index++])
  const track=[e.checkpoint(keep)]
  const curve=[{tick:0,left:e.left,exposure:0}]
  let peak:Snapshot=track[0]
  let stopped: Outcome['stopped']
  for (let i = 0; i < limit; i += 100) {
    const end = i + 100
    while (index < t.events.length && t.events[index].tick <= end) {
      const ev = t.events[index++]
      e.step(ev.tick - e.tick)
      e.apply(ev)
    }
    // Compare the speed law to realized displacement at five-second samples.
    if (end > e.tick) {
      e.step(end - e.tick - 1)
      const beforeX = e.x.slice(),
        beforeY = e.y.slice()
      e.step(1)
      for (let j = 0; j < e.x.length; j++)
        // Walkers only: people still moving along a seat row follow row headway, not the speed law.
        if (e.x[j] >= 0 && e.delay[j] < end && e.dest[j] >= 0 && !e.rowEnd[j]) {
          const rho = Math.max(0, e.density[j] - 1 / (Math.PI * 0.64))
          const bin = speeds[Math.min(5, Math.floor(rho))]
          bin.count++
          bin.target += e.speed[j] * speedFactor(rho)
          bin.observed += Math.hypot(e.x[j] - beforeX[j], e.y[j] - beforeY[j]) * 20
        }
    }
    const checkpoint=e.checkpoint(keep)
    if(keep)track.push(checkpoint)
    curve.push({tick:e.tick,left:e.left,exposure:e.exposure})
    if (e.current > peak.stats.current) peak = keep ? checkpoint : { stats: checkpoint.stats, points: checkpoint.points }
    if (progress && i % 400 === 0) progress(e.snapshot())
    if (bound && e.left) {
      if (bound.exposure !== undefined && e.exposure > bound.exposure) stopped = { tick: e.tick, reason: 'exposure' }
      else if (bound.seconds !== undefined && e.tick / 20 > bound.seconds) stopped = { tick: e.tick, reason: 'time' }
      else if (bound.t95 !== undefined && e.tick / 20 > bound.t95 && e.left > t.scenario.venue.n * 0.05) stopped = { tick: e.tick, reason: 'time' }
      if (stopped) break
    }
    if (!e.left && index === t.events.length) {
      e.step(limit - e.tick)
      break
    }
  }
  return { stats: e.metrics(), peak, track: keep ? track : undefined, curve, fields: copyFields(e.fields), hash: e.stateHash(), speeds, stopped }
}
export function rank(a: Metrics, b: Metrics) {
  return (
    Number(!!b.left) - Number(!!a.left) ||
    b.trapped - a.trapped ||
    b.left - a.left ||
    b.exposure - a.exposure ||
    (b.end ?? Infinity) - (a.end ?? Infinity)
  )
}
export function qualifies(a: Metrics, b: Metrics) {
  if (b.left || !b.end) return false
  if (a.left) return true
  return (
    a.exposure > 0 &&
    b.exposure <= a.exposure * 0.9 &&
    b.t95 !== null &&
    a.t95 !== null &&
    b.t95 <= a.t95 * 1.05
  )
}
export function failures(s: Scenario, events: SimEvent[], tick: number) {
  const behavior = events.filter((e) => 'bias' in e)
  return ['All open', ...s.venue.doors.map((_, i) => 'D' + (i + 1) + ' closed')].map((name, i): Trial => ({
    name,
    scenario: s,
    edits: [],
    events: i ? [...behavior, { tick, door: i - 1, closed: true }].sort((a, b) => a.tick - b.tick) : behavior,
  }))
}
export function verifyReplay(t: Trial, tick: number) {
  return replay(new Engine(t.scenario), t.events, tick).stateHash()
}
