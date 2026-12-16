import evaluation from './evidence/monitor-eval.json'
import { useEffect, useMemo, useState } from 'react'
import { Frame, path, fmt } from './charts'
import { Pool } from './runtime'
import { speedFactor } from './engine'
import { acceptance, budgets, type Candidate, type Study } from './optimizer'
import { festival, limit, type Venue } from './venue'
import type { Entry, Outcome, Trial } from './analysis'
import bench from './evidence/optimizer-bench.json'

const room = (width: number, n: number): Venue => ({
  ...festival,
  name: width + ' m door',
  site: undefined,
  w: 12,
  h: 10,
  n,
  doors: [{ side: 'S', at: 6, width }],
  objects: [],
})
const trial = (v: Venue, name = v.name, params?: Trial['scenario']['params']): Trial => ({
  name,
  scenario: { venue: v, seed: 41821, bias: true, ...(params ? { params } : {}) },
  events: [],
  edits: [],
})
// Flow through the 10th to 90th percentile of evacuees, from the 5 s curve
// with linear interpolation between samples.
function steadyFlow(o: Outcome, n: number) {
  const at = (target: number) => {
    const c = o.curve
    for (let i = 1; i < c.length; i++)
      if (n - c[i].left >= target) {
        const a = n - c[i - 1].left,
          b = n - c[i].left
        return (c[i - 1].tick + ((target - a) / Math.max(1, b - a)) * (c[i].tick - c[i - 1].tick)) / 20
      }
    return null
  }
  const t10 = at(0.1 * n),
    t90 = at(0.9 * n)
  return t10 !== null && t90 !== null && t90 > t10 ? (0.8 * n) / (t90 - t10) : null
}
function Section({ id, title, kind, children }: { id: string; title: string; kind: string; children: React.ReactNode }) {
  return (
    <section className="labSection" aria-labelledby={id}>
      <header>
        <h2 id={id}>{title}</h2>
        <span className="kind">{kind}</span>
      </header>
      {children}
    </section>
  )
}
// A-401 · Evidence. Each section states which of the four kinds of evidence it
// is: software verification, synthetic benchmark, comparison with published
// experiments, or real-world validation (none performed).
export function Lab({ reference, study, proposal }: { reference?: Entry; study?: Study; proposal?: Entry | Candidate }) {
  const [doors, setDoors] = useState<Entry[]>([])
  const [sens, setSens] = useState<{ name: string; pair: Entry[] }[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const pool = new Pool(4)
    const items = [0.9, 1.2, 1.6, 2.0, 2.4].map((w) => ({ trial: trial(room(w, 150)) }) as Entry)
    const update = () => setDoors([...items])
    update()
    void pool.run(items, update, false, false)
    return () => pool.cancel()
  }, [])
  const runSensitivity = () => {
    if (!reference || !proposal) return
    setBusy(true)
    const pool = new Pool()
    const base = reference.trial,
      alt = proposal.trial
    const n = base.scenario.venue.n
    const seats = (v: Venue) => (v.seats.banks ? v.seats.banks * v.seats.rows * v.seats.cols : Infinity)
    const conditions: { name: string; patch: (t: Trial) => Trial }[] = [
      { name: 'As modelled', patch: (t) => t },
      { name: 'Walking speed −15%', patch: (t) => ({ ...t, scenario: { ...t.scenario, params: { ...t.scenario.params, speed: 0.85 } } }) },
      { name: 'Walking speed +15%', patch: (t) => ({ ...t, scenario: { ...t.scenario, params: { ...t.scenario.params, speed: 1.15 } } }) },
      { name: 'Reaction delay ×0.5', patch: (t) => ({ ...t, scenario: { ...t.scenario, params: { ...t.scenario.params, delay: 0.5 } } }) },
      { name: 'Reaction delay ×1.5', patch: (t) => ({ ...t, scenario: { ...t.scenario, params: { ...t.scenario.params, delay: 1.5 } } }) },
      { name: 'Entrance preference ×2', patch: (t) => ({ ...t, scenario: { ...t.scenario, params: { ...t.scenario.params, familiarity: 2 } } }) },
      { name: 'Attendance −10%', patch: (t) => ({ ...t, scenario: { ...t.scenario, venue: { ...t.scenario.venue, n: Math.round(n * 0.9) } } }) },
      ...(seats(base.scenario.venue) >= Math.round(n * 1.1) && seats(alt.scenario.venue) >= Math.round(n * 1.1)
        ? [{ name: 'Attendance +10%', patch: (t: Trial) => ({ ...t, scenario: { ...t.scenario, venue: { ...t.scenario.venue, n: Math.round(n * 1.1) } } }) }]
        : []),
    ]
    const rows = conditions.map((c) => ({ name: c.name, pair: [{ trial: c.patch(base) }, { trial: c.patch(alt) }] as Entry[] }))
    const update = () => setSens(rows.map((r) => ({ ...r })))
    update()
    void pool.run(rows.flatMap((r) => r.pair), update, false, false).then(() => {
      setBusy(false)
      pool.cancel()
    })
  }
  const speeds = reference?.outcome?.speeds
  const out = reference?.outcome
  const fd = useMemo(() => {
    const pts: [number, number][] = []
    for (let r = 0.1; r <= 5.4; r += 0.05) pts.push([r, 1.34 * speedFactor(r)])
    return pts
  }, [])
  const seedRows = (study?.winner ?? study?.finalists[0])?.pairing?.rows
  return (
    <div className="page lab">
      <div className="labIntro">
        <h1>Evidence</h1>
        <p>
          What the engine has been checked against, and what it has not. Software verification and synthetic benchmarks show the code does what it claims. Comparison with published experiments checks plausibility. No real-world validation against a Woxsen crowd has been performed.
        </p>
      </div>
      <Section id="lab-monitor" title="Live monitor" kind="Synthetic benchmark">
        <p>{evaluation.venue} · Seeds {evaluation.eval_seeds.join('–')} · One exit blocked at 10 s. The monitor detected {evaluation.blocked.detected} of {evaluation.blocked.runs} blockages. Median delay was {evaluation.blocked.median_detect_s} s and the 90th percentile was {evaluation.blocked.p90_detect_s} s. There were {evaluation.baseline.false_blocked_alarms} false blockage alerts in {evaluation.baseline.runs} unblocked runs.</p>
        <table>
          <thead><tr><th>Exit</th><th>Detected</th><th>Median delay</th><th>Exposure change</th><th>Last out change</th></tr></thead>
          <tbody>{Object.entries(evaluation.blocked.per_door).map(([name, row]) => {
            const effect = evaluation.effect.per_door[name as keyof typeof evaluation.effect.per_door]
            return <tr key={name}><th scope="row">{name}</th><td>{row.detected}/{row.runs}</td><td>{row.median_detect_s} s</td>
              <td>{effect.median_exposure_change_pct}%</td><td className={effect.median_end_change_s > 0 ? 'worse' : ''}>{effect.median_end_change_s > 0 ? '+' : ''}{effect.median_end_change_s} s</td></tr>
          })}</tbody>
        </table>
        <p>Across {evaluation.effect.pairs} matched runs, Auto reduced exposure in {evaluation.effect.improved_exposure} and increased it in {evaluation.effect.worse_exposure}. Median changes were {evaluation.effect.median_exposure_change_pct}% exposure, {evaluation.effect.median_t95_change_s} s to 95% out and {evaluation.effect.median_end_change_s} s to last out. Positive times mean slower clearance.</p>
        <p>Each pair uses the same seed and blockage. Auto announces the nearest exit immediately and sends a steward who arrives 15 s after dispatch. Each command runs once. At 180 s, {evaluation.effect.incomplete.end_without} runs without actions and {evaluation.effect.incomplete.end_with} with actions were still incomplete. Their last-out time is capped at 180 s. These results apply to this simulated test only.</p>
      </Section>
      <Section id="lab-fd" title="Speed against local density" kind="Comparison with published relation">
        <p>
          The engine slows each walker by Weidmann’s relation, v = v₀[1 − exp(−γ(1/ρ − 1/ρmax))] with γ = 1.91 m⁻² and ρmax = 5.4 m⁻², floored at 20% of desired speed. Points are realized speeds sampled every 5 s in the current run, binned by neighbours within 0.8 m.
        </p>
        <Frame width={560} height={230} x={{ min: 0, max: 6, px: [44, 540] }} y={{ min: 0, max: 1.8, px: [200, 16] }} xLabel="neighbour density, people/m²" yLabel="speed, m/s" yFormat={(v) => v.toFixed(1)} title="Speed against density: Weidmann curve and engine samples">
          <path className="ref" d={path(fd.map(([r, v]) => [44 + (r / 6) * 496, 200 - (v / 1.8) * 184]))} />
          <g className="key" transform="translate(360 30)">
            <circle className="pt pass" cx={0} cy={0} r={4} />
            <text x={10} y={4}>
              realized walker speed
            </text>
            <circle className="pt" cx={0} cy={18} r={2.5} />
            <text x={10} y={22}>
              speed law for the same walkers
            </text>
            <line className="ref" x1={-6} x2={6} y1={36} y2={36} />
            <text x={10} y={40}>
              Weidmann, v₀ = 1.34 m/s
            </text>
          </g>
          {speeds?.map((b, i) =>
            b.count ? (
              <g key={i}>
                <circle className="pt pass" cx={44 + ((i + 0.5) / 6) * 496} cy={200 - (b.observed / b.count / 1.8) * 184} r={4} />
                <circle className="pt" cx={44 + ((i + 0.5) / 6) * 496} cy={200 - (b.target / b.count / 1.8) * 184} r={2.5} />
              </g>
            ) : null,
          )}
        </Frame>
        <table>
          <thead>
            <tr>
              <th>Neighbours /m²</th>
              <th>Samples</th>
              <th>Speed law m/s</th>
              <th>Realized m/s</th>
            </tr>
          </thead>
          <tbody>
            {speeds?.map((r, i) => (
              <tr key={i}>
                <td>{i === 5 ? '5+' : i + '–' + (i + 1)}</td>
                <td>{r.count}</td>
                <td>{r.count ? (r.target / r.count).toFixed(2) : '—'}</td>
                <td>{r.count ? (r.observed / r.count).toFixed(2) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">Curve: v₀ = 1.34 m/s, the published mean. Engine walkers draw individual desired speeds of 1.06–1.63 m/s. Realized speed falls below the law where walls, queues and collision constraints act.</p>
      </Section>
      <Section id="lab-flow" title="Flow through a single door" kind="Synthetic benchmark · published comparison">
        <p>150 people leave a 12 × 10 m room through one door. Flow is measured between the 10th and 90th percentile of evacuees.</p>
        <table>
          <thead>
            <tr>
              <th>Door width</th>
              <th>Flow, people/s</th>
              <th>Specific flow, per m·s</th>
              <th>Clear</th>
            </tr>
          </thead>
          <tbody>
            {doors.map((e) => {
              const w = e.trial.scenario.venue.doors[0].width,
                j = e.outcome ? steadyFlow(e.outcome, 150) : null
              return (
                <tr key={w}>
                  <td>{w.toFixed(1)} m</td>
                  <td>{j === null ? (e.outcome ? '—' : 'Running') : j.toFixed(2)}</td>
                  <td>{j === null ? '—' : (j / w).toFixed(2)}</td>
                  <td>{e.outcome?.stats.end ? e.outcome.stats.end.toFixed(1) + ' s' : '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="muted small">
          Seyfried et al. (2009) measured bottleneck flow growing with width. A re-analysis of their data draws a constant specific flow of about 1.9 per m·s through it (secondary source). Controlled experiments use motivated, rehearsed participants, so this is a plausibility check, not a calibration.
        </p>
      </Section>
      <Section id="lab-seeds" title="Paired seeds" kind="Synthetic benchmark">
        {seedRows ? (
          <>
            <p>
              Each seed changes every walker’s speed, size, delay and entrance familiarity. Original and proposal share the seed, so each pair sees the same crowd. Discovery used the first seed; the rest are fresh and fixed in advance.
            </p>
            <Frame width={560} height={170} x={{ min: -0.5, max: seedRows.length - 0.5, px: [44, 540] }} y={{ min: Math.min(-40, ...seedRows.map((r) => r.exposure)) - 5, max: Math.max(10, ...seedRows.map((r) => r.exposure)) + 5, px: [140, 16] }} xLabel="seed" yLabel="exposure change, %" xTicks={seedRows.map((_, i) => i)} xFormat={(i) => String(seedRows[i]?.seed ?? '')} yFormat={(v) => (v > 0 ? '+' : '') + v.toFixed(0)} title="Paired exposure change by seed">
              {(() => {
                const lo = Math.min(-40, ...seedRows.map((r) => r.exposure)) - 5,
                  hi = Math.max(10, ...seedRows.map((r) => r.exposure)) + 5
                const sy = (v: number) => 140 - ((v - lo) / (hi - lo)) * 124,
                  sx = (i: number) => 44 + ((i + 0.5) / seedRows.length) * 496
                return (
                  <>
                    <line className="limit" x1={44} x2={540} y1={sy(-10)} y2={sy(-10)} />
                    <line className="zero" x1={44} x2={540} y1={sy(0)} y2={sy(0)} />
                    {seedRows.map((r, i) => (
                      <g key={r.seed}>
                        <line className="stem" x1={sx(i)} x2={sx(i)} y1={sy(0)} y2={sy(r.exposure)} />
                        <circle className={'pt ' + (r.pass ? 'pass' : 'miss')} cx={sx(i)} cy={sy(r.exposure)} r={4.5}>
                          <title>{r.seed + ': ' + r.exposure.toFixed(1) + '%' + (r.why ? ' · ' + r.why : '')}</title>
                        </circle>
                      </g>
                    ))}
                  </>
                )
              })()}
            </Frame>
            {(() => {
              const p = (study!.winner ?? study!.finalists[0]).pairing!
              return (
                <p className="mono small">
                  {p.rows.length} seeds · met rule {p.passed} · lower exposure {p.improved} · completed {p.complete} · exposure change mean {p.exposure.mean.toFixed(1)}% median {p.exposure.median.toFixed(1)}% range {p.exposure.min.toFixed(1)} to {p.exposure.max.toFixed(1)}% SD {p.exposure.sd.toFixed(1)}
                </p>
              )
            })()}
            <p className="muted small">Six to ten seeds describe variation; they do not establish statistical significance.</p>
          </>
        ) : (
          <p className="muted">Run a layout search to see paired seed results.</p>
        )}
      </Section>
      <Section id="lab-rule" title="Why confirmation uses all fresh seeds but one" kind="Method">
        <p>
          If a layout meets the rule on one fresh seed with probability p, the cp-1 rule (both of two fresh seeds) accepted it with probability p². The cp-2 rule needs five fresh seeds with at most one miss, plus the rule on seed averages and no seed worse than the original. Its acceptance, 5p⁴(1 − p) + p⁵ before the extra conditions, is lower for every p under 0.65, so marginal layouts are rejected more often, and consistent ones survive a single noisy seed.
        </p>
        <Frame width={560} height={200} x={{ min: 0, max: 1, px: [44, 540] }} y={{ min: 0, max: 1, px: [170, 16] }} xLabel="chance of meeting the rule on one seed, p" yLabel="chance of confirmation" xFormat={(v) => v.toFixed(1)} yFormat={(v) => v.toFixed(1)} title="Acceptance probability of the cp-1 and cp-2 confirmation rules">
          <path className="ref" d={path(Array.from({ length: 101 }, (_, i) => [44 + i * 4.96, 170 - (i / 100) ** 2 * 154]))} />
          <path className="series" d={path(Array.from({ length: 101 }, (_, i) => [44 + i * 4.96, 170 - acceptance(i / 100, budgets.live.seeds) * 154]))} />
          <text className="legendText" x={300} y={72}>
            cp-2: 4 of 5 fresh
          </text>
          <text className="legendText ref" x={150} y={150}>
            cp-1: 2 of 2 fresh
          </text>
        </Frame>
      </Section>
      <Section id="lab-bench" title="Optimizer benchmark" kind="Synthetic benchmark">
        <p>
          {bench.summary.v1.cases} scenarios: Woxsen venues, the synthetic presets and procedurally generated venues the optimizer was not tuned on. Both methods use the same engine and seeds. Winners are re-tested on five holdout seeds neither search saw.
        </p>
        <table>
          <thead>
            <tr>
              <th>Method</th>
              <th>Fresh seeds</th>
              <th>Found</th>
              <th>Confirmed</th>
              <th>Robust on holdout</th>
              <th>Holdout seed tests</th>
              <th>Mean runs</th>
            </tr>
          </thead>
          <tbody>
            {(
              [
                ['cp-1 two-stage search', 2, bench.summary.v1],
                ['cp-2 adaptive, live', 5, bench.summary.live],
                ['cp-2 adaptive, thorough', 9, bench.summary.thorough],
              ] as const
            ).map(([name, seeds, r]) => (
              <tr key={name}>
                <td>{name}</td>
                <td>{seeds}</td>
                <td>
                  {r.discovered} / {r.cases}
                </td>
                <td>{r.confirmed}</td>
                <td>
                  {r.robust} of {r.confirmed}
                </td>
                <td>{r.holdout}</td>
                <td>{r.meanSimulations.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small">
          Robust: the confirmed winner met the rule on at least four of five holdout seeds. cp-1 confirms more layouts because it asks for less evidence. {bench.summary.v1.confirmed - bench.summary.v1.robust} of its {bench.summary.v1.confirmed} confirmations failed that test; {bench.summary.live.confirmed - bench.summary.live.robust} of {bench.summary.live.confirmed} live and {bench.summary.thorough.confirmed - bench.summary.thorough.robust} of {bench.summary.thorough.confirmed} thorough cp-2 confirmations did. Seed-based confirmation reduces, but does not remove, the chance of a lucky result. Reproduce with npm run bench:optimizer.
        </p>
      </Section>
      <Section id="lab-sens" title="Sensitivity to assumptions" kind="Synthetic benchmark">
        {proposal ? (
          <>
            <p>The proposal and the original are re-run under changed behavioural assumptions, same seed. A robust improvement keeps its sign across reasonable ranges.</p>
            <button onClick={runSensitivity} disabled={busy}>
              {busy ? 'Running ' + sens.flatMap((r) => r.pair).filter((e) => e.outcome).length + ' of ' + sens.length * 2 : sens.length ? 'Run again' : 'Run sensitivity study'}
            </button>
            {sens.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>Condition</th>
                    <th>Original exposure</th>
                    <th>Proposal</th>
                    <th>Change</th>
                    <th>Clearance change</th>
                  </tr>
                </thead>
                <tbody>
                  {sens.map((r) => {
                    const [a, b] = r.pair.map((e) => e.outcome?.stats)
                    const ch = a && b && a.exposure ? ((b.exposure - a.exposure) / a.exposure) * 100 : null
                    return (
                      <tr key={r.name}>
                        <td>{r.name}</td>
                        <td>{a ? fmt(a.exposure) : '…'}</td>
                        <td>{b ? fmt(b.exposure) : '…'}</td>
                        <td className={ch === null ? '' : ch <= -10 ? 'good' : ch < 0 ? '' : 'bad'}>{ch === null ? '…' : (ch > 0 ? '+' : '') + ch.toFixed(1) + '%'}</td>
                        <td>{a?.end != null && b?.end != null ? (b.end - a.end > 0 ? '+' : '') + (b.end - a.end).toFixed(1) + ' s' : a && b ? 'incomplete' : '…'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
          </>
        ) : (
          <p className="muted">Open a comparison to test the proposal under changed assumptions.</p>
        )}
      </Section>
      <Section id="lab-repro" title="Determinism and replay" kind="Software verification">
        <ul className="checks">
          <li>Identical inputs give identical state hashes in the browser worker and in Node (npm run replay).</li>
          <li>Seeking to any tick from a checkpoint reproduces the exact state of a full replay.</li>
          <li>Six physics anchors from cp-1 reproduce bit for bit after the cp-2 performance changes.</li>
          <li>Every person is checked against walls, seating and fixtures on every tick in the test suite.</li>
          <li>Stale worker messages from a cancelled search are discarded by epoch.</li>
          {out && (
            <li className="mono small">
              Current reference · {out.hash} · {(out.stats.tick / 20).toFixed(0)} s of {limit / 20} s
            </li>
          )}
        </ul>
      </Section>
      <Section id="lab-limits" title="Limits of the model" kind="Disclosure">
        <ul className="limits">
          <li>Walkers choose exits by distance, nearby queue, a switching penalty and, if enabled, familiarity with the main entrance. They know of door changes instantly.</li>
          <li>Reaction delays are drawn uniformly from 0.2 to 4.1 s. Real pre-movement times after an announcement are often much longer and more varied.</li>
          <li>Separation between bodies is soft, so bodies can overlap at high density. Crowd forces and falls are not modelled.</li>
          <li>Routes use a 0.25 m grid and 20 Hz steps. Geometry is a single floor with rectangular rooms, seating banks and fixtures.</li>
          <li>No smoke, stairs, groups, external queues, mobility aids or individual accessibility needs. The accessible-route check tests 0.9 m clear widths only.</li>
          <li>Exposure counts person-seconds at or above 3 people/m², including seated people waiting in dense rows. The threshold is an experimental criterion, not a safety limit.</li>
          <li>Woxsen geometry is estimated from a reported 644 m² carpet area. Doors, stage, seating and fixtures are assumptions. Nothing has been calibrated against observations on campus.</li>
          <li>Results compare layouts under shared assumptions. They do not certify occupancy, predict evacuation times or establish that a layout is safe.</li>
        </ul>
      </Section>
      <Section id="lab-refs" title="References" kind="Sources">
        <ol className="refs">
          <li>Ronchi E., Kuligowski E. D., Reneke P. A., Peacock R. D., Nilsson D. The process of verification and validation of building fire evacuation models. NIST Technical Note 1822, 2013.</li>
          <li>ISO 20414:2020. Fire safety engineering — Verification and validation protocol for building fire evacuation models. Cited for test structure only; no compliance is claimed.</li>
          <li>Weidmann U. Transporttechnik der Fussgänger. Schriftenreihe des IVT 90, ETH Zürich, 1993.</li>
          <li>Seyfried A., Passon O., Steffen B., Boltes M., Rupprecht T., Klingsch W. New insights into pedestrian flow through bottlenecks. Transportation Science 43(3), 395–406, 2009.</li>
          <li>JuPedSim documentation, Forschungszentrum Jülich, for verification-test structure and terminology.</li>
          <li>Woxsen University infrastructure listing (CollegeBatch): auditorium carpet area about 644 m²; four conference halls seating over 100.</li>
          <li>OpenStreetMap contributors. Woxsen University campus boundary and NH 65 alignment, ODbL 1.0.</li>
        </ol>
      </Section>
    </div>
  )
}
