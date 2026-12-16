import { lazy, memo, Suspense, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, useRef } from 'react'
import {
  ArrowRight,
  ArrowLeft,
  ChevronDown,
  Play,
  Pause,
  RotateCcw,
  Presentation,
  SlidersHorizontal,
  Split,
  ChartNoAxesColumn,
  FileText,
  ScanSearch,
  DoorOpen,
  Info,
  X,
  FlaskConical,
  Plus,
  Minus,
  Maximize2,
} from 'lucide-react'
import { base, invalid, limit, presets, threshold, woxsen, type Scenario, type Venue } from './venue'
import { failures, rank, type Entry, type Trial } from './analysis'
import { Player, Pool, study as runStudy, withTrack, maxWorkers } from './runtime'
import { budgets, hotspots as findHotspots, referenceSeeds, seededTrial, type Budget, type Candidate, type Mode, type Objective, type Study } from './optimizer'
import { Passage, Plan, SiteKey, createAxonSync, fitCamera, rampColor, type Camera, type Layer } from './render'
import { Editor, Report, Venues } from './panels'
import { Brief, Studio } from './studio'
import { Comparison } from './compare'
import { Lab } from './lab'
import { sensorLayout } from './monitor'
import { AlertCard, MonitorBlock, Effect, byUrgency } from './live'
import type { MonitorMode } from './session'
import symbol from '../symbol.svg'
import { launch } from './showcase/demo'
import type { Metrics } from './engine'
// The 3D axonometric loads on first use so the plan view stays light.
const Axon = lazy(() => import('./axon'))
const simulation = new Player(), replayPlayer = new Player(),
  pool = new Pool()
const trial = (scenario: Scenario): Trial => ({ scenario, name: 'Current layout', edits: [], events: [] })
const init = () => {
  try {
    const v = JSON.parse(localStorage.getItem('crushpoint.venue.v2') || 'null')
    if (v && !invalid(v)) return v as Venue
  } catch {}
  return woxsen
}
export const time = (tick: number) =>
  [Math.floor(tick / 1200), Math.floor(tick / 20) % 60].map((t) => String(t).padStart(2, '0')).join(':') + '.' + Math.floor((tick % 20) / 2)
export const secs = (s: number | null) => (s === null ? 'Incomplete' : s.toFixed(1) + ' s')
export const delta = (a: number, b: number) => (a ? (b > a ? '+' : '') + (((b - a) * 100) / a).toFixed(1) + '%' : '—')
const sheets: Record<string, string> = { live: 'A-101 Plan', failures: 'A-102 Failure tests', brief: 'A-201 Design brief', studio: 'A-202 Search', compare: 'A-301 Comparison', lab: 'A-401 Evidence' }
function Brand() {
  return (
    <span className="brand">
      <img src={symbol} alt="" />
      Crushpoint
    </span>
  )
}
function ReplayTimeline({ before, after, tick, trial }: { before: Entry; after: Entry; tick: number; trial: Trial }) {
  const n = trial.scenario.venue.n
  const progress = (tick / limit) * 100
  const y = (people: number) => 3 + 34 * (1 - people / n)
  const trace = (e: Entry) => e.outcome!.curve.map((c) => [(c.tick / limit) * 600, y(c.left)].join(',')).join(' ') + ' 600,' + y(e.outcome!.stats.left)
  const latest = trial.events.findLast((e) => 'door' in e && e.closed)
  return (
    <div className="scrub">
      <div className="curve">
        <svg viewBox="0 0 600 40" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 20H600" stroke="#35393c" strokeDasharray="3 6" />
          {[before, after].map((e, i) => (
            <polyline key={i} points={trace(e)} fill="none" stroke={i ? '#9be564' : '#ece6da'} strokeWidth="1.75" vectorEffect="non-scaling-stroke" />
          ))}
          {trial.events.map((ev, i) => (
            <line key={i} x1={(ev.tick / limit) * 600} x2={(ev.tick / limit) * 600} y1={0} y2={40} stroke={'door' in ev && ev.closed ? '#ff5971' : '#89dacc'} strokeDasharray="3 2" strokeWidth={2} />
          ))}
        </svg>
        <i style={{ left: progress + '%' }} />
        <input type="range" aria-label="Synchronized replay" min={0} max={limit} value={tick} aria-valuetext={time(tick)} onChange={(e) => replayPlayer.seek(e.currentTarget.valueAsNumber)} />
      </div>
      <div className="row spread">
        <span>Still inside</span>
        {latest && 'door' in latest && (
          <button className="bare jump" onClick={() => replayPlayer.seek(latest.tick)}>
            D{latest.door + 1} closed · {(latest.tick / 20).toFixed(2)} s
          </button>
        )}
        <span>180 s</span>
      </div>
    </div>
  )
}
const Legend = memo(function Legend({ layers }: { layers: Layer[] }) {
  const stops = [0, 1, 2, 3, 4, 5].map((t) => 'rgb(' + rampColor(t).map(Math.round).join(',') + ') ' + t * 20 + '%').join(',')
  if (layers.includes('exposure'))
    return (
      <div className="legend">
        <span>Exposure so far</span>
        <div>
          <i style={{ background: 'linear-gradient(90deg,' + stops + ')' }} />
          <div className="row spread mono">
            <span>low</span>
            <span>person-s per m² at ≥3/m²</span>
            <span>high</span>
          </div>
        </div>
      </div>
    )
  if (layers.includes('density'))
    return (
      <div className="legend">
        <span>People / m²</span>
        <div>
          <i style={{ background: 'linear-gradient(90deg,' + stops + ')' }} />
          <div className="row spread mono">
            {['0', '1', '2', '3', '4', '5+'].map((x) => (
              <span key={x} className={x === '3' ? 'threshold' : ''}>
                {x}
              </span>
            ))}
          </div>
        </div>
        <small className="iso">dashed line = 3/m², exposure threshold</small>
      </div>
    )
  if (layers.includes('flow'))
    return (
      <div className="legend flow">
        <span>Traces of recorded movement</span>
        <i />
        <small className="mono">brighter = faster</small>
      </div>
    )
  return null
}, (a, b) => a.layers.join() === b.layers.join())
function History({ values }: { values: number[] }) {
  const scale = Math.max(...values, 5),
    l = Math.max(40, values.length)
  const pts = values.map((v, i) => [(i * 300) / l, 48 - (v * 46) / scale].join(',')).join(' ')
  return (
    <svg viewBox="0 0 300 50" preserveAspectRatio="none" className="history" role="img" aria-label="Highest local density over time">
      <path d={'M0 ' + (48 - (threshold * 46) / scale) + 'h300'} stroke="#716c62" strokeDasharray="4 5" vectorEffect="non-scaling-stroke" />
      <polyline points={pts} stroke="#e8c547" fill="none" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
function Reading({ s, n, history }: { s: Metrics; n: number; history: number[] }) {
  return (
    <>
      <section>
        <div className="row spread">
          <span>Still inside</span>
          <span className="muted mono">{n} total</span>
        </div>
        <div className="reading">{s.left}</div>
        <progress value={n - s.left} max={n} aria-label="People out" />
        <div className="row spread muted">
          <span>{n - s.left} out</span>
          <span className="mono">{Math.round(100 - (100 * s.left) / n)}%</span>
        </div>
      </section>
      <section>
        <div className="row spread">
          <span>Highest local density</span>
          <span className="muted mono">peak {s.peak.toFixed(1)}</span>
        </div>
        <div className="density">
          {(s.left ? s.current : 0).toFixed(1)} <small>people/m² now</small>
        </div>
        <History values={history} />
        <div className="row spread muted exposureLine">
          <span>Exposure so far</span>
          <span className="mono">{Math.round(s.exposure).toLocaleString('en-US')} person-s</span>
        </div>
      </section>
    </>
  )
}
const layerNames: [Layer[], string, string][] = [
  [['people', 'density'], 'Combined', 'People and density'],
  [['people'], 'People', 'Individuals only'],
  [['flow'], 'Flow', 'Traces of recorded movement'],
  [['people', 'exposure'], 'Exposure', 'Accumulated exposure'],
]
export default function App({ scene, skipIntro }: { scene?: string | null; skipIntro?: boolean }) {
  const [start] = useState(() => launch(scene ?? null))
  const [intro, setIntro] = useState(!start && !skipIntro),
    [leaving, setLeaving] = useState(false),
    [scenario, setScenario] = useState(() => base(start ? woxsen : init())),
    [view, setView] = useState('live'),
    [overlay, setOverlay] = useState(''),
    [project, setProject] = useState(false),
    [layers, setLayers] = useState<Layer[]>(['people', 'density']),
    [persistence, setPersistence] = useState<'short' | 'long'>('short'),
    [split, setSplit] = useState(false),
    [details, setDetails] = useState(false),
    [camera, setCamera] = useState<Camera>(() => fitCamera(scenario.venue)),
    [look, setLook] = useState<'plan' | 'axon'>('plan')
  const [mode, setMode] = useState<Mode>('fixtures'),
    [objective, setObjective] = useState<Objective>('congestion'),
    [budget, setBudget] = useState<Budget>(budgets.live),
    [results, setResults] = useState<Entry[]>([]),
    [study, setStudy] = useState<Study>(),
    [refs, setRefs] = useState<Entry[]>([]),
    [source, setSource] = useState<Trial>(() => trial(scenario)),
    [compare, setCompare] = useState<Entry | Candidate>(),
    [compareConfirmed, setCompareConfirmed] = useState(false),
    [planned, setPlanned] = useState(false),
    [preparing, setPreparing] = useState(''),
    [wide, setWide] = useState(innerWidth > 760),
    [savedTick, setSavedTick] = useState(0),
    [proof, setProof] = useState('')
  const [selection, select] = useState('')
  const [hidden, hide] = useState('')
  const [axonError, setAxonError] = useState(false)
  const player = view === 'compare' ? replayPlayer : simulation
  const live = useSyncExternalStore(player.subscribe, player.get)
  const { frames, playing, speed, history, events } = live,
    s = frames[0]?.stats,
    alt = frames[1]?.stats,
    v = scenario.venue,
    comparison = view === 'compare',
    atEnd = s && (s.tick >= limit || frames.every((f) => !f.stats.left))
  const m = live.monitor
  const layout = useMemo(() => sensorLayout(v), [v])
  const alerts = m && m.mode !== 'off' ? [...m.alerts].sort(byUrgency) : []
  const alert = alerts.find(a => a.id === selection) ?? alerts[0]
  const alertKey = alert ? alert.id + '@' + alert.since : ''
  const sensors = m && m.mode !== 'off' ? layout.map(sn => ({
    ...sn, value: m.readings.values[sn.id], level: alerts.find(a => a.sensors.includes(sn.id))?.level,
  })) : undefined
  const axon = look === 'axon' && wide && !comparison
  const divided = split && wide
  const axonSync = useMemo(() => createAxonSync(), [])
  const capture = useRef(0)
  const judge = source.events.findLast((e) => 'door' in e && e.closed)
  const modal = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (start) simulation.open([{ ...trial(scenario), events: start.events }], start.tick, false, undefined, 'ask')
    else openLive(scenario)
    const resize = () => setWide(innerWidth > 760)
    window.addEventListener('resize', resize)
    return () => {
      simulation.dispose()
      replayPlayer.dispose()
      pool.cancel()
      window.removeEventListener('resize', resize)
    }
  }, [])
  useLayoutEffect(() => {
    const dialog = modal.current
    if (!dialog) return
    if (!overlay) {
      dialog.close()
      return
    }
    if (overlay !== 'report') {
      if (!dialog.open) dialog.showModal()
      return
    }
    // A modal in Chromium's top layer is centered across printed pages and can lose its first page.
    const siblings = [...dialog.parentElement!.children].filter((el) => el !== dialog) as HTMLElement[]
    const previous = document.activeElement as HTMLElement
    siblings.forEach((el) => (el.inert = true))
    dialog.show()
    return () => {
      dialog.close()
      siblings.forEach((el) => (el.inert = false))
      previous?.focus()
    }
  }, [overlay])
  // Prepare the comparison replay for a confirmed winner while the verdict is read.
  useEffect(() => {
    const w = study?.winner
    if (!study?.done || !w || w.outcome?.track) return
    let live = true
    setPreparing('Preparing replay')
    void withTrack(pool, w).then((e) => {
      if (live && e && study.winner === w) w.outcome = e.outcome
      if (live) setPreparing('')
    })
    return () => {
      live = false
    }
  }, [study?.done, study?.winner])
  function pause() {
    player.update({ playing: false })
  }
  function openLive(sc: Scenario) {
    select('')
    hide('')
    simulation.open([trial(sc)], 0, false, undefined, simulation.state.monitor?.mode ?? 'ask')
  }
  function reset() {
    if (comparison) replayPlayer.seek(0)
    else {
      openLive(scenario)
      setResults([])
      setRefs([])
      setStudy(undefined)
      setSplit(false)
      setProof('')
    }
  }
  function toggle() {
    capture.current++
    if (atEnd) reset()
    player.update({ playing: !playing })
  }
  function changeVenue(next: Venue) {
    const sc = base(next)
    pool.cancel()
    setScenario(sc)
    setSource(trial(sc))
    setResults([])
    setStudy(undefined)
    setRefs([])
    setProof('')
    setOverlay('')
    setView('live')
    setSplit(false)
    setCamera(fitCamera(next))
    try {
      localStorage.setItem('crushpoint.venue.v2', JSON.stringify(next))
    } catch {}
    openLive(sc)
  }
  function home() {
    capture.current++
    pool.cancel()
    setResults((prev) => prev.filter((e) => e.outcome || e.error))
    if (study && !study.done) setStudy(undefined)
    setOverlay('')
    setView('live')
    replayPlayer.dispose()
    setCompare(undefined)
  }
  function openPanel(p: string) {
    capture.current++
    pause()
    setOverlay(p)
  }
  async function freeze() {
    pause()
    if (view !== 'live') return source
    // A worker advance already in flight may deliver a steward. Capture its
    // commands and hash in one reply before preparing a report or a study.
    const revision = ++capture.current
    const r = await player.fingerprint()
    if (revision !== capture.current) return
    const t = { ...trial(scenario), events: r.events }
    setSource(t)
    setSavedTick(r.tick)
    setProof(r.hash)
    return t
  }
  async function failure(fresh = false) {
    const t = await freeze()
    if (!t) return
    pool.cancel()
    setView('failures')
    const tick = t.events.findLast((e) => 'door' in e && e.closed)?.tick ?? 0
    const items = failures(scenario, t.events, tick).map((trial) => ({ trial }) as Entry)
    const update = () => setResults([...items].sort((a, b) => (a.outcome && b.outcome ? rank(a.outcome.stats, b.outcome.stats) : Number(!!b.outcome) - Number(!!a.outcome))))
    update()
    await pool.run(items, update, fresh)
  }
  // The search optimizes either the evening as recorded, with the judge's
  // interventions, or the planned evening with every exit open. Never silent:
  // the choice is shown in the brief, the search header and the report.
  const searchTrial = (t: Trial, plan = planned): Trial => (plan ? { ...t, name: 'Current layout', events: t.events.filter((e) => 'bias' in e) } : t)
  // Measure the original on every paired seed while the user reads the brief.
  async function prepare(t: Trial, b: Budget) {
    const seeds = referenceSeeds(t, b)
    const entries = seeds.map((seed) => ({ trial: seededTrial(t, seed) }) as Entry)
    const update = () => setRefs([...entries])
    update()
    if (!(await pool.run([entries[0]], update, false, true))) return
    await pool.run(entries.slice(1), update, false, false)
  }
  async function openBrief() {
    const t = await freeze()
    if (!t) return
    pool.cancel()
    setStudy(undefined)
    setView('brief')
    void prepare(searchTrial(t), budget)
  }
  function startSearch(fresh = false) {
    // Keep warm workers when nothing is in flight; cancel only running work.
    if (pool.busyCount || fresh) pool.cancel()
    setView('studio')
    void runStudy(pool, searchTrial(source), mode, objective, setStudy, fresh, budget)
  }
  function stopSearch() {
    pool.cancel()
    setStudy((s) => s && { ...s, done: true, phase: 'Stopped. Results so far are exploratory.', verdict: { status: 'none', reasons: ['Search stopped before confirmation.'] } })
  }
  // Compare against the search's own reference trial. A candidate without
  // replay checkpoints, including one stopped early by its race bound, is
  // recomputed in full; the study's record of it is left unchanged.
  async function showComparison(entry: Entry | Candidate) {
    const baseline = study?.reference.outcome
    if (!study || !baseline || !entry.outcome) return
    let e = entry
    if (!entry.outcome.track || entry.outcome.stopped) {
      setPreparing(entry.outcome.stopped ? 'Running the full 180 s for this layout' : 'Preparing replay')
      const full = await withTrack(pool, { trial: entry.trial })
      setPreparing('')
      if (!full?.outcome) return
      e = { ...entry, outcome: full.outcome }
    }
    setCompare(e)
    setCompareConfirmed(entry === study.winner)
    setView('compare')
    setOverlay('')
    replayPlayer.open([study.reference.trial, e.trial], 0, !matchMedia('(prefers-reduced-motion: reduce)').matches, [baseline.track!, e.outcome!.track!])
  }
  // Automatic responses can arrive while a previously analysed run resumes.
  // Invalidate study output only when the recorded command stream changes.
  const commandCount = useRef(0)
  useEffect(() => {
    if (view !== 'live' || !s) return
    if (events.length !== commandCount.current) {
      commandCount.current = events.length
      if (study || results.length || refs.length) {
        setStudy(undefined)
        setResults([])
        setRefs([])
        setProof('')
      }
    }
  }, [view, s, events.length])

  function invalidate() {
    capture.current++
    setStudy(undefined)
    setResults([])
    setRefs([])
    setProof('')
  }
  function command(cmd: Parameters<Player['apply']>[0]) {
    invalidate()
    player.apply(cmd)
  }
  async function report() {
    if (await freeze()) openPanel('report')
  }
  function enter() {
    if (leaving) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return setIntro(false)
    setLeaving(true)
    setTimeout(() => {
      setIntro(false)
      setLeaving(false)
    }, 420)
  }
  useLayoutEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) return
      if (intro) {
        if (!['Tab', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
          e.preventDefault()
          enter()
        }
        return
      }
      if (overlay) {
        if (overlay === 'report' && e.key === 'Escape') setOverlay('')
        return
      }
      if (e.key === 'Escape') {
        if (view !== 'live') home()
        else setProject(false)
        return
      }
      if ((e.target as Element).closest('button,input,select,textarea,summary,.navigable')) return
      if (['live', 'compare'].includes(view)) {
        if (e.code === 'Space') {
          e.preventDefault()
          toggle()
        }
        if (e.key === 'r') reset()
        if (e.key === 'p') setProject(!project)
        const n = Number(e.key)
        if (n >= 1 && n <= 4) setLayers(layerNames[n - 1][0])
      }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  if (intro)
    return (
      <main className={'intro ' + (leaving ? 'leaving' : '')}>
        <Passage />
        <div className="opening">
          <h1>
            <img src={symbol} alt="" />
            Crushpoint Live
          </h1>
          <p>A safety monitor for crowded campus spaces</p>
          <span className="muted">Simulated sensors · Live alerts · Measured actions</span>
          <button className="primary" onClick={enter}>
            Enter simulator <ArrowRight size={19} />
          </button>
          <small className="place">Woxsen University · Kamkole, Telangana</small>
        </div>
      </main>
    )
  const liveView = view === 'live'
  const ref = study?.reference.outcome
  const refEntry = refs[0]?.outcome ? refs[0] : study?.reference
  const spots = refEntry?.outcome ? findHotspots(refEntry.outcome.fields) : []
  const prepared = { done: refs.filter((e) => e.outcome).length, total: referenceSeeds(source, budget).length }
  const status = !s
    ? 'Preparing'
    : s.trapped === s.left && s.left
      ? 'Trapped'
      : atEnd
        ? s.left
          ? 'Time limit'
          : 'Complete'
        : playing
          ? 'Running'
          : live.applying
            ? 'Applying'
            : s.tick
              ? 'Paused'
              : 'Ready'
  return (
    <main className={'app ' + (project ? 'project' : '')}>
      <header>
        <button
          className="bare"
          aria-label="Crushpoint, back to the opening"
          onClick={() => {
            pause()
            home()
            if (start) location.assign('?showcase#scenario')
            else setIntro(true)
          }}
        >
          <Brand />
        </button>
        {view === 'live' ? (
          <button className="venue bare" onClick={() => openPanel('venues')}>
            {v.name}
            <ChevronDown size={16} />
          </button>
        ) : (
          <button className="bare" onClick={home}>
            <ArrowLeft />
            Simulator
          </button>
        )}
        <span className="sheet mono" aria-label="Current sheet">
          {view === 'live' && axon ? 'A-103 Axonometric' : sheets[view]}
        </span>
        <div className="grow" />
        <span className="muted estimated" title={v.site ?? 'Synthetic venue'}>
          Estimated geometry
        </span>
        <a className="overviewLink hideSmall" href="?showcase" title="Back to Crushpoint overview">
          <ArrowLeft /> Overview
        </a>
        <button className="bare hideSmall" aria-pressed={view === 'lab'} onClick={() => (view === 'lab' ? home() : (freeze(), pool.cancel(), setView('lab')))}>
          <FlaskConical /> Evidence
        </button>
        <button className="bare hideSmall" onClick={() => openPanel('limits')}>
          <Info /> Limits
        </button>
        <button className="bare" disabled={!s || live.applying} aria-label="Report" onClick={report}>
          <FileText />
          <span className="hideSmall">Report</span>
        </button>
        <button className="bare hideSmall" aria-label="Presentation mode" aria-pressed={project} onClick={() => setProject(!project)}>
          <Presentation />
        </button>
      </header>
      {liveView || comparison ? (
        <>
          <div className={'workspace ' + (comparison ? 'compare' : '')}>
            <div className="drawing">
              {!comparison && (
              <div className="row spread toolbar">
                <span className="row status" data-state={status}>
                  <i className={playing ? 'running' : ''} />
                  {status}
                </span>
                {!comparison && <span className="hint">{wide ? (axonError ? '3D unavailable. Plan active.' : atEnd ? 'Press play to restart' : axon ? 'Drag to orbit · 0 to fit' : s?.tick ? 'Select an exit to change it' : 'Press play, then block an exit.') : 'Read-only preview'}</span>}
                <div className="row tools">
                  {wide && (
                    <div className="segmented small" role="radiogroup" aria-label="Drawing">
                      <button role="radio" aria-checked={look === 'plan'} onClick={() => setLook('plan')}>
                        Plan
                      </button>
                      <button role="radio" aria-checked={look === 'axon'} onClick={() => (setAxonError(false), select(''), setLook('axon'))}>
                        Axon
                      </button>
                    </div>
                  )}
                  {!axon && <div className="segmented small" role="radiogroup" aria-label="Visual layers">
                    {layerNames.map(([l, name, desc], i) => (
                      <button key={name} role="radio" aria-checked={layers.join() === l.join()} title={desc + ' · key ' + (i + 1)} onClick={() => setLayers(l)}>
                        {name}
                      </button>
                    ))}
                  </div>}
                  {!axon && layers.includes('flow') && (
                    <button className="bare" aria-pressed={persistence === 'long'} onClick={() => setPersistence(persistence === 'long' ? 'short' : 'long')} title="Trace persistence">
                      {persistence === 'long' ? 'Long traces' : 'Short traces'}
                    </button>
                  )}
                  {!comparison && wide && (
                    <>
                      {!axon && <span className="camera row" aria-label="Camera">
                        <button className="bare" aria-label="Zoom out" onClick={() => setCamera({ ...camera, zoom: Math.max(0.6, camera.zoom / 1.25) })}>
                          <Minus />
                        </button>
                        <button className="bare" aria-label="Fit venue" onClick={() => setCamera(fitCamera(v))}>
                          <Maximize2 />
                        </button>
                        <button className="bare" aria-label="Zoom in" onClick={() => setCamera({ ...camera, zoom: Math.min(8, camera.zoom * 1.25) })}>
                          <Plus />
                        </button>
                      </span>}
                      <button aria-pressed={split} onClick={() => setSplit(!split)}>
                        <Split />
                        Timelines
                      </button>
                    </>
                  )}
                </div>
              </div>
              )}
              {comparison && ref && compare?.outcome ? (
                <Comparison
                  confirmed={compareConfirmed}
                  source={study!.reference.trial}
                  reference={ref}
                  entry={compare}
                  study={study}
                  frames={frames}
                  layers={layers}
                  contrast={project}
                  playing={playing && speed === 1}
                  status={
                    <span className="row status" data-state={status}>
                      <i className={playing ? 'running' : ''} />
                      {status}
                    </span>
                  }
                  controls={
                    <div className="segmented small" role="radiogroup" aria-label="Visual layers">
                      {layerNames.map(([l, name, desc], i) => (
                        <button key={name} role="radio" aria-checked={layers.join() === l.join()} title={desc + ' · key ' + (i + 1)} onClick={() => setLayers(l)}>
                          {name}
                        </button>
                      ))}
                    </div>
                  }
                />
              ) : (
                <div className={'plans ' + (divided ? 'divided' : '')} key={v.name + divided}>
                  {(divided ? [0, 1] : [0]).map((i) => {
                    const f = frames[i],
                      stats = f?.stats
                    return (
                      <div className="pane" key={i}>
                        {divided && (
                          <div className="paneTitle">
                            <b>{i ? (m?.mode === 'off' ? 'All exits open' : 'Without monitor') : 'Live scenario'}</b>
                            <span className="mono">{stats?.left ?? '–'} inside</span>
                          </div>
                        )}
                        {axon ? (
                          <Suspense fallback={<div className="plan" />}>
                            <Axon
                              venue={v}
                              sensors={i ? undefined : sensors}
                              sync={divided ? axonSync : undefined}
                              compact={divided}
                              onUnavailable={() => {
                                setAxonError(true)
                                setLook('plan')
                              }}
                              frame={f}
                              onDoor={!i && wide && s && !atEnd ? (d) => command({ door: d, closed: !s.closed[d] }) : undefined}
                            />
                          </Suspense>
                        ) : (
                        <Plan
                          venue={v}
                          frame={f}
                          sensors={i ? undefined : sensors}
                          layers={layers}
                          persistence={persistence}
                          onDoor={!i && wide && s && !atEnd ? (d) => command({ door: d, closed: !s.closed[d] }) : undefined}
                          contrast={project}
                          smooth={playing && speed === 1}
                          camera={camera}
                          onCamera={setCamera}
                          interactive={wide}
                        />
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
              {liveView && wide && !divided && m && alert && !atEnd && hidden !== alertKey && (
                <AlertCard hide={() => hide(alertKey)} alert={alert} more={alerts.length-1} dispatches={m.dispatches} mode={m.mode}
                  onAct={action => { invalidate(); player.approve(alert, action) }} />
              )}
              {live.error && <p role="alert">{live.error}</p>}
              <div className="under">
                {!comparison && wide && (v.site?.startsWith('Woxsen') ? <SiteKey /> : null)}
                <div className="titleBlock">
                  <b>{comparison ? 'Original and proposal' : v.name}</b>
                  <span className="mono">
                    {v.w.toFixed(2)} × {v.h.toFixed(2)} m · {(v.w * v.h).toFixed(0)} m² · {v.n} people · {v.doors.length} exits
                  </span>
                  <small>{v.site ?? 'Synthetic venue · estimated geometry'}</small>
                </div>
                <div className="row legendRow">
                  <span className="row">
                    <span className="person" /> 1 person
                  </span>
                  <Legend layers={axon ? ['people','density'] : layers} />
                </div>
                {comparison && s && alt ? (
                  <b className={alt.exposure < s.exposure ? 'good' : ''}>Live exposure {delta(s.exposure, alt.exposure)}</b>
                ) : (
                  <span className="mono muted seed">seed {scenario.seed}</span>
                )}
              </div>
            </div>
            {!comparison && (
              <aside className="liveRail" aria-label="Simulation controls">
                {s && (
                  <div className="railBody">
                    {m && <MonitorBlock sensors={layout} state={m} alerts={alerts} selected={alert?.id}
                      select={id => { select(id); hide(''); setSplit(false) }} mode={m.mode} disabled={!wide || !!atEnd}
                      setMode={(next: MonitorMode) => { invalidate(); player.monitorMode(next) }} />}
                    {divided && alt && <Effect live={s} control={alt} off={m?.mode === 'off'} />}
                    <Reading s={s} n={v.n} history={history} />
                    <section className="exits">
                      <div className="row spread">
                        <span>Exits</span>
                        <small>People out</small>
                      </div>
                      {v.doors.map((d, i) => (
                        <button disabled={!wide || !!atEnd} className={'exit bare ' + (s.closed[i] ? 'blocked' : '')} key={i} onClick={() => command({ door: i, closed: !s.closed[i] })}>
                          <DoorOpen />
                          <b>D{i + 1}</b>
                          <span>{s.closed[i] ? 'Blocked' : (i ? 'Exit' : 'Main entrance') + ' · ' + d.width.toFixed(1) + ' m'}</span>
                          <span className="grow" />
                          <b>{s.flow[i]}</b>
                        </button>
                      ))}
                    </section>
                    <label className="switch">
                      <input type="checkbox" checked={s.bias} disabled={!wide || !!atEnd} onChange={(e) => command({ bias: e.target.checked })} />
                      Favor main entrance
                    </label>
                    <button className="bare details" aria-expanded={details} onClick={() => setDetails(!details)}>
                      Technical readings
                      <ChevronDown />
                    </button>
                    {details && (
                      <div className="readings mono">
                        Exposure {s.exposure.toFixed(1)} person-s
                        <br />
                        Unreachable {s.trapped}
                        <br />
                        95% out {s.t95 ? secs(s.t95) : '—'}
                        <br />
                        Seed {scenario.seed} · {events.length} events
                        <br />
                        Workers {maxWorkers} · cp-2.0.0
                      </div>
                    )}
                  </div>
                )}
                {wide && (
                  <div className="actions">
                    <button disabled={!s || live.applying} onClick={() => failure()}>
                      <ChartNoAxesColumn />
                      Worst failure
                    </button>
                    <button disabled={!s || live.applying} className="primary" onClick={openBrief}>
                      <ScanSearch />
                      Find a better layout
                    </button>
                  </div>
                )}
              </aside>
            )}
          </div>
          <footer>
            <button className="control primary" aria-label={playing ? 'Pause' : 'Play'} onClick={toggle} disabled={!s}>
              {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
            </button>
            <button aria-label="Reset" className="bare" onClick={reset}>
              <RotateCcw />
            </button>
            <span className="clock">{time(s?.tick ?? 0)}</span>
            <div className="speeds">
              {[1, 3, 6, 12].map((x) => (
                <button className="bare" aria-pressed={x === speed} key={x} onClick={() => player.update({ speed: x })}>
                  {x}×
                </button>
              ))}
            </div>
            {comparison && study?.reference.outcome && compare?.outcome ? (
              <ReplayTimeline before={study.reference} after={compare} tick={live.seeking ?? s?.tick ?? 0} trial={study.reference.trial} />
            ) : (
              <>
                <div className="liveTime">
                  <progress max={limit} value={s?.tick ?? 0} aria-label="Simulated time" />
                  {m?.marks.map((mark,i) => <i key={i} className={mark.kind} title={time(mark.tick) + ' · ' + mark.label} style={{left: mark.tick / limit * 100 + '%'}} />)}
                </div>
                <small className="mono">03:00</small>
              </>
            )}
            {wide && (
              <button onClick={() => (comparison ? report() : openPanel('editor'))}>
                {comparison ? (
                  <>
                    <FileText />
                    View report
                  </>
                ) : (
                  <>
                    <SlidersHorizontal />
                    Edit venue
                  </>
                )}
              </button>
            )}
          </footer>
        </>
      ) : view === 'failures' ? (
        <div className="page">
          <div className="pageTitle">
            <h1>Worst failure</h1>
            <button onClick={() => failure(true)}>
              <RotateCcw />
              Recompute
            </button>
            <button className="primary" onClick={openBrief}>
              Find a better layout <ArrowRight />
            </button>
          </div>
          <p>Each exit closes on its own at {time(judge?.tick ?? 0)}. Incomplete runs rank first, then unreachable people, people remaining, exposure and clearance time.</p>
          <div className="failureList">
            {results.map((r, i) => {
              const st = r.outcome?.stats,
                exposure = st?.exposure ?? 0
              const max = Math.max(1, ...results.map((e) => e.outcome?.stats.exposure ?? 0))
              return (
                <div key={r.trial.name}>
                  <span className="mono">{st ? String(i + 1).padStart(2, '0') : '…'}</span>
                  <Plan venue={v} frame={r.progress || r.outcome?.peak} mini />
                  <b>
                    {r.trial.name}
                    {judge && 'door' in judge && r.trial.name.startsWith('D' + (judge.door + 1)) && <small> Your pick</small>}
                  </b>
                  <span>
                    <small>Last out</small>
                    {st ? secs(st.end) : r.error || 'Computing'}
                  </span>
                  <span>
                    <small>Exposure</small>
                    {st ? Math.round(st.exposure).toLocaleString('en-US') + ' person-s' : '—'}
                    <progress max={max} value={exposure} aria-label={'Exposure for ' + r.trial.name} />
                  </span>
                  <span>
                    <small>Still inside</small>
                    {st ? st.left : '—'}
                  </span>
                  <small>{status_(r)}</small>
                </div>
              )
            })}
          </div>
          <p>Layout search replays your interactions at their recorded times.</p>
        </div>
      ) : view === 'brief' ? (
        <Brief
          venue={v}
          reference={refs[0]}
          hotspots={spots}
          prepared={prepared}
          mode={mode}
          objective={objective}
          budget={budget}
          setMode={setMode}
          setObjective={setObjective}
          setBudget={(b) => {
            setBudget(b)
            pool.cancel()
            void prepare(searchTrial(source), b)
          }}
          events={source.events}
          planned={planned}
          setPlanned={(x) => {
            setPlanned(x)
            pool.cancel()
            setRefs([])
            void prepare(searchTrial(source, x), budget)
          }}
          start={() => startSearch()}
        />
      ) : view === 'studio' && study ? (
        <>
          <Studio s={study} venue={v} compare={(c) => void showComparison(c)} restart={() => startSearch(true)} stop={stopSearch} />
          {preparing && (
            <p className="preparing mono" role="status">
              {preparing} · recomputing replay checkpoints for the selected layout
            </p>
          )}
        </>
      ) : view === 'lab' ? (
        <Lab reference={study?.reference ?? refs[0]} study={study} proposal={compare ?? study?.winner} />
      ) : null}
      <dialog ref={modal} onCancel={() => setOverlay('')} className={overlay} aria-modal="true" aria-label={overlay}>
        <button className="close" aria-label="Close" onClick={() => setOverlay('')}>
          <X />
        </button>
        {overlay === 'venues' && <Venues venues={presets} select={changeVenue} custom={wide ? () => setOverlay('editor') : undefined} />}
        {overlay === 'editor' && <Editor venue={v} save={changeVenue} />}
        {overlay === 'limits' && (
          <>
            <h2>Model limits</h2>
            <p>Use these results to compare layouts under shared assumptions. They cannot establish safe capacity or predict a real evacuation.</p>
            <p>Estimated single-floor geometry. People choose routes with immediate knowledge of door changes. The model omits smoke, panic, group behaviour, mobility differences beyond walking speed and conditions outside.</p>
            <p>Local density counts people within 0.8 m. Exposure adds person-seconds at 3 people/m² or above, an experimental threshold. The coloured field and contour lines are smoothed for display only.</p>
            <p>
              <span className="mono">Space</span> play or pause · <span className="mono">R</span> reset · <span className="mono">1–4</span> layers · <span className="mono">+ − 0</span> zoom with the drawing focused · <span className="mono">P</span> presentation · <span className="mono">Esc</span> back
            </p>
          </>
        )}
        {overlay === 'report' && <Report source={source} tick={savedTick} proof={proof} results={results} study={study} chosen={comparison ? compare : study?.winner} />}
      </dialog>
    </main>
  )
}
function status_(e: Entry) {
  return e.error ? 'Failed' : e.match === false ? 'Hash mismatch' : e.match ? 'Hash verified' : e.cached ? 'Cached' : e.outcome ? 'Measured' : e.progress ? 'Running' : 'Queued'
}
