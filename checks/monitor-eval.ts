/**
 * Honest evaluation for the Crushpoint Live sensor-only safety monitor.
 *
 * Tuning: seeds 0-19 ONLY (`npx tsx checks/monitor-eval.ts --tune`).
 * Held-out evaluation: seeds 100-139 (`npx tsx checks/monitor-eval.ts`),
 * writing dist-check/monitor-eval.json.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Engine, hz, type Metrics } from '../src/engine'
import { base, limit, woxsen, type Command } from '../src/venue'
import { Monitor, SensorBus, sensorLayout } from '../src/monitor'

type RunSummary = {
  metrics: Metrics
  blockedDetectedAt: Record<number, number>
  allBlockedAlerts: { door: number; t: number }[]
  hadCrushAlert: boolean
}

function simulateScenario(
  seed: number,
  blockDoor: number | null,
  blockAtSec: number,
  applyActions: boolean,
): RunSummary {
  const scenario = { ...base(woxsen), seed }
  const layout = sensorLayout(woxsen)
  const e = new Engine(scenario)
  const bus = new SensorBus(layout, woxsen, seed)
  const monitor = new Monitor(layout, woxsen)

  const blockTick = blockAtSec * hz
  const scheduled: { tick: number; cmd: Command }[] = []
  const seenCmds = new Set<string>()
  const blockedDetectedAt: Record<number, number> = {}
  const allBlockedAlerts: { door: number; t: number }[] = []
  const seenBlockedIds = new Set<string>()
  let hadCrushAlert = false

  // Step 1 second (20 ticks) at a time when no sub-second event is pending
  while (e.tick <= limit && e.left > 0) {
    if (blockDoor !== null && e.tick === blockTick) {
      e.apply({ door: blockDoor, closed: true })
    }

    if (applyActions && scheduled.length > 0) {
      for (let i = scheduled.length - 1; i >= 0; i--) {
        if (scheduled[i].tick === e.tick) {
          e.apply(scheduled[i].cmd)
          scheduled.splice(i, 1)
        }
      }
    }

    const r = bus.sample(e.snapshot())
    if (r) {
      const alerts = monitor.update(r)
      for (const a of alerts) {
        if (a.kind === 'crush') hadCrushAlert = true
        if (a.kind === 'blocked') {
          const m = /^blocked-D(\d+)$/.exec(a.id)
          const d = m ? Number(m[1]) - 1 : -1
          if (d >= 0 && blockedDetectedAt[d] === undefined) {
            blockedDetectedAt[d] = r.t
          }
          const key = `${a.id}@${a.since}`
          if (!seenBlockedIds.has(key)) {
            seenBlockedIds.add(key)
            allBlockedAlerts.push({ door: d, t: r.t })
          }
        }
        if (applyActions) {
          for (const act of a.actions) {
            const cmdKey = JSON.stringify(act.command)
            if (seenCmds.has(cmdKey)) continue
            seenCmds.add(cmdKey)
            if (act.kind === 'steward') {
              scheduled.push({ tick: e.tick + act.delay * hz, cmd: act.command })
            } else {
              e.apply(act.command)
            }
          }
        }
      }
    }

    if (e.tick >= limit || e.left === 0) break
    e.step(hz)
  }

  return {
    metrics: e.metrics(),
    blockedDetectedAt,
    allBlockedAlerts,
    hadCrushAlert,
  }
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

function percentile(xs: number[], p: number): number {
  if (xs.length === 0) return 0
  const s = [...xs].sort((a, b) => a - b)
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))
  return s[idx]
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}

function runSuite(seedStart: number, seedEnd: number, isTune: boolean) {
  const t0 = performance.now()
  const seeds: number[] = []
  for (let s = seedStart; s <= seedEnd; s++) seeds.push(s)
  const doorCount = woxsen.doors.length
  const blockAtSec = 10

  // 1. Baseline runs (no blockage)
  let falseBlockedAlarms = 0
  let runsWithFalseBlocked = 0
  let runsWithCrushAlert = 0
  const falseByDoor: Record<string, number> = {}
  for (let d = 0; d < doorCount; d++) falseByDoor[`D${d + 1}`] = 0

  for (const seed of seeds) {
    const res = simulateScenario(seed, null, blockAtSec, false)
    if (res.allBlockedAlerts.length > 0) {
      runsWithFalseBlocked++
      falseBlockedAlarms += res.allBlockedAlerts.length
      for (const fb of res.allBlockedAlerts) {
        const k = `D${fb.door + 1}`
        if (k in falseByDoor) falseByDoor[k]++
      }
    }
    if (res.hadCrushAlert) runsWithCrushAlert++
  }

  // 2. Blocked runs + paired effect (with actions vs without actions)
  let totalBlockedRuns = 0
  let totalDetected = 0
  const allDetectTimes: number[] = []
  const perDoorBlocked: Record<string, { runs: number; detected: number; median_detect_s: number }> = {}

  let totalPairs = 0
  const incomplete = { end_with: 0, end_without: 0, t95_with: 0, t95_without: 0 }
  let improvedExposure = 0
  let worseExposure = 0
  const allExpPct: number[] = []
  const allT95Diff: number[] = []
  const allEndDiff: number[] = []
  const perDoorEffect: Record<string, { median_exposure_change_pct: number; median_end_change_s: number }> = {}

  for (let d = 0; d < doorCount; d++) {
    const dName = `D${d + 1}`
    const doorDetectTimes: number[] = []
    const doorExpPct: number[] = []
    const doorEndDiff: number[] = []
    let doorDetected = 0

    for (const seed of seeds) {
      totalBlockedRuns++
      totalPairs++

      const without = simulateScenario(seed, d, blockAtSec, false)
      const withAct = simulateScenario(seed, d, blockAtSec, true)

      const detT = without.blockedDetectedAt[d]
      if (detT !== undefined && detT >= blockAtSec) {
        totalDetected++
        doorDetected++
        const dt = detT - blockAtSec
        allDetectTimes.push(dt)
        doorDetectTimes.push(dt)
      }

      const expBase = without.metrics.exposure
      const expNew = withAct.metrics.exposure
      const expPct = expBase > 0 ? ((expNew - expBase) / expBase) * 100 : 0
      allExpPct.push(expPct)
      doorExpPct.push(expPct)
      if (expNew < expBase - 1e-6) improvedExposure++
      else if (expNew > expBase + 1e-6) worseExposure++

      if (without.metrics.end === null) incomplete.end_without++
      if (withAct.metrics.end === null) incomplete.end_with++
      if (without.metrics.t95 === null) incomplete.t95_without++
      if (withAct.metrics.t95 === null) incomplete.t95_with++
      const t95Base = without.metrics.t95 ?? limit / hz
      const t95New = withAct.metrics.t95 ?? limit / hz
      allT95Diff.push(t95New - t95Base)

      const endBase = without.metrics.end ?? limit / hz
      const endNew = withAct.metrics.end ?? limit / hz
      const endDiff = endNew - endBase
      allEndDiff.push(endDiff)
      doorEndDiff.push(endDiff)
    }

    perDoorBlocked[dName] = {
      runs: seeds.length,
      detected: doorDetected,
      median_detect_s: round2(median(doorDetectTimes)),
    }
    perDoorEffect[dName] = {
      median_exposure_change_pct: round2(median(doorExpPct)),
      median_end_change_s: round2(median(doorEndDiff)),
    }
  }

  const elapsedS = round2((performance.now() - t0) / 1000)
  const report = {
    date: new Date().toISOString().slice(0, 10),
    venue: woxsen.name,
    tuning_seeds: [0, 19],
    eval_seeds: [seedStart, seedEnd],
    blocked: {
      runs: totalBlockedRuns,
      detected: totalDetected,
      detection_rate: round2(totalDetected / Math.max(1, totalBlockedRuns)),
      median_detect_s: round2(median(allDetectTimes)),
      p90_detect_s: round2(percentile(allDetectTimes, 90)),
      per_door: perDoorBlocked,
    },
    baseline: {
      runs: seeds.length,
      false_blocked_alarms: falseBlockedAlarms,
      runs_with_false_blocked: runsWithFalseBlocked,
      runs_with_crush_alert: runsWithCrushAlert,
    },
    effect: {
      pairs: totalPairs,
      incomplete,
      improved_exposure: improvedExposure,
      worse_exposure: worseExposure,
      median_exposure_change_pct: round2(median(allExpPct)),
      median_t95_change_s: round2(median(allT95Diff)),
      median_end_change_s: round2(median(allEndDiff)),
      per_door: perDoorEffect,
    },
    elapsed_s: elapsedS,
  }

  if (isTune) {
    console.log(`=== TUNING RUN (seeds ${seedStart}-${seedEnd}) ===`)
    console.log('False blocked alarms by door:', falseByDoor)
  } else {
    const outDir = join(process.cwd(), 'dist-check')
    mkdirSync(outDir, { recursive: true })
    const outPath = join(outDir, 'monitor-eval.json')
    writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
    console.log(`Wrote ${outPath}`)
  }

  console.log(
    [
      `Monitor evaluation (${report.venue}, seeds ${seedStart}-${seedEnd}, ${elapsedS}s):`,
      `  Blocked detection: ${report.blocked.detected}/${report.blocked.runs} (${(report.blocked.detection_rate * 100).toFixed(1)}%), median ${report.blocked.median_detect_s}s, p90 ${report.blocked.p90_detect_s}s`,
      `  Per door: ` +
        Object.entries(perDoorBlocked)
          .map(([k, v]) => `${k} ${v.detected}/${v.runs} (${v.median_detect_s}s)`)
          .join(' · '),
      `  Baseline (${report.baseline.runs} runs): ${report.baseline.false_blocked_alarms} false blocked alarms (${report.baseline.runs_with_false_blocked} runs), ${report.baseline.runs_with_crush_alert} runs with crush alert`,
      `  Paired effect (${report.effect.pairs} pairs): ${report.effect.improved_exposure} improved exposure, ${report.effect.worse_exposure} worse, median exposure ${report.effect.median_exposure_change_pct}%, t95 ${report.effect.median_t95_change_s}s, end ${report.effect.median_end_change_s}s`,
      `  Effect per door: ` +
        Object.entries(perDoorEffect)
          .map(([k, v]) => `${k} exp ${v.median_exposure_change_pct}% / end ${v.median_end_change_s}s`)
          .join(' · '),
    ].join('\n'),
  )
}

const isTune = process.argv.includes('--tune')
if (isTune) {
  runSuite(0, 19, true)
} else {
  runSuite(100, 139, false)
}
