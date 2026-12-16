// Optimizer effectiveness benchmark: v1 bounded two-stage search versus the v2
// adaptive search, on the same engine, scenarios and seeds.
//
//   npm run bench:optimizer            all scenarios
//   npm run bench:optimizer -- quick   a smaller subset
//
// Each search sees only its discovery and confirmation seeds. Every winner is
// then re-tested against the reference on five holdout seeds that neither
// search used (seed + 100 … seed + 104), to measure performance on unseen
// seeds. Results are written to dist-check/optimizer-bench.json.
import { writeFileSync, mkdirSync } from 'node:fs'
import { NodePool } from './node-pool'
import { Engine } from '../src/engine'
import { qualifies, type Entry, type Trial } from '../src/analysis'
import { optimize, passes, budgets, type Budget, type Mode, type Objective, type Study } from '../src/optimizer'
import * as legacy from './legacy/optimizer-v1'
import { base, campus, festival, invalid, lecture, random, woxsen, woxsenFloor, woxsenHall, type Venue, type SimEvent } from '../src/venue'

type Case = { name: string; venue: Venue; events: SimEvent[]; mode: Mode }
const legacyMode: Record<Mode, legacy.Mode> = {
  fixtures: 'Temporary fixtures',
  seating: 'Seating & fixtures',
  structural: 'Structural changes',
}
// Procedural venues the optimizer was never tuned on.
function synthetic(seed: number): Venue {
  const r = random(seed)
  for (let attempt = 0; attempt < 400; attempt++) {
    const w = Math.round(18 + r() * 20),
      h = Math.round(15 + r() * 13)
    const bankCount = Math.floor(r() * 5)
    const rows = 8 + Math.floor(r() * 10),
      cols = 8 + Math.floor(r() * 8)
    const gap = Math.round((1.2 + r() * 1.4) * 10) / 10
    const stage = { kind: 'stage' as const, x: Math.round(w * 0.2), y: 0.4, w: Math.round(w * 0.6), h: 2.4 + Math.round(r() * 2) }
    const sy = stage.y + stage.h + 1.2
    const seats = { banks: bankCount, rows, cols, y: sy, gap }
    const capacity = bankCount ? bankCount * rows * cols : Math.floor(w * h * 0.9)
    const n = Math.max(60, Math.min(900, Math.floor(capacity * (0.75 + r() * 0.2))))
    const doors: Venue['doors'] = [{ side: 'S', at: Math.round(w / 2), width: 1.8 + Math.round(r() * 10) / 10 }]
    if (r() < 0.8) doors.push({ side: 'W', at: Math.round(h * (0.5 + r() * 0.35)), width: 1.4 + Math.round(r() * 6) / 10 })
    if (r() < 0.8) doors.push({ side: 'E', at: Math.round(h * (0.5 + r() * 0.35)), width: 1.4 + Math.round(r() * 6) / 10 })
    if (r() < 0.3) doors.push({ side: 'S', at: Math.round(w * 0.18), width: 1.4 })
    const objects: Venue['objects'] = [stage]
    const desks = 1 + Math.floor(r() * 3)
    for (let i = 0; i < desks; i++) {
      const dw = 2.5 + Math.round(r() * 3),
        dh = 0.7 + Math.round(r() * 5) / 10
      objects.push({
        kind: r() < 0.7 ? 'desk' : 'barrier',
        x: Math.round((1 + r() * (w - dw - 2)) * 10) / 10,
        y: Math.round((h - 4.5 + r() * 3) * 10) / 10,
        w: dw,
        h: dh,
      })
    }
    const v: Venue = { name: 'Synthetic ' + seed, w, h, n, doors, objects, seats }
    if (invalid(v)) continue
    try {
      new Engine(base(v))
      return v
    } catch {}
  }
  throw Error('Could not generate a valid synthetic venue for seed ' + seed)
}
const quick = process.argv.includes('quick')
const cases: Case[] = ([
  { name: 'Woxsen auditorium · A', venue: woxsen, events: [], mode: 'fixtures' } as Case,
  { name: 'Woxsen auditorium · B', venue: woxsen, events: [], mode: 'seating' },
  { name: 'Woxsen auditorium · D1 blocked 10 s · B', venue: woxsen, events: [{ tick: 200, door: 0, closed: true }], mode: 'seating' },
  { name: 'Woxsen auditorium · C', venue: woxsen, events: [], mode: 'structural' },
  { name: 'Woxsen concert floor · A', venue: woxsenFloor, events: [], mode: 'fixtures' },
  { name: 'Woxsen conference hall · B', venue: woxsenHall, events: [], mode: 'seating' },
  { name: 'Campus auditorium · D1 blocked 15 s · B', venue: campus, events: [{ tick: 300, door: 0, closed: true }], mode: 'seating' },
  { name: 'Campus auditorium · D2 blocked 15 s · B', venue: campus, events: [{ tick: 300, door: 1, closed: true }], mode: 'seating' },
  { name: 'Campus auditorium · D3 blocked 15 s · A', venue: campus, events: [{ tick: 300, door: 2, closed: true }], mode: 'fixtures' },
  { name: 'Festival hall · A', venue: festival, events: [], mode: 'fixtures' },
  { name: 'Lecture hall · B', venue: lecture, events: [], mode: 'seating' },
  ...[11, 23, 37, 53, 71, 89].map((seed, i): Case => ({
    name: 'Synthetic ' + seed + ' · ' + (['A', 'B', 'C'][i % 3]),
    venue: synthetic(seed),
    events: [],
    mode: (['fixtures', 'seating', 'structural'] as Mode[])[i % 3],
  })),
] as Case[]).filter((_, i) => (process.argv.includes('woxsen') ? i < 6 : !quick || [0, 1, 2, 6, 11].includes(i)))

const pool = new NodePool()
const evaluate = (entries: Entry[]) => pool.run(entries)
const holdout = (seed: number) => Array.from({ length: 5 }, (_, i) => seed + 100 + i)
const seeded = (t: Trial, seed: number): Trial => ({ ...t, scenario: { ...t.scenario, seed } })

async function holdoutTest(reference: Trial, winner: Trial | undefined, objective: Objective) {
  if (!winner) return null
  const seeds = holdout(reference.scenario.seed)
  const refs = seeds.map((s) => ({ trial: seeded(reference, s) }) as Entry)
  const runs = seeds.map((s) => ({ trial: seeded(winner, s) }) as Entry)
  await evaluate([...refs, ...runs])
  const rows = refs.map((r, i) => {
    const a = r.outcome!.stats,
      b = runs[i].outcome!.stats
    return { pass: passes(a, b, objective), exposure: a.exposure ? ((b.exposure - a.exposure) / a.exposure) * 100 : 0 }
  })
  return {
    passed: rows.filter((r) => r.pass).length,
    of: rows.length,
    meanExposure: rows.reduce((s, r) => s + r.exposure, 0) / rows.length,
  }
}
async function runLegacy(trial: Trial, mode: Mode) {
  const before = pool.evaluations,
    work = pool.work
  const t0 = performance.now()
  const reference: Entry = { trial }
  await evaluate([reference])
  const ref = reference.outcome!
  const proposals = legacy.candidates(trial, legacyMode[mode], ref.peak)
  const generatedValid = proposals.length
  const items: Entry[] = proposals.map((t) => ({ trial: t }))
  await evaluate(items)
  const sortFn = (a: Entry, b: Entry) =>
    a.outcome && b.outcome
      ? (b.outcome.stats.left ? 1 : 0) - (a.outcome.stats.left ? 1 : 0) ||
        b.outcome.stats.trapped - a.outcome.stats.trapped ||
        b.outcome.stats.left - a.outcome.stats.left ||
        b.outcome.stats.exposure - a.outcome.stats.exposure ||
        (b.outcome.stats.end ?? Infinity) - (a.outcome.stats.end ?? Infinity)
      : 0
  // v1 sorted with rank(b, a), i.e. ascending by the failure order.
  const ranked = items.filter((e) => e.outcome).sort((a, b) => -sortFn(a, b))
  const combos = legacy.combine(legacy.parents(ranked as legacy.Entry[]).map((e) => e.trial)).map((t) => ({ trial: t }) as Entry)
  await evaluate(combos)
  const all = [...ranked, ...combos.filter((e) => e.outcome)].sort((a, b) => -sortFn(a, b))
  const finalists = legacy.shortlist(all as legacy.Entry[], ref)
  const discovered = all.some((e) => qualifies(ref.stats, e.outcome!.stats))
  let winner: Entry | undefined
  if (finalists.length) {
    const checks = [1, 2].map((o) =>
      [reference, ...finalists].map((e) => ({ trial: seeded(e.trial, trial.scenario.seed + o) }) as Entry),
    )
    await evaluate(checks.flat())
    const confirmed = finalists.filter((_, i) => checks.every((row) => qualifies(row[0].outcome!.stats, row[i + 1].outcome!.stats)))
    winner = (confirmed.find((e) => ref.stats.end === null || e.outcome!.stats.end! <= ref.stats.end) ?? confirmed[0]) as Entry | undefined
  }
  const ms = performance.now() - t0
  const spent = pool.work - work
  return {
    method: 'v1',
    work: spent,
    generatedValid,
    unique: items.length + combos.length,
    simulations: pool.evaluations - before,
    ms,
    discovered,
    confirmed: !!winner,
    seeds: 3,
    winner: winner?.trial.name,
    exposure: winner ? ((winner.outcome!.stats.exposure - ref.stats.exposure) / ref.stats.exposure) * 100 : null,
    holdout: await holdoutTest(trial, winner?.trial, 'congestion'),
  }
}
async function runV2(trial: Trial, mode: Mode, budget: Budget, objective: Objective = 'congestion') {
  const before = pool.evaluations,
    work = pool.work
  const t0 = performance.now()
  let last: Study | undefined
  await optimize(trial, mode, objective, evaluate, (s) => (last = s), budget)
  const s = last!
  const ms = performance.now() - t0
  const ref = s.reference.outcome!.stats
  return {
    method: 'v2 ' + budget.name,
    work: pool.work - work,
    proposed: s.counts.proposed,
    rejected: s.counts.geometry + s.counts.constraint + s.counts.accessibility,
    duplicates: s.counts.duplicate,
    generatedValid: s.counts.proposed - s.counts.geometry - s.counts.constraint - s.counts.accessibility,
    unique: s.candidates.length,
    generations: s.generation + 1,
    converged: s.converged,
    simulations: pool.evaluations - before,
    ms,
    discovered: s.candidates.some((c) => c.passed),
    confirmed: !!s.winner,
    seeds: 1 + s.seeds.length,
    winner: s.winner?.trial.name,
    exposure: s.winner ? ((s.winner.outcome!.stats.exposure - ref.exposure) / ref.exposure) * 100 : null,
    pairing: s.winner?.pairing && {
      mean: s.winner.pairing.exposure.mean,
      min: s.winner.pairing.exposure.min,
      max: s.winner.pairing.exposure.max,
    },
    reasons: s.verdict?.reasons,
    // Spearman rank correlation between the pre-simulation prior and the
    // measured exposure change. Negative means the prior predicts reductions.
    priorRho: (() => {
      const xs = s.candidates.filter((c) => c.outcome && !c.outcome.stopped)
      if (xs.length < 4) return null
      const rank = (v: number[]) => {
        const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0])
        const r = new Array(v.length)
        o.forEach(([, i], k) => (r[i] = k))
        return r as number[]
      }
      const a = rank(xs.map((c) => c.prior)),
        b = rank(xs.map((c) => c.outcome!.stats.exposure))
      const n = xs.length
      return 1 - (6 * a.reduce((t, x, i) => t + (x - b[i]) ** 2, 0)) / (n * (n * n - 1))
    })(),
    holdout: await holdoutTest(trial, s.winner?.trial, objective),
  }
}
const results: unknown[] = []
const fmt = (x: number | null | undefined) => (x === null || x === undefined ? '—' : (x > 0 ? '+' : '') + x.toFixed(1) + '%')
const line = (r: { confirmed: boolean; discovered: boolean; exposure: number | null; simulations: number; work: number; holdout: { passed: number; of: number } | null }) =>
  (r.confirmed ? 'CONFIRMED' : r.discovered ? 'found' : 'none').padEnd(9) +
  fmt(r.exposure).padStart(7) +
  String(r.simulations).padStart(4) + ' sims ' + r.work.toFixed(1).padStart(5) + ' runs' +
  (r.holdout ? ' hold ' + r.holdout.passed + '/5' : '        ')
const thorough = !process.argv.includes('live')
for (const c of cases) {
  const trial: Trial = { name: 'Current layout', scenario: base(c.venue), events: c.events, edits: [] }
  const a = await runLegacy(trial, c.mode)
  const objective = (process.argv.find((a) => a.startsWith('objective='))?.slice(10) ?? 'congestion') as Objective
  const b = await runV2(trial, c.mode, budgets.live, objective)
  const d = thorough ? await runV2(trial, c.mode, budgets.thorough, objective) : undefined
  results.push({ case: c.name, v1: a, live: b, thorough: d })
  console.log(c.name.padEnd(40), '| v1', line(a), '| live', line(b), d ? '| thorough ' + line(d) : '')
}
type One = { confirmed: boolean; discovered: boolean; simulations: number; work: number; exposure: number | null; holdout: { passed: number; of: number } | null }
const rs = results as Record<string, One | undefined>[]
const tally = (k: string) => {
  const xs = rs.map((r) => r[k]).filter((x): x is One => !!x)
  const conf = xs.filter((x) => x.confirmed)
  return {
    cases: xs.length,
    discovered: xs.filter((x) => x.discovered).length,
    confirmed: conf.length,
    meanSimulations: xs.reduce((s, x) => s + x.simulations, 0) / Math.max(1, xs.length),
    meanFullRunEquivalents: xs.reduce((s, x) => s + x.work, 0) / Math.max(1, xs.length),
    meanExposureConfirmed: conf.reduce((s, x) => s + (x.exposure ?? 0), 0) / Math.max(1, conf.length),
    holdout: xs.reduce((s, x) => s + (x.holdout?.passed ?? 0), 0) + '/' + xs.reduce((s, x) => s + (x.holdout?.of ?? 0), 0),
  }
}
const summary = { v1: tally('v1'), live: tally('live'), thorough: thorough ? tally('thorough') : null, budgets, workers: (pool as unknown as { workers: unknown[] }).workers.length }
console.log(JSON.stringify(summary, null, 1))
mkdirSync('dist-check', { recursive: true })
writeFileSync('dist-check/optimizer-bench.json', JSON.stringify({ summary, results }, null, 1))
await pool.close()
