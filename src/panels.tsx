import { useState, useEffect, useMemo, useSyncExternalStore } from 'react'
import { Download, Upload, Undo2, Redo2, Printer, Plus, Trash2, Check } from 'lucide-react'
import { Player, Pool, spawn, type Entry } from './runtime'
import { base, festival, fixtureName, invalid, limit, movable, version, type Venue, type Fixture } from './venue'
import { Plan } from './render'
import { key, type Trial } from './analysis'
import { constraints, describeChanges, modeInfo, objectiveInfo, requiredConstraints, type Candidate, type Study } from './optimizer'
import { difference } from './fields'
import { Tradeoffs } from './studio'
import { secs } from './App'

function exportJSON(value: unknown, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  a.download = name + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 500)
}
function preview(v: Venue): Trial {
  return { name: v.name, scenario: base(v), events: [], edits: [] }
}
function Mini({ venue }: { venue: Venue }) {
  const [p] = useState(() => new Player()),
    { frames } = useSyncExternalStore(p.subscribe, p.get)
  useEffect(() => {
    p.open([preview(venue)], 160, !matchMedia('(prefers-reduced-motion: reduce)').matches)
    return () => p.dispose()
  }, [venue])
  return <Plan venue={venue} frame={frames[0]} mini />
}
export function Venues({ venues, select, custom }: { venues: Venue[]; select: (v: Venue) => void; custom?: () => void }) {
  const groups: [string, string, Venue[]][] = [
    ['Woxsen University', 'Estimated from published areas and capacities. Doors, stage and fixtures are assumptions.', venues.filter((v) => v.site?.startsWith('Woxsen'))],
    ['Synthetic references', 'Generic venues used in the test suite and benchmarks.', venues.filter((v) => !v.site?.startsWith('Woxsen'))],
  ]
  return (
    <>
      <h2>Choose a venue</h2>
      <p>Selecting a venue starts a new run with the same seed.</p>
      {groups.map(([title, note, list]) => (
        <section key={title} className="venueGroup">
          <h3>{title}</h3>
          <small>{note}</small>
          <div className="choices">
            {list.map((v) => (
              <button key={v.name} onClick={() => select(v)}>
                <Mini venue={v} />
                <b>{v.name}</b>
                <span>
                  {v.n} people · {v.w} × {v.h} m · {(v.w * v.h).toFixed(0)} m²
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {custom && (
        <button onClick={custom}>
          <Plus />
          Customize current venue
        </button>
      )}
    </>
  )
}
export function Editor({ venue, save }: { venue: Venue; save: (v: Venue) => void }) {
  const [steps, history] = useState([venue]),
    [cursor, setCursor] = useState(0),
    [error, fail] = useState(''),
    [ready, setReady] = useState(false),
    [p] = useState(() => new Player())
  const { frames, error: workerError } = useSyncExternalStore(p.subscribe, p.get)
  const v = steps[cursor],
    message = invalid(v)
  function edit(fn: (next: Venue) => void) {
    const n = structuredClone(v)
    fn(n)
    replace(n)
  }
  function replace(n: Venue) {
    setReady(false)
    fail('')
    const next = [...steps.slice(Math.max(0, cursor - 80), cursor + 1), n]
    history(next)
    setCursor(next.length - 1)
  }
  useEffect(() => {
    setReady(false)
    if (message) return
    const timer = setTimeout(() => {
      p.open([preview(v)])
      setReady(true)
    }, 400)
    return () => {
      clearTimeout(timer)
      p.dispose()
    }
  }, [v, message])
  function number(label: string, value: number, change: (n: Venue, num: number) => void, step = 0.1) {
    return (
      <label key={label}>
        {label}
        <input type="number" step={step} value={Number.isFinite(value) ? value : ''} onChange={(e) => edit((n) => change(n, e.target.valueAsNumber))} />
      </label>
    )
  }
  const issue = error || message || (ready ? workerError : '')
  return (
    <>
      <h2>Edit venue</h2>
      <div className="editGrid">
        <div className="preview">
          <Plan venue={message ? venue : v} frame={!message && ready ? frames[0] : undefined} interactive />
        </div>
        <div className="fields">
          <label>
            Venue name
            <input value={v.name} maxLength={48} onChange={(e) => edit((n) => (n.name = e.target.value))} />
          </label>
          <label>
            Source note
            <input value={v.site ?? ''} maxLength={96} placeholder="Where these dimensions come from" onChange={(e) => edit((n) => (n.site = e.target.value || undefined))} />
          </label>
          <div className="numbers">{(['w', 'h', 'n'] as const).map((k, i) => number(['Width (m)', 'Depth (m)', 'People'][i], v[k], (n, a) => (n[k] = a), i === 2 ? 1 : 0.1))}</div>
          <details open>
            <summary>Seating · {v.seats.banks ? v.seats.banks * v.seats.rows * v.seats.cols + ' seats' : 'open floor'}</summary>
            <div className="numbers">
              {(['banks', 'rows', 'cols', 'gap', 'y'] as const).map((k, i) =>
                number(['Banks', 'Rows', 'Seats per row', 'Aisle (m)', 'Front row (m)'][i], v.seats[k], (n, a) => (n.seats[k] = a), i < 3 ? 1 : 0.1),
              )}
            </div>
            <small>Set banks to zero for a standing floor. Seat pitch 0.56 m, row depth 0.84 m.</small>
          </details>
          <details>
            <summary>Exits · {v.doors.length}</summary>
            {v.doors.map((d, i) => (
              <div className="numbers" key={i}>
                <label>
                  D{i + 1} wall
                  <select value={d.side} onChange={(e) => edit((n) => (n.doors[i].side = e.target.value as typeof d.side))}>
                    {['N', 'S', 'E', 'W'].map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                </label>
                {number('Centre (m)', d.at, (n, a) => (n.doors[i].at = a))}
                {number('Width (m)', d.width, (n, a) => (n.doors[i].width = a))}
                <button aria-label={'Remove D' + (i + 1)} onClick={() => edit((n) => n.doors.splice(i, 1))}>
                  <Trash2 />
                </button>
              </div>
            ))}
            <button onClick={() => edit((n) => n.doors.push({ side: 'S', at: 3, width: 1.8 }))}>Add exit</button>
          </details>
          <details>
            <summary>
              Stage and fixtures · {v.objects.length} · {v.objects.filter(movable).length} movable
            </summary>
            {v.objects.map((b, i) => (
              <div className="numbers fixture" key={i}>
                <label>
                  Kind
                  <select value={b.kind} onChange={(e) => edit((n) => (n.objects[i].kind = e.target.value as Fixture['kind']))}>
                    {['stage', 'desk', 'barrier'].map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Name
                  <input value={b.label ?? ''} maxLength={24} placeholder={fixtureName(b)} onChange={(e) => edit((n) => (n.objects[i].label = e.target.value || undefined))} />
                </label>
                <label className="check">
                  <input type="checkbox" checked={movable(b)} onChange={(e) => edit((n) => (n.objects[i].movable = e.target.checked))} />
                  Movable
                </label>
                {(['x', 'y', 'w', 'h'] as const).map((k, j) => number(['Left', 'Top', 'Width', 'Depth'][j], b[k], (n, a) => (n.objects[i][k] = a)))}
                <button aria-label={'Remove object ' + (i + 1)} onClick={() => edit((n) => n.objects.splice(i, 1))}>
                  <Trash2 />
                </button>
              </div>
            ))}
            <button onClick={() => edit((n) => n.objects.push({ kind: 'desk', x: 1, y: 1, w: 3, h: 0.8, label: 'Desk' }))}>Add fixture</button>
          </details>
          <small>All distances in metres from the top-left corner. Only movable fixtures may change in zero-construction searches.</small>
        </div>
      </div>
      {issue && <p role="alert">{issue}</p>}
      <div className="row editActions">
        <button disabled={cursor < 1} onClick={() => (fail(''), setReady(false), setCursor(cursor - 1))}>
          <Undo2 />
          Undo
        </button>
        <button disabled={cursor >= steps.length - 1} onClick={() => (fail(''), setReady(false), setCursor(cursor + 1))}>
          <Redo2 />
          Redo
        </button>
        <label className="import">
          <Upload />
          Import
          <input
            aria-label="Import JSON"
            type="file"
            accept=".json"
            onChange={async (e) => {
              const f = e.target.files?.[0]
              if (!f) return
              try {
                if (f.size > 65536) throw Error()
                const n = JSON.parse(await f.text())
                if (invalid(n)) fail(invalid(n))
                else replace(n)
              } catch {
                fail('Choose a valid venue JSON file under 64 KB.')
              }
            }}
          />
        </label>
        <button disabled={!!message} onClick={() => exportJSON(v, 'venue')}>
          <Download />
          Export
        </button>
        <div className="grow" />
        <button className="primary" disabled={!!issue || !ready || !frames[0]} onClick={() => save(v)}>
          <Check />
          Apply venue
        </button>
      </div>
    </>
  )
}
const pct = (a: number, b: number) => (a ? (((b - a) / a) * 100 > 0 ? '+' : '') + (((b - a) / a) * 100).toFixed(1) + '%' : '—')
const ds = (a: number | null, b: number | null) => (a === null || b === null ? secs(a) + ' → ' + secs(b) : (b - a > 0 ? '+' : '') + (b - a).toFixed(1) + ' s')
function Fig({ n, caption, children }: { n: number; caption: string; children: React.ReactNode }) {
  return (
    <figure className="fig">
      {children}
      <figcaption>
        <b>Figure {n}.</b> {caption}
      </figcaption>
    </figure>
  )
}
// A-501 · Report: a printable technical note with numbered sections,
// captioned figures and the data needed to replay every result.
export function Report({ source, tick, proof, results, study, chosen }: { source: Trial; tick: number; proof: string; results: Entry[]; study?: Study; chosen?: Entry | Candidate }) {
  const [replay, setReplay] = useState(''),
    [data, setData] = useState<Entry[]>([])
  const v = source.scenario.venue
  useEffect(() => {
    const w = spawn(),
      pool = new Pool(3)
    w.onmessage = ({ data }) => setReplay(data.proof || 'Failed')
    w.postMessage({ type: 'proof', trial: source, tick })
    const doors = [1, 1.5, 2].map((width) => ({
      ...preview({ ...festival, site: undefined, w: 12, h: 10, n: 80, doors: [{ side: 'S' as const, at: 6, width }], objects: [] }),
      name: width + ' m door',
    }))
    const entries: Entry[] = [source, ...doors].map((trial) => ({ trial }))
    const update = () => setData([...entries])
    update()
    void pool.run(entries, update)
    return () => {
      w.terminate()
      pool.cancel()
    }
  }, [source, tick, v])
  const ref = study?.reference.outcome ?? data[0]?.outcome
  const prop = chosen?.outcome
  const cand = chosen as Candidate | undefined
  const diff = useMemo(() => (ref && prop && chosen ? difference(ref.fields, prop.fields, v, chosen.trial.scenario.venue) : null), [ref, prop, chosen])
  const ranked = (study?.candidates ?? []).filter((c) => c.outcome).sort((a, b) => (a.score ?? 9) - (b.score ?? 9))
  const events =
    source.events
      .map((e) => (e.tick / 20).toFixed(2) + ' s ' + ('bias' in e ? 'entrance preference ' + (e.bias ? 'on' : 'off') : 'D' + (e.door + 1) + (e.closed ? ' blocked' : ' reopened')))
      .join(' · ')
      .replace(/(.+)$/, '$1.') || 'No recorded interventions. All exits open.'
  const exportEntry = (e: Entry) => ({ trial: e.trial, hash: e.outcome?.hash, metrics: e.outcome?.stats, stopped: e.outcome?.stopped })
  let fig = 0
  return (
    <article className="paper">
      <div className="row noPrint">
        <button onClick={() => window.print()}>
          <Printer />
          Print
        </button>
        <button
          onClick={() =>
            exportJSON(
              {
                version,
                horizon: limit,
                source,
                tick,
                proof,
                replay,
                search: study && {
                  mode: study.mode,
                  modeTitle: modeInfo[study.mode].title,
                  objective: study.objective,
                  rule: objectiveInfo[study.objective].rule,
                  budget: study.budget,
                  counts: study.counts,
                  seeds: [source.scenario.seed, ...study.seeds],
                  verdict: study.verdict,
                  winner: study.winner && { trial: study.winner.trial, changes: study.winner.changes, cost: study.winner.cost, pairing: study.winner.pairing },
                },
                reference: study && exportEntry(study.reference),
                comparison: chosen && exportEntry(chosen),
                results: [...results, ...data, ...(study?.candidates ?? []), ...(study?.confirmRefs ?? []), ...(study?.finalists.flatMap((f) => f.confirm ?? []) ?? [])].map(exportEntry),
              },
              'crushpoint-run',
            )
          }
        >
          <Download />
          Run data
        </button>
      </div>
      <div className="paperHead">
        <span className="mono">Crushpoint · {version} · technical note</span>
        <h2>Experiment report</h2>
        <p className="lede">
          {v.name}. {v.n} people. {study ? modeInfo[study.mode].title + ' search for ' + objectiveInfo[study.objective].title.toLowerCase() + '.' : 'Single scenario.'}
        </p>
        <p className="notice">Comparative model results under stated assumptions. They do not establish safe occupancy, certify a venue or predict real evacuation times.</p>
      </div>
      <section>
        <h3>1. Executive summary</h3>
        <p>
          The current layout was simulated with {v.n} individually modelled people on seed {source.scenario.seed} with these events: {events}{' '}
          {ref && (
            <>
              It {ref.stats.left ? 'did not complete within 180 s, ' + ref.stats.left + ' remained' : 'cleared in ' + secs(ref.stats.end)}, with {Math.round(ref.stats.exposure).toLocaleString('en-US')} person-seconds at or above 3 people/m².
            </>
          )}
        </p>
        {study && (
          <p>
            The search simulated {study.candidates.length} layouts from {study.counts.proposed} proposals. {study.verdict?.status === 'confirmed' && study.winner ? 'It confirmed one improvement: ' + study.winner.trial.name + '.' : 'It found no confirmed improvement.'} {study.verdict?.reasons.join(' ')}
          </p>
        )}
        {ref && prop && chosen && (
          <table className="keyfigs">
            <tbody>
              <tr>
                <th>Exposure</th>
                <td>{pct(ref.stats.exposure, prop.stats.exposure)}</td>
                <th>95% out</th>
                <td>{ds(ref.stats.t95, prop.stats.t95)}</td>
                <th>Last out</th>
                <td>{ds(ref.stats.end, prop.stats.end)}</td>
                <th>Seeds</th>
                <td>{cand?.pairing ? cand.pairing.passed + ' of ' + cand.pairing.rows.length : '1 (exploratory)'}</td>
              </tr>
            </tbody>
          </table>
        )}
      </section>
      <section>
        <h3>2. Venue geometry</h3>
        <p>
          {v.w.toFixed(2)} × {v.h.toFixed(2)} m ({(v.w * v.h).toFixed(0)} m²), single floor. {v.site ? v.site + '.' : 'Synthetic venue.'} {v.seats.banks ? v.seats.banks + ' seating banks of ' + v.seats.cols + ' × ' + v.seats.rows + ' (' + v.seats.banks * v.seats.cols * v.seats.rows + ' seats), aisles ' + v.seats.gap.toFixed(2) + ' m.' : 'Standing floor.'}
        </p>
        <Fig n={++fig} caption={'Estimated plan of ' + v.name + '. Dashed outlines are movable fixtures; solid outlines are fixed construction.'}>
          <div className="paperPlan">
            <Plan venue={v} print doorLabels={false} layers={[]} />
          </div>
        </Fig>
        <table>
          <thead>
            <tr>
              <th>Exit</th>
              <th>Wall</th>
              <th>Centre</th>
              <th>Width</th>
            </tr>
          </thead>
          <tbody>
            {v.doors.map((d, i) => (
              <tr key={i}>
                <td>D{i + 1}</td>
                <td>{d.side}</td>
                <td>{d.at.toFixed(2)} m</td>
                <td>{d.width.toFixed(2)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table>
          <thead>
            <tr>
              <th>Fixture</th>
              <th>Status</th>
              <th>Position</th>
              <th>Size</th>
            </tr>
          </thead>
          <tbody>
            {v.objects.map((o, i) => (
              <tr key={i}>
                <td>{fixtureName(o)}</td>
                <td>{movable(o) ? 'Movable' : 'Fixed'}</td>
                <td>
                  {o.x.toFixed(2)}, {o.y.toFixed(2)} m
                </td>
                <td>
                  {o.w.toFixed(2)} × {o.h.toFixed(2)} m
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <h3>3. Simulation assumptions</h3>
        <ul>
          <li>Engine {version}: 0.25 m route grid, per-exit Dijkstra distance fields, 20 Hz fixed steps, 180 s horizon.</li>
          <li>Individual desired speeds 1.06–1.63 m/s, body radii 0.17–0.21 m, reaction delays 0.2–4.1 s, entrance familiarity 0–1, all seeded.</li>
          <li>Speed falls with local density by Weidmann’s relation (γ = 1.91 m⁻², ρmax = 5.4 m⁻²) with a 20% floor.</li>
          <li>Exit choice combines distance, nearby queue, switching cost and optional main-entrance preference, re-evaluated every 1.2 s.</li>
          <li>Exposure: person-seconds at or above 3 people/m² of local density, counted within 0.8 m, an experimental threshold.</li>
        </ul>
      </section>
      <section>
        <h3>4. Original scenario</h3>
        {ref ? (
          <table>
            <tbody>
              <tr>
                <th>Still inside at 180 s</th>
                <td>{ref.stats.left}</td>
                <th>Unreachable</th>
                <td>{ref.stats.trapped}</td>
              </tr>
              <tr>
                <th>95% out</th>
                <td>{secs(ref.stats.t95)}</td>
                <th>Last out</th>
                <td>{secs(ref.stats.end)}</td>
              </tr>
              <tr>
                <th>Peak local density</th>
                <td>{ref.stats.peak.toFixed(2)} /m²</td>
                <th>Exposure</th>
                <td>{Math.round(ref.stats.exposure).toLocaleString('en-US')} person-s</td>
              </tr>
            </tbody>
          </table>
        ) : (
          <p>Computing.</p>
        )}
        <p>Events: {events}</p>
      </section>
      {study && (
        <section>
          <h3>5. Evaluated alternatives</h3>
          <p>
            {modeInfo[study.mode].title}: {modeInfo[study.mode].summary} Scenario searched: {study.reference.trial.events.some((e) => 'door' in e) ? 'the evening as recorded, with its door events' : 'the planned evening, all exits open'}. {study.counts.proposed} layouts were proposed; {study.counts.geometry + study.counts.constraint + study.counts.accessibility} failed geometry, constraint or accessible-route checks before simulation; {study.counts.duplicate} were near-duplicates. {study.candidates.length} were simulated in {study.generation + 1} generations.
          </p>
          <table className="dense">
            <thead>
              <tr>
                <th>#</th>
                <th>Layout</th>
                <th>Gen</th>
                <th>Exposure</th>
                <th>95% out</th>
                <th>Last out</th>
                <th>Change</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {ranked.slice(0, 14).map((c) => (
                <tr key={c.id}>
                  <td>{c.id}</td>
                  <td>{c.trial.name}</td>
                  <td>{c.generation + 1}</td>
                  <td>{c.outcome!.stopped ? 'stopped ' + (c.outcome!.stopped.tick / 20).toFixed(0) + ' s' : pct(study.reference.outcome!.stats.exposure, c.outcome!.stats.exposure)}</td>
                  <td>{c.outcome!.stopped ? '—' : ds(study.reference.outcome!.stats.t95, c.outcome!.stats.t95)}</td>
                  <td>{c.outcome!.stopped ? '—' : ds(study.reference.outcome!.stats.end, c.outcome!.stats.end)}</td>
                  <td>{c.cost.toFixed(1)}</td>
                  <td>{study.winner === c ? 'Confirmed' : c.pairing ? c.pairing.passed + '/' + c.pairing.rows.length + ' seeds' : c.passed ? 'Qualified' : 'Measured'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {chosen && prop && ref && (
        <>
          <section>
            <h3>6. Selected proposal and preserved constraints</h3>
            <p>
              <b>{chosen.trial.name}</b> · {study?.winner === chosen ? 'confirmed' : 'exploratory, not confirmed'}
              {cand?.structural ? ' · includes hypothetical structural change requiring professional assessment' : ''}.
            </p>
            <table className="dense changesTable">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Element</th>
                  <th>Original</th>
                  <th>Proposed</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                {describeChanges(v, chosen.trial.scenario.venue).map((r) => (
                  <tr key={r.n}>
                    <td>{r.n}</td>
                    <td>{r.element}</td>
                    <td>{r.from}</td>
                    <td>{r.to}</td>
                    <td>{r.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table>
              <tbody>
                {constraints(v, chosen.trial.scenario.venue).map((k) => (
                  <tr key={k.label}>
                    <th>{k.label}</th>
                    <td>{k.kept ? 'Preserved' : 'Changed'}</td>
                    <td>{study && requiredConstraints(study.mode).includes(k.label) ? 'required' : 'permitted to change'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Fig n={++fig} caption={'Proposed layout. Changed elements in green, numbered as in the table; dashed outlines and arrows show where they were in the original.'}>
              <div className="paperPlan">
                <Plan venue={chosen.trial.scenario.venue} original={v} edits={chosen.trial.edits} print doorLabels={false} layers={[]} />
              </div>
            </Fig>
          </section>
          <section>
            <h3>7. Before and after</h3>
            <table>
              <thead>
                <tr>
                  <th>Measure</th>
                  <th>Original</th>
                  <th>Proposal</th>
                  <th>Change</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Exposure, person-s</td>
                  <td>{Math.round(ref.stats.exposure).toLocaleString('en-US')}</td>
                  <td>{Math.round(prop.stats.exposure).toLocaleString('en-US')}</td>
                  <td>{pct(ref.stats.exposure, prop.stats.exposure)}</td>
                </tr>
                <tr>
                  <td>95% out</td>
                  <td>{secs(ref.stats.t95)}</td>
                  <td>{secs(prop.stats.t95)}</td>
                  <td>{ds(ref.stats.t95, prop.stats.t95)}</td>
                </tr>
                <tr>
                  <td>Last out</td>
                  <td>{secs(ref.stats.end)}</td>
                  <td>{secs(prop.stats.end)}</td>
                  <td>{ds(ref.stats.end, prop.stats.end)}</td>
                </tr>
                <tr>
                  <td>Peak local density, /m²</td>
                  <td>{ref.stats.peak.toFixed(2)}</td>
                  <td>{prop.stats.peak.toFixed(2)}</td>
                  <td>{(prop.stats.peak - ref.stats.peak).toFixed(2)}</td>
                </tr>
              </tbody>
            </table>
            <p className="small">Final clearance can rise while exposure falls. Both are reported.</p>
          </section>
          {diff && (
            <section>
              <h3>8. Spatial difference</h3>
              <Fig n={++fig} caption={'Exposure change, proposal minus original, person-seconds per m² over the completed runs. Green: less; red: more; hatched: geometry differs. Scale ±' + diff.scale + '. Reduced ' + Math.round(diff.reduced).toLocaleString('en-US') + ', increased ' + Math.round(diff.increased).toLocaleString('en-US') + ' person-s.'}>
                <div className="paperPlan">
                  <Plan venue={chosen.trial.scenario.venue} original={v} edits={chosen.trial.edits} print doorLabels={false} layers={[]} overlay={{ kind: 'difference', diff, mode: 'delta' }} />
                </div>
              </Fig>
            </section>
          )}
        </>
      )}
      {study && study.reference.outcome?.stats.end !== null && (
        <section>
          <h3>9. Objective trade-offs</h3>
          <p>
            Objective: {objectiveInfo[study.objective].title}. Measure: {objectiveInfo[study.objective].measure}. Rule: {objectiveInfo[study.objective].rule}
          </p>
          <Fig n={++fig} caption="Simulated layouts by exposure change and final-clearance change. Filled points met the rule; the line joins the non-dominated set across exposure, clearance and physical change.">
            <Tradeoffs s={study} select={() => {}} />
          </Fig>
        </section>
      )}
      {cand?.pairing && (
        <section>
          <h3>10. Robustness across seeds</h3>
          <table className="dense">
            <thead>
              <tr>
                <th>Seed</th>
                <th>Exposure change</th>
                <th>95% out</th>
                <th>Last out</th>
                <th>Rule</th>
              </tr>
            </thead>
            <tbody>
              {cand.pairing.rows.map((r) => (
                <tr key={r.seed}>
                  <td>{r.seed}</td>
                  <td>{(r.exposure > 0 ? '+' : '') + r.exposure.toFixed(1)}%</td>
                  <td>{r.t95 === null ? '—' : (r.t95 > 0 ? '+' : '') + r.t95.toFixed(1) + ' s'}</td>
                  <td>{r.refIncomplete ? 'original incomplete at 180 s' : r.end === null ? '—' : (r.end > 0 ? '+' : '') + r.end.toFixed(1) + ' s'}</td>
                  <td>{r.pass ? (r.refIncomplete ? 'Met · restored completion' : 'Met') : 'Missed · ' + r.why}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Exposure change across {cand.pairing.rows.length} paired seeds: mean {cand.pairing.exposure.mean.toFixed(1)}%, median {cand.pairing.exposure.median.toFixed(1)}%, range {cand.pairing.exposure.min.toFixed(1)}% to {cand.pairing.exposure.max.toFixed(1)}%, SD {cand.pairing.exposure.sd.toFixed(1)}. Confirmation requires the rule on the discovery seed, on all fresh seeds but one and on seed averages, with no seed worse than the original. This sample describes variation; it is not a significance test.
          </p>
        </section>
      )}
      <section>
        <h3>11. Verification measurements</h3>
        <p>Single-door flow, 80 people in a 12 × 10 m room. Average flow includes reaction delay.</p>
        <table>
          <thead>
            <tr>
              <th>Door</th>
              <th>Last out</th>
              <th>Average flow</th>
            </tr>
          </thead>
          <tbody>
            {data.slice(1).map((e) => (
              <tr key={e.trial.name}>
                <td>{e.trial.name}</td>
                <td>{e.outcome ? secs(e.outcome.stats.end) : 'Pending'}</td>
                <td>{e.outcome?.stats.end ? (80 / e.outcome.stats.end).toFixed(2) + ' people/s' : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data[0]?.outcome && (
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
              {data[0].outcome.speeds.map((r, i) => (
                <tr key={i}>
                  <td>{i === 5 ? '5+' : i + '–' + (i + 1)}</td>
                  <td>{r.count}</td>
                  <td>{r.count ? (r.target / r.count).toFixed(2) : '—'}</td>
                  <td>{r.count ? (r.observed / r.count).toFixed(2) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section>
        <h3>12. Reproduction</h3>
        <p className="mono small">
          Engine {version} · input {key(source)} · seed {source.scenario.seed} · tick {tick} · horizon {limit} ticks
          <br />
          Live hash {proof || '…'} · replay {replay || '…'} · {replay && proof ? (replay === proof ? 'Match' : 'Mismatch') : 'Checking'}
          {study && (
            <>
              <br />
              Search {modeInfo[study.mode].letter} {study.objective} · budget {study.budget.name.toLowerCase()} {study.budget.evaluations} + {study.budget.seeds} seeds · seeds {[source.scenario.seed, ...study.seeds].join(', ')}
            </>
          )}
        </p>
        <p className="small">Export Run data, then run npm run replay -- crushpoint-run.json --all to recompute every recorded hash in Node.</p>
      </section>
      <section>
        <h3>13. Model limitations</h3>
        <ul className="small">
          <li>Simplified exit choice with instantaneous knowledge of door changes. Uniform reaction delays of 0.2–4.1 s, shorter than many real pre-movement times.</li>
          <li>Soft separation allows body overlap at high density. No crowd forces, falls, groups, smoke, stairs, mobility aids or external queues.</li>
          <li>0.25 m route grid, single floor, rectangular geometry. Exposure includes seated people in dense rows.</li>
          <li>Geometry estimated; no calibration against observations at Woxsen University. Not a certified safety analysis.</li>
        </ul>
      </section>
      <section>
        <h3>14. References</h3>
        <ol className="refs small">
          <li>Ronchi E. et al. The process of verification and validation of building fire evacuation models. NIST Technical Note 1822, 2013.</li>
          <li>ISO 20414:2020, verification and validation protocol for building fire evacuation models. Structure only; no compliance claimed.</li>
          <li>Weidmann U. Transporttechnik der Fussgänger. IVT Schriftenreihe 90, ETH Zürich, 1993.</li>
          <li>Seyfried A. et al. New insights into pedestrian flow through bottlenecks. Transportation Science 43(3), 2009.</li>
          <li>Woxsen University infrastructure listing (CollegeBatch): auditorium carpet area about 644 m².</li>
          <li>© OpenStreetMap contributors, ODbL 1.0: Woxsen University campus boundary.</li>
        </ol>
      </section>
    </article>
  )
}
