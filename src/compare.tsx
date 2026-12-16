import { lazy, Suspense, useMemo, useState } from 'react'
import { Plan, createAxonSync, fitCamera, type Camera, type Layer } from './render'
import { difference, region, cellArea } from './fields'
import { fieldShape, type Snapshot } from './engine'
import type { Entry, Outcome, Trial } from './analysis'
import { describeChanges, type Candidate, type ChangeRow, type Study } from './optimizer'
import { fmt } from './charts'

const Axon = lazy(() => import('./axon'))

export type CompareMode = 'side' | 'wipe' | 'difference'
const signed = (x: number, d = 1, unit = '%') => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toFixed(d) + unit
const secs = (s: number | null) => (s === null ? 'incomplete' : s.toFixed(1) + ' s')

// Numbered schedule of what differs between the original and the proposal,
// computed from the two geometries. Numbers match the badges on the plan.
export function ChangeList({ rows }: { rows: ChangeRow[] }) {
  if (!rows.length) return <p className="changeList none">No geometry differs from the original.</p>
  return (
    <ol className="changeList" aria-label="What changed from the original">
      {rows.map((r) => (
        <li key={r.n}>
          <b className="n">{r.n}</b>
          <span className="el">{r.element}</span>
          <span className="mono from">{r.from}</span>
          <span className="to" aria-label="changed to">
            →
          </span>
          <span className="mono">{r.to}</span>
          <small className={r.structural ? 'warn' : ''}>{r.detail}</small>
        </li>
      ))}
    </ol>
  )
}
export function Deltas({ a, b, seeds }: { a: Outcome['stats']; b: Outcome['stats']; seeds?: { passed: number; of: number } }) {
  const d = (x: number | null, y: number | null) => (x === null || y === null ? secs(x) + ' → ' + secs(y) : signed(y - x, 1, ' s'))
  return (
    <div className="deltas" role="group" aria-label="Full-run differences">
      <span>Full run</span>
      <span>
        Exposure <b className={b.exposure < a.exposure ? 'good' : 'bad'}>{a.exposure ? signed(((b.exposure - a.exposure) / a.exposure) * 100) : '—'}</b>
      </span>
      <span>
        95% out <b>{d(a.t95, b.t95)}</b>
      </span>
      <span>
        Last out <b className={b.end !== null && a.end !== null && b.end > a.end ? 'warn' : ''}>{d(a.end, b.end)}</b>
      </span>
      {seeds && (
        <span>
          Seeds <b>{seeds.passed + ' of ' + seeds.of}</b>
        </span>
      )}
    </div>
  )
}

// A-301 · Comparison of the original and the proposed layout under the same
// crowd and event history. The difference view subtracts recorded exposure
// fields cell by cell on a shared 0.5 m grid.
export function Comparison({
  source,
  reference,
  entry,
  study,
  frames,
  layers,
  contrast,
  playing,
  status,
  controls,
  confirmed = false,
}: {
  confirmed?: boolean
  status?: React.ReactNode
  controls?: React.ReactNode
  source: Trial
  reference: Outcome
  entry: Entry | Candidate
  study?: Study
  frames: Snapshot[]
  layers: Layer[]
  contrast: boolean
  playing: boolean
}) {
  const [mode, setMode] = useState<CompareMode>('side')
  const [look, setLook] = useState<'plan' | 'axon'>('plan')
  const [axonError, setAxonError] = useState(false)
  const [basis, setBasis] = useState<'live' | 'final'>('final')
  const [wipe, setWipe] = useState(50)
  const [camera, setCamera] = useState<Camera>(() => fitCamera(source.scenario.venue))
  const [probe, setProbe] = useState<{ x: number; y: number } | null>(null)
  const axonSync = useMemo(() => createAxonSync(), [])
  const showAxon = mode === 'side' && look === 'axon' && !axonError
  const va = source.scenario.venue,
    vb = entry.trial.scenario.venue,
    out = entry.outcome!
  const { cols, rows } = fieldShape(va.w, va.h)
  const changes = useMemo(() => describeChanges(va, vb), [va, vb])
  const live = frames[0]?.exposure && frames[1]?.exposure
  const diff = useMemo(() => {
    if (basis === 'live' && live)
      return difference(
        { cols, rows, exposure: frames[0].exposure!, occupancy: frames[0].exposure!, peak: frames[0].exposure! },
        { cols, rows, exposure: frames[1].exposure!, occupancy: frames[1].exposure!, peak: frames[1].exposure! },
        va,
        vb,
      )
    return difference(reference.fields, out.fields, va, vb)
  }, [basis, basis === 'live' ? frames : null, reference, out])
  const winner = confirmed
  const candidate = entry as Candidate
  const tick = frames[0]?.stats.tick ?? 0
  const at = probe && {
    before: region(diff.before, cols, rows, probe.x, probe.y) * cellArea,
    after: region(diff.after, cols, rows, probe.x, probe.y) * cellArea,
  }
  const plan = (i: 0 | 1, extra: Partial<Parameters<typeof Plan>[0]> = {}) => (
    <Plan
      venue={i ? vb : va}
      frame={frames[i]}
      layers={layers}
      edits={i ? entry.trial.edits : []}
      original={i ? va : undefined}
      contrast={contrast}
      smooth={playing}
      camera={camera}
      onCamera={setCamera}
      interactive
      onInspect={setProbe}
      marker={probe}
      {...extra}
    />
  )
  return (
    <div className="comparison">
      <div className="compareBar">
        {status}
        <div className="segmented" role="radiogroup" aria-label="Comparison view">
          {(
            [
              ['side', 'Side by side'],
              ['wipe', 'Wipe'],
              ['difference', 'Difference'],
            ] as const
          ).map(([k, l]) => (
            <button key={k} role="radio" aria-checked={mode === k} onClick={() => { setMode(k); if (k !== 'side') setLook('plan') }}>
              {l}
            </button>
          ))}
        </div>
        <div className="segmented small" role="radiogroup" aria-label="Comparison drawing">
          <button role="radio" aria-checked={!showAxon} onClick={() => setLook('plan')}>
            Plan
          </button>
          <button
            role="radio"
            aria-checked={showAxon}
            onClick={() => {
              setAxonError(false)
              setMode('side')
              setLook('axon')
            }}
          >
            Axon
          </button>
        </div>
        {mode === 'difference' && (
          <div className="segmented" role="radiogroup" aria-label="Measurement basis">
            <button role="radio" aria-checked={basis === 'final'} onClick={() => setBasis('final')}>
              Completed run
            </button>
            <button role="radio" aria-checked={basis === 'live'} disabled={!live} onClick={() => setBasis('live')}>
              Up to {(tick / 20).toFixed(1)} s
            </button>
          </div>
        )}
        <span className={'tag ' + (winner ? 'good' : 'warn')}>{winner ? 'Confirmed' : 'Exploratory'}</span>
        <b className="proposalName">{entry.trial.name}</b>
        {!showAxon && controls}
        <button className="bare" onClick={() => (showAxon ? axonSync.reset() : setCamera(fitCamera(va)))}>
          Fit
        </button>
      </div>
      <Deltas a={reference.stats} b={out.stats} seeds={candidate.pairing ? { passed: candidate.pairing.passed, of: candidate.pairing.rows.length } : undefined} />
      <ChangeList rows={changes} />
      {mode === 'side' && (
        <div className="plans divided">
          {([0, 1] as const).map((i) => (
            <div className="pane" key={i}>
              <div className="paneTitle">
                <b className={i ? 'good' : ''}>{i ? 'Proposed' : 'Original'}</b>
                <span className="mono">{frames[i]?.stats.left ?? '–'} inside</span>
              </div>
              {showAxon ? (
                <Suspense fallback={<div className="plan" />}>
                  <Axon
                    venue={i ? vb : va}
                    frame={frames[i]}
                    sync={axonSync}
                    compact
                    onUnavailable={() => {
                      setAxonError(true)
                      setLook('plan')
                    }}
                  />
                </Suspense>
              ) : (
                plan(i)
              )}
              {frames[i] && (
                <div className="paneStats">
                  <span>
                    Exposure <b>{fmt(frames[i].stats.exposure)} person-s</b>
                  </span>
                  <span>
                    Peak <b>{frames[i].stats.peak.toFixed(1)}/m²</b>
                  </span>
                  <span>
                    Cleared <b>{frames[i].stats.end ? secs(frames[i].stats.end) : '—'}</b>
                  </span>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {mode === 'wipe' && (
        <div className="plans wipe">
          <div className="wipeStack">
            <div className="wipeLayer">{plan(0)}</div>
            <div className="wipeLayer top" style={{ clipPath: 'inset(0 0 0 ' + wipe + '%)' }}>
              {plan(1)}
            </div>
            <div className="wipeLine" style={{ left: wipe + '%' }} />
            <span className="wipeTag left">Original</span>
            <span className="wipeTag right good">Proposed</span>
          </div>
          <input className="wipeRange" type="range" min={0} max={100} value={wipe} aria-label="Wipe position, original on the left and proposed on the right" onChange={(e) => setWipe(e.currentTarget.valueAsNumber)} />
        </div>
      )}
      {mode === 'difference' && (
        <div className="plans diffview">
          <div className="pane">
            {plan(1, { layers: [], frame: frames[1] && { ...frames[1], points: new Float32Array(0) }, overlay: { kind: 'difference', diff, mode: 'delta' } })}
          </div>
          <aside className="diffSide" tabIndex={0} aria-label="Exposure differences">
            <div className="diverging">
              <span>Exposure change, proposed − original</span>
              <i />
              <div className="row spread mono">
                <span>−{fmt(diff.scale)}</span>
                <span>0</span>
                <span>+{fmt(diff.scale)}</span>
              </div>
              <small>person-seconds per m² at or above 3 people/m² · {basis === 'final' ? 'completed runs' : 'accumulated to ' + (tick / 20).toFixed(1) + ' s'} · hatching marks cells where the geometry differs</small>
            </div>
            <dl className="totals">
              <dt>Reduced where green</dt>
              <dd className="good">−{fmt(diff.reduced)} person-s</dd>
              <dt>Increased where red</dt>
              <dd className="bad">+{fmt(diff.increased)} person-s</dd>
              <dt>Net</dt>
              <dd>{(diff.total.after - diff.total.before > 0 ? '+' : '−') + fmt(Math.abs(diff.total.after - diff.total.before)) + ' person-s'}</dd>
            </dl>
            <div className="probe" aria-live="polite">
              {at ? (
                <>
                  <b>
                    2 × 2 m at {probe!.x.toFixed(1)}, {probe!.y.toFixed(1)} m
                  </b>
                  <span>
                    Original <b className="mono">{fmt(at.before)}</b> person-s
                  </span>
                  <span>
                    Proposed <b className="mono">{fmt(at.after)}</b> person-s
                  </span>
                  <span>
                    Change{' '}
                    <b className={'mono ' + (at.after < at.before ? 'good' : at.after > at.before ? 'bad' : '')}>
                      {signed(at.after - at.before, 0, '')}
                      {at.before > 0 ? ' (' + signed(((at.after - at.before) / at.before) * 100, 0) + ')' : ''}
                    </b>
                  </span>
                </>
              ) : (
                <span className="muted">Point at the drawing to read the before and after values of a 2 × 2 m region.</span>
              )}
            </div>
            <p className="muted small">Modelled exposure only. Lower values do not establish that a layout is safe.</p>
          </aside>
        </div>
      )}
    </div>
  )
}
