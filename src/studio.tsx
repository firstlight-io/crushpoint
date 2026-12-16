import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowRight, Check, X, Minus, RotateCcw, Square } from 'lucide-react'
import { Plan } from './render'
import { Frame, path, steps, fmt } from './charts'
import {
  budgets,
  constraints,
  modeInfo,
  modeList,
  objectiveInfo,
  objectiveList,
  pareto,
  requiredConstraints,
  type Budget,
  type Candidate,
  type Hotspot,
  type Mode,
  type Objective,
  type Study,
} from './optimizer'
import { fixtureName, movable, type Venue } from './venue'
import type { Entry } from './analysis'
import { cellSize } from './engine'

const pct = (a: number, b: number) => (a ? ((b - a) / a) * 100 : 0)
const signed = (x: number, d = 1, unit = '%') => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(d) + unit
export function verdictOf(c: Candidate, s: Study) {
  if (s.winner === c) return { text: 'Confirmed', tone: 'good' }
  if (c.pairing) return { text: c.pairing.passed + '/' + c.pairing.rows.length + ' seeds', tone: c.accepted ? 'good' : 'warn' }
  if (s.finalists.includes(c)) return { text: 'Confirming', tone: 'live' }
  if (c.error) return { text: 'Failed', tone: 'bad' }
  if (c.outcome?.stopped) return { text: 'Stopped early', tone: 'dim' }
  if (c.passed) return { text: 'Qualifies', tone: 'good' }
  if (c.outcome) return { text: c.cached ? 'Cached' : 'Measured', tone: 'dim' }
  if (c.progress) return { text: 'Simulating', tone: 'live' }
  return { text: 'Queued', tone: 'dim' }
}
function useFlip(ref: React.RefObject<HTMLElement | null>, key: string) {
  const rects = useRef(new Map<string, DOMRect>())
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    for (const tile of el.querySelectorAll<HTMLElement>('[data-flip]')) {
      const id = tile.dataset.flip!,
        old = rects.current.get(id),
        cur = tile.getBoundingClientRect()
      if (old && !reduce && (Math.abs(old.left - cur.left) > 1 || Math.abs(old.top - cur.top) > 1))
        tile.animate([{ transform: 'translate(' + (old.left - cur.left) + 'px,' + (old.top - cur.top) + 'px)' }, { transform: 'none' }], {
          duration: 460,
          easing: 'cubic-bezier(.2,.8,.25,1)',
        })
      rects.current.set(id, cur)
    }
  }, [key])
}

// A-201 · Design brief. The measured congestion on the original layout, the
// permitted design space and the objective, chosen before any search runs.
export function Brief({
  venue,
  reference,
  hotspots,
  prepared,
  mode,
  objective,
  budget,
  setMode,
  setObjective,
  setBudget,
  start,
  events,
  planned,
  setPlanned,
}: {
  events: import('./venue').SimEvent[]
  planned: boolean
  setPlanned: (x: boolean) => void
  venue: Venue
  reference?: Entry
  hotspots: Hotspot[]
  prepared: { done: number; total: number }
  mode: Mode
  objective: Objective
  budget: Budget
  setMode: (m: Mode) => void
  setObjective: (o: Objective) => void
  setBudget: (b: Budget) => void
  start: () => void
}) {
  const f = reference?.outcome?.fields
  const scale = f ? Math.max(4, Math.max(...f.exposure) / (cellSize * cellSize)) : 1
  const ref = reference?.outcome?.stats
  const movables = venue.objects.filter(movable),
    fixed = venue.objects.filter((o) => !movable(o))
  const total = f ? f.exposure.reduce((a, b) => a + b, 0) : 0
  const labels = constraints(venue, venue).map((c) => c.label)
  return (
    <div className="page brief">
      <section className="briefPlan">
        <div className="plateHead">
          <h1>Where the crowd presses</h1>
          <p>
            {ref
              ? 'Exposure measured on the current layout, seed ' + reference!.trial.scenario.seed + '. ' + fmt(ref.exposure) + ' person-seconds at or above 3 people/m².'
              : 'Simulating the current layout with your recorded events…'}
          </p>
        </div>
        <div className="briefDrawing">
          <Plan
            venue={venue}
            frame={reference?.outcome ? { ...reference.outcome.peak, points: new Float32Array(0) } : reference?.progress}
            layers={[]}
            overlay={f ? { kind: 'exposure', field: f.exposure, cols: f.cols, rows: f.rows, scale } : undefined}
            hotspots={hotspots}
            interactive
            label={venue.name + ' plan with measured exposure and hotspots'}
          />
        </div>
        <ol className="hotspots">
          {hotspots.map((h) => (
            <li key={h.id}>
              <b>{h.id}</b>
              <span>
                {(h.share * 100).toFixed(0)}% of exposure within 1.5 m of ({h.x.toFixed(1)}, {h.y.toFixed(1)}) m
              </span>
            </li>
          ))}
          {ref && !hotspots.length && <li>No exposure above the threshold in this run.</li>}
          {total > 0 && <li className="muted">Search proposals are generated from these measurements and the editable geometry.</li>}
        </ol>
      </section>
      <section className="briefRules">
        {events.some((e) => 'door' in e) && (
          <>
            <h2>Which evening</h2>
            <div className="segmented scenario" role="radiogroup" aria-label="Scenario to optimize">
              <button role="radio" aria-checked={!planned} onClick={() => setPlanned(false)}>
                As recorded
                <small className="mono">
                  {events
                    .filter((e) => 'door' in e)
                    .map((e) => ('door' in e ? 'D' + (e.door + 1) + (e.closed ? ' blocked ' : ' reopened ') + (e.tick / 20).toFixed(1) + ' s' : ''))
                    .join(', ')}
                </small>
              </button>
              <button role="radio" aria-checked={planned} onClick={() => setPlanned(true)}>
                Planned evening
                <small className="mono">all exits open</small>
              </button>
            </div>
          </>
        )}
        <h2>What may change</h2>
        <div className="modes" role="radiogroup" aria-label="Permitted changes">
          {modeList.map((m) => (
            <button key={m} role="radio" aria-checked={mode === m} className={'mode ' + (mode === m ? 'on' : '')} onClick={() => setMode(m)}>
              <span className="letter">{modeInfo[m].letter}</span>
              <span className="modeText">
                <b>{modeInfo[m].title}</b>
                <small>{modeInfo[m].summary}</small>
              </span>
            </button>
          ))}
        </div>
        <ul className="keeps" aria-label="Constraints preserved in this mode">
          {labels.map((l) => {
            const kept = requiredConstraints(mode).includes(l)
            return (
              <li key={l} className={kept ? 'kept' : 'free'}>
                {kept ? <Check /> : <Minus />}
                {l}
                <span>{kept ? 'kept' : 'may change'}</span>
              </li>
            )
          })}
        </ul>
        <p className="inventory">
          Movable here: {movables.length ? movables.map(fixtureName).join(', ') : 'none'}.
          {fixed.length ? ' Fixed: ' + fixed.map(fixtureName).join(', ') + '.' : ''}
          {mode !== 'fixtures' && venue.seats.banks ? ' Seats may be re-laid, same count of ' + venue.seats.banks * venue.seats.rows * venue.seats.cols + '.' : ''}
        </p>
        <h2>Optimize for</h2>
        <div className="objectives" role="radiogroup" aria-label="Objective">
          {objectiveList.map((o) => (
            <button key={o} role="radio" aria-checked={objective === o} className={objective === o ? 'on' : ''} onClick={() => setObjective(o)}>
              <b>{objectiveInfo[o].title}</b>
              <small>{objectiveInfo[o].rule}</small>
            </button>
          ))}
        </div>
        <div className="budgetRow">
          <div className="segmented" role="radiogroup" aria-label="Search budget">
            {Object.values(budgets).map((b) => (
              <button key={b.name} role="radio" aria-checked={budget.name === b.name} onClick={() => setBudget(b)}>
                {b.name}
                <small className="mono">
                  {b.evaluations} + {b.seeds} seeds
                </small>
              </button>
            ))}
          </div>
          <button className="primary go" onClick={start} disabled={!reference?.outcome}>
            Search layouts <ArrowRight />
          </button>
        </div>
        <span className="muted mono small" aria-live="polite">
          {prepared.done < prepared.total ? 'Measuring the original on paired seeds · ' + prepared.done + ' of ' + prepared.total : 'Original measured on ' + prepared.total + ' paired seeds'}
        </span>
      </section>
    </div>
  )
}

export function Convergence({ s }: { s: Study }) {
  const max = Math.max(s.budget.evaluations, s.counts.evaluated, 1)
  const ys = s.history.map((h) => h.best)
  const lo = Math.min(0.6, ...ys) - 0.02,
    hi = 1.08
  const x = { min: 0, max, px: [30, 474] as [number, number] },
    y = { min: lo, max: hi, px: [74, 8] as [number, number] }
  const sx = (v: number) => x.px[0] + (v / max) * (x.px[1] - x.px[0]),
    sy = (v: number) => y.px[0] + ((Math.min(hi, v) - lo) / (hi - lo)) * (y.px[1] - y.px[0])
  const pts: [number, number][] = [[sx(0), sy(1)], ...s.history.map((h) => [sx(h.evaluations), sy(h.best)] as [number, number])]
  const gens = s.history.filter((h, i) => i && h.generation !== s.history[i - 1].generation)
  const line = s.objective === 'clearance' ? 0.95 : s.objective === 'balanced' ? 0.93 : 0.9
  return (
    <figure className="convergence">
      <figcaption>
        Best layout so far
        <small>relative to the original, lower is better</small>
      </figcaption>
       <Frame className="compact" width={480} height={100} x={x} y={y} xLabel="simulations" yLabel="" yFormat={(v) => v.toFixed(1)} yTicks={[0.6, 0.8, 1]} title="Best objective value against simulations run">
        <line className="limit" x1={x.px[0]} x2={x.px[1]} y1={sy(line)} y2={sy(line)} />
        <text className="limitText" x={x.px[0] + 6} y={sy(line) + 11} textAnchor="start">
          qualifying line {line.toFixed(2)}
        </text>
        {gens.map((g) => (
          <line key={g.evaluations} className="gen" x1={sx(g.evaluations - 0.5)} x2={sx(g.evaluations - 0.5)} y1={y.px[0]} y2={y.px[1]} />
        ))}
        <path className="series" d={steps(pts)} />
        {s.history.length > 0 && <circle className="head" cx={pts.at(-1)![0]} cy={pts.at(-1)![1]} r={3.5} />}
      </Frame>
    </figure>
  )
}
export function Tradeoffs({ s, leader, select }: { s: Study; leader?: Candidate; select: (c: Candidate) => void }) {
  const ref = s.reference.outcome?.stats
  const done = s.candidates.filter((c) => c.outcome && !c.outcome.stopped && c.outcome.stats.end !== null)
  if (!ref || ref.end === null) return <figure className="tradeoffs empty">Trade-offs appear when the original completes.</figure>
  const pts = done.map((c) => ({ c, ex: pct(ref.exposure, c.outcome!.stats.exposure), dt: c.outcome!.stats.end! - ref.end! }))
  const xr = Math.max(15, ...pts.map((p) => Math.abs(p.ex))),
    yr = Math.max(10, ...pts.map((p) => Math.abs(p.dt)))
  const x = { min: -xr, max: Math.min(xr, 40), px: [36, 474] as [number, number] },
    y = { min: -yr, max: yr, px: [74, 8] as [number, number] }
  const sx = (v: number) => x.px[0] + ((Math.min(x.max, v) - x.min) / (x.max - x.min)) * (x.px[1] - x.px[0]),
    sy = (v: number) => y.px[0] + ((v - y.min) / (y.max - y.min)) * (y.px[1] - y.px[0])
  const front = pareto(done, (c) => ({ exposure: c.outcome!.stats.exposure, end: c.outcome!.stats.end!, cost: c.cost }))
    .map((c) => pts.find((p) => p.c === c)!)
    .sort((a, b) => a.ex - b.ex)
  return (
    <figure className="tradeoffs">
      <figcaption>
        Trade-offs
        <small>exposure against last-out change · area = physical change · dashed = non-dominated</small>
      </figcaption>
 <Frame className="compact" width={480} height={100} x={x} y={y} xLabel="exposure change %" yLabel="" yTicks={[-Math.round(yr / 2), 0, Math.round(yr / 2)]} yFormat={(v) => (v > 0 ? '+' : '') + v.toFixed(0) + 's'} xFormat={(v) => (v > 0 ? '+' : '') + v.toFixed(0)} title="Candidates by exposure change and clearance change">
        <line className="zero" x1={sx(0)} x2={sx(0)} y1={y.px[0]} y2={y.px[1]} />
        <line className="zero" x1={x.px[0]} x2={x.px[1]} y1={sy(0)} y2={sy(0)} />
        <line className="limit" x1={sx(-10)} x2={sx(-10)} y1={y.px[0]} y2={y.px[1]} />
        {front.length > 1 && <path className="front" d={path(front.map((p) => [sx(p.ex), sy(p.dt)]))} />}
        {pts.map((p) => (
          <circle
            key={p.c.id}
            className={'pt ' + (p.c.passed ? 'pass' : '') + (p.c === leader ? ' lead' : '')}
            cx={sx(p.ex)}
            cy={sy(p.dt)}
            r={2.5 + Math.sqrt(p.c.cost) * 1.3}
            onClick={() => select(p.c)}
          >
            <title>{p.c.trial.name + ' · exposure ' + signed(p.ex) + ' · clearance ' + signed(p.dt, 1, ' s')}</title>
          </circle>
        ))}
      </Frame>
    </figure>
  )
}
function Metrics({ c, s }: { c: Candidate; s: Study }) {
  const ref = s.reference.outcome?.stats,
    m = c.outcome?.stats
  if (!ref || !m) return <div className="metrics">{c.progress ? 'Simulating ' + (c.progress.stats.tick / 20).toFixed(0) + ' s of 180' : 'Queued'}</div>
  if (c.outcome?.stopped)
    return (
      <div className="metrics">
        <span>
          Stopped at <b>{(c.outcome.stopped.tick / 20).toFixed(0)} s</b>
        </span>
        <span>exposure already above the original</span>
      </div>
    )
  return (
    <div className="metrics">
      <span>
        Exposure <b className={m.exposure < ref.exposure ? 'good' : 'bad'}>{signed(pct(ref.exposure, m.exposure))}</b>
      </span>
      <span>
        95% out <b>{m.t95 !== null && ref.t95 !== null ? signed(m.t95 - ref.t95, 1, ' s') : m.left ? m.left + ' inside' : '—'}</b>
      </span>
      <span>
        Last out <b>{m.end !== null && ref.end !== null ? signed(m.end - ref.end, 1, ' s') : '—'}</b>
      </span>
      <span>
        Change <b>{c.cost.toFixed(1)}</b>
      </span>
    </div>
  )
}
function Seeds({ c }: { c: Candidate }) {
  if (!c.confirm) return null
  const rows = c.pairing?.rows
  const n = c.confirm.length + 1
  return (
    <div className="seeds" aria-label={rows ? 'Met the rule on ' + c.pairing!.passed + ' of ' + rows.length + ' seeds' : 'Confirming on seeds'}>
      {Array.from({ length: n }, (_, i) => {
        const r = rows?.[i],
          e = i ? c.confirm![i - 1] : c
        const state = r ? (r.pass ? 'pass' : 'miss') : e.outcome ? 'done' : e.progress ? 'run' : ''
        return <i key={i} className={state} title={r ? 'Seed ' + r.seed + ': exposure ' + signed(r.exposure) + (r.why ? ' · ' + r.why : '') : 'Seed pending'} />
      })}
    </div>
  )
}
// A-202 · Search. Real simulations only: every plan shows its own run, every
// number comes from a completed or explicitly stopped simulation.
export function Studio({
  s,
  venue,
  compare,
  restart,
  stop,
}: {
  s: Study
  venue: Venue
  compare: (c: Candidate) => void
  restart: () => void
  stop: () => void
}) {
  const [picked, setPicked] = useState<Candidate>()
  const ref = s.reference.outcome?.stats
  const measured = s.candidates.filter((c) => c.outcome)
  const ranked = measured.slice().sort((a, b) => (a.score ?? 9) - (b.score ?? 9) || a.id - b.id)
  // Running first by progress, so the live slots show simulations underway.
  const running = s.candidates.filter((c) => !c.outcome && !c.error).sort((a, b) => Number(!!b.progress) - Number(!!a.progress) || a.id - b.id)
  const better = ranked.find((c) => (c.score ?? 9) < 1 && !c.outcome?.stopped)
  const leader = s.winner ?? better ?? (s.done ? ranked[0] : running[0] ?? ranked[0])
  const qualified = ranked.filter((c) => c.passed && c !== leader)
  // While a generation runs, the side shows simulations in progress; once
  // measured, it shows finalists and the best qualifying alternatives.
  const live = !s.done && running.filter((c) => c !== leader).length > 0
  const others = (
    live
      ? running.filter((c) => c !== leader)
      : [...s.finalists.filter((c) => c !== leader), ...qualified.filter((c) => !s.finalists.includes(c)), ...ranked.filter((c) => !c.passed && c !== leader)]
  ).slice(0, 3)
  const wall = useRef<HTMLDivElement>(null)
  // Reorder animation only once results settle; live slots change too often.
  useFlip(wall, s.done ? [leader?.id, ...others.map((c) => c.id)].join() : 'live')
  const show = picked ?? leader
  const stopped = s.candidates.filter((c) => c.outcome?.stopped).length
  const rejected = s.counts.geometry + s.counts.constraint + s.counts.accessibility
  const conf = s.finalists.flatMap((f) => f.confirm ?? [])
  return (
    <div className="page studio">
      <div className="studioHead">
        <div>
          <h1>
            {modeInfo[s.mode].letter} · {modeInfo[s.mode].title} <span>{objectiveInfo[s.objective].title}</span>
            <span className="scenarioTag">{s.reference.trial.events.some((e) => 'door' in e) ? 'as recorded' : 'all exits open'}</span>
          </h1>
          <p className={'phase ' + (s.winner ? 'good' : s.done ? '' : 'live')} aria-live="polite">
            {s.phase}
            {conf.length > 0 && !s.done ? ' · ' + conf.filter((e) => e.outcome).length + ' of ' + conf.length + ' confirmation runs' : ''}
          </p>
        </div>
        <dl className="counters" aria-label="Search progress">
          <div>
            <dt>Generation</dt>
            <dd>
              {s.generation + 1}
              <small>/{s.budget.generations}</small>
            </dd>
          </div>
          <div>
            <dt>Proposed</dt>
            <dd>{s.counts.proposed}</dd>
          </div>
          <div>
            <dt>Rejected</dt>
            <dd title={s.counts.geometry + ' geometry · ' + s.counts.constraint + ' constraints · ' + s.counts.accessibility + ' accessible route · ' + s.counts.duplicate + ' near-duplicates'}>{rejected + s.counts.duplicate}</dd>
          </div>
          <div>
            <dt>Simulated</dt>
            <dd>
              {s.counts.evaluated}
              <small>/{s.budget.evaluations}</small>
            </dd>
          </div>
        </dl>
        <div className="row">
          {!s.done ? (
            <button onClick={stop}>
              <Square /> Stop
            </button>
          ) : (
            <button onClick={restart}>
              <RotateCcw /> Recompute
            </button>
          )}
          {s.done && s.winner && (
            <button className="primary" onClick={() => compare(s.winner!)}>
              Compare with original <ArrowRight />
            </button>
          )}
        </div>
      </div>
      {s.done && s.verdict && (
        <div className={'verdict ' + (s.winner ? 'good' : '')}>
          <b>{s.winner ? 'Confirmed improvement' : 'No confirmed improvement'}</b>
          <span>{s.verdict.reasons.join(' ')}</span>
        </div>
      )}
      <div className="studioGrid" ref={wall}>
        <section className="leader">
          {show ? (
            <>
              <div className="leadHead">
                <div className="row spread">
                  <span className={'badge ' + verdictOf(show, s).tone}>
                    {show === leader ? (s.winner ? '' : s.done ? 'Best measured · ' : 'Leading · ') : 'Inspecting · '}
                    {verdictOf(show, s).text}
                  </span>
                  <Seeds c={show} />
                </div>
                <h2 title={show.trial.name}>{show.trial.name}</h2>
                <small>
                  #{show.id} · generation {show.generation + 1} · {show.note}
                </small>
              </div>
              <div className="leadPlan">
                <Plan venue={show.trial.scenario.venue} original={venue} frame={show.progress ?? show.outcome?.peak} edits={show.trial.edits} layers={['people', 'density']} interactive />
              </div>
              <div className="leadFoot">
                <Metrics c={show} s={s} />
                {show.outcome && s.done && (
                  <button className={show === s.winner ? 'primary' : ''} onClick={() => compare(show)}>
                    {show === s.winner ? 'Compare' : 'Compare as exploratory'} <ArrowRight />
                  </button>
                )}
                {picked && (
                  <button className="bare" onClick={() => setPicked(undefined)}>
                    Back to leader
                  </button>
                )}
              </div>
              {(() => {
                const all = constraints(venue, show.trial.scenario.venue),
                  req = requiredConstraints(s.mode),
                  kept = all.filter((k) => req.includes(k.label) && k.kept),
                  changed = all.filter((k) => !k.kept)
                return (
                  <p className="keptLine" title={all.map((k) => (k.kept ? '✓ ' : '✕ ') + k.label).join(String.fromCharCode(10))}>
                    <Check /> {kept.length} of {req.length} required constraints kept
                    {changed.length > 0 && (
                      <span className="changed">
                        {' '}
                        · {changed.map((k) => k.label).join(', ')} changed, permitted in mode {modeInfo[s.mode].letter}
                      </span>
                    )}
                  </p>
                )
              })()}
            </>
          ) : (
            <p className="muted">Measuring the original layout…</p>
          )}
        </section>
        <section className="side">
          <Convergence s={s} />
          <Tradeoffs s={s} leader={show} select={setPicked} />
          <div className="altHead">
            <b>{live ? 'Simulating now' : s.finalists.length ? 'Finalists and alternatives' : 'Next best'}</b>
          </div>
          <div className="alternatives">
            {others.map((c) => (
              <button key={c.id} data-flip={'c' + c.id} className="alt" onClick={() => setPicked(c)}>
                <div className="row spread">
                  <span className="mono">#{c.id}</span>
                  <span className={'badge ' + verdictOf(c, s).tone}>{verdictOf(c, s).text}</span>
                </div>
                <Plan venue={c.trial.scenario.venue} original={venue} frame={c.progress ?? c.outcome?.peak} edits={c.trial.edits} mini />
                <b>{c.trial.name}</b>
                <span className="mono small">
                  {c.outcome && ref && !c.outcome.stopped ? 'exposure ' + signed(pct(ref.exposure, c.outcome.stats.exposure)) : c.progress ? (c.progress.stats.tick / 20).toFixed(0) + ' s simulated' : verdictOf(c, s).text}
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
      <section className="population" aria-label="All simulated layouts">
        <div className="popHead">
          <b>Population</b>
          <span className="mono">
            {s.candidates.length} simulated · {stopped} stopped early · {s.counts.duplicate} near-duplicates skipped · {s.counts.geometry} geometry, {s.counts.constraint} constraint and {s.counts.accessibility} access rejections · {s.counts.cached} cached
          </span>
        </div>
        <div className="chips">
          {s.candidates.map((c) => {
            const v = verdictOf(c, s)
            const ex = c.outcome && ref && !c.outcome.stopped ? pct(ref.exposure, c.outcome.stats.exposure) : null
            return (
              <button
                key={c.id}
                className={'chip ' + v.tone + (c === show ? ' on' : '') + (s.finalists.includes(c) ? ' final' : '')}
                onClick={() => setPicked(c)}
                title={c.trial.name + ' · ' + v.text}
                aria-label={['G' + (c.generation + 1), ex === null ? (c.outcome?.stopped ? 'stop' : '') : signed(ex, 0), '· candidate ' + c.id + ', ' + c.trial.name + ', ' + v.text].filter(Boolean).join(' ')}
              >
                <span className="gen">G{c.generation + 1}</span>{' '}
                <span className="bar" style={{ ['--p' as string]: c.outcome ? 1 : (c.progress?.stats.tick ?? 0) / 3600 }} />{' '}
                <span className="val">{ex === null ? (c.outcome?.stopped ? 'stop' : '') : signed(ex, 0)}</span>
              </button>
            )
          })}
        </div>
      </section>
    </div>
  )
}
