import { useEffect, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Menu, X, Plus, Minus, Presentation } from 'lucide-react'
import mark from '../../symbol.svg'
import venueSeating from '../../auditoriumpictures/WhatsApp Image 2026-12-16 at 1.18.40 PM (2).jpeg'
import venueSolvex from '../../auditoriumpictures/WhatsApp Image 2026-12-16 at 1.18.37 PM.jpeg'
import evaluation from '../evidence/monitor-eval.json'
import optBench from '../evidence/optimizer-bench.json'
import Passage from './Passage'
import Playbook from './Playbook'
import Architecture from './Architecture'
import RoomWipe, { type HallView } from './RoomWipe'
import './showcase.css'

const modules = [
  [
    'Model a venue',
    'Choose a seated auditorium, lecture hall or concert floor. Edit the rooms, doors and fixtures, then follow individual walkers in plan or explore the cutaway 3D view. The Woxsen model uses a reported 644 m² floor area and estimated geometry.',
  ],
  [
    'Listen to the sensors',
    'Four door counters and eight density sensors sample the auditorium once a simulated second. The monitor looks for sustained crowding, stalled exits and uneven flow. It never sees the simulation’s door switches.',
  ],
  [
    'Test a response',
    'Send a steward, announce a route change or let Auto act. Compare the same crowd and blockage with and without the response — synced live in both 2D plan and 3D cutaway. Track exposure, time to 95% out and the last departure.',
  ],
  [
    'Search for a better layout',
    'Set what can move, from temporary fixtures to hypothetical new openings. Rank alternatives by congestion, clearance or disruption. Run paired trials with fresh seeds to see which improvements hold up.',
  ],
  [
    'Reproduce the result',
    'Inspect the difference map, print the engineering report or export the event log for deterministic replay. The simulation runs locally in browser workers. No camera feed, account or cloud connection is required.',
  ],
]

const chapters = [
  ['scenario', 'Simulation'],
  ['architecture', 'Sensors'],
  ['platform', 'Platform'],
  ['evidence', 'Evidence'],
] as const

const deckSlides = [
  {
    id: 'top',
    title: 'Hook · Bottleneck physics',
    timing: '0:00 – 0:20',
    cue: 'Click “Widen passage” to show 2,600 walkers decompressing live as the opening widens from 1.2 m to 3.5 m.',
  },
  {
    id: 'scenario',
    title: 'Live incident · 600 people',
    timing: '0:20 – 0:50',
    cue: 'Click “Block exit D2” — watch D2 collapse from 84 to 0 /min while D1, D3, D4 stay active and the monitor flags it in 8 s.',
  },
  {
    id: 'architecture',
    title: 'Theme 08 · Blind sensor loop',
    timing: '0:50 – 1:15',
    cue: 'Point to the red “NO DOOR STATE” cut-line: 12 sensors only, matched twin counterfactual, zero cheating.',
  },
  {
    id: 'platform',
    title: 'Real room · Wipe to digital twin',
    timing: '1:15 – 1:35',
    cue: 'Toggle “SolvEx hall & exits” and drag the wipe handle — show the exact room the judges sit in turning into the 12-sensor model.',
  },
  {
    id: 'evidence',
    title: 'Proof · 200 runs + optimizer',
    timing: '1:35 – 1:55',
    cue: 'Highlight 160/160 detections, 0/40 false alarms, honest D3 trade-off, then flip to Layout optimizer (-35.5% to -44.2%).',
  },
  {
    id: 'controls',
    title: 'Hand-off · Live 3D simulator',
    timing: '1:55+',
    cue: 'Click “Respond to the alert” → toggle Timelines → switch to Axon → let a judge block any exit or run “Find a better layout”.',
  },
]

const hallViews: readonly HallView[] = [
  {
    id: 'seating',
    label: 'Seating & podium',
    src: venueSeating,
    alt: 'Rows of tiered seating and desks as seen from the front of the auditorium',
    caption: 'Woxsen University',
    detail: 'Kamkole, Telangana · 644 m² estimated footprint',
  },
  {
    id: 'solvex',
    label: 'SolvEx hall & exits',
    src: venueSolvex,
    alt: 'Woxsen auditorium stage screen displaying SolvEx with twin dark exit doors on both sides',
    caption: 'Live event room',
    detail: 'Twin front-side doors and tiered oak desks modeled in 2D + 3D',
  },
]

function Brand() {
  return (
    <a href="#top" className="brand">
      <img src={mark} alt="" />
      Crushpoint
    </a>
  )
}

function Navigation({
  presenter,
  onPresenter,
  progress,
}: {
  presenter: boolean
  onPresenter: () => void
  progress: number
}) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) {
        setOpen(false)
        document.getElementById('menu-toggle')?.focus()
      }
    }
    window.addEventListener('keydown', esc)
    return () => window.removeEventListener('keydown', esc)
  }, [open])
  return (
    <header
      onClick={(e) => {
        if ((e.target as Element).closest('a')) setOpen(false)
      }}
    >
      <div className="nav-inner">
        <Brand />
        <button
          id="menu-toggle"
          aria-expanded={open}
          aria-controls="chapters"
          aria-label={open ? 'Close menu' : 'Open menu'}
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
        <nav id="chapters" className={open ? 'open' : ''} aria-label="Sections">
          {chapters.map(([id, label]) => (
            <a key={id} href={'#' + id}>
              {label}
            </a>
          ))}
        </nav>
        <div className="nav-actions">
          <button
            type="button"
            className={'deck-toggle desktop ' + (presenter ? 'on' : '')}
            aria-pressed={presenter}
            onClick={onPresenter}
            title="Toggle judge presenter bar (P)"
          >
            <Presentation size={15} aria-hidden="true" />
            Pitch deck
            <kbd aria-hidden="true">P</kbd>
          </button>
          <a className="action ink" href="?scene=ready">
            Open simulator <ArrowUpRight />
          </a>
        </div>
      </div>
      <div className="nav-progress" aria-hidden="true">
        <i style={{ transform: `scaleX(${progress})` }} />
      </div>
    </header>
  )
}

function Platform() {
  const [current, show] = useState(0)
  return (
    <section className="platform panel" id="platform">
      <div>
        <h2>
          From floor plan
          <br />
          to stress test.
        </h2>
        <RoomWipe views={hallViews} />
      </div>
      <div className="modules">
        {modules.map(([title, text], i) => (
          <div className="module" key={title}>
            <h3>
              <button aria-expanded={current === i} aria-controls={'detail-' + i} onClick={() => show(current === i ? -1 : i)}>
                {title} {current === i ? <Minus /> : <Plus />}
              </button>
            </h3>
            <p id={'detail-' + i} hidden={current !== i}>
              {text}
            </p>
          </div>
        ))}
      </div>
    </section>
  )
}

const { blocked, effect, baseline, eval_seeds } = evaluation
const signed = (n: number) => (n > 0 ? '+' : '') + n
const woxsenOpt = optBench.cases.find((c) => c.case.includes('Woxsen auditorium') && c.live.confirmed && c.live.winner)

function Evidence() {
  const [tab, setTab] = useState<'monitor' | 'optimizer'>('monitor')
  return (
    <section className="evidence panel" id="evidence">
      <div className="story">
        <h2>
          What changed
          <br />
          when we acted?
        </h2>
        <div className="ev-tabs" role="tablist" aria-label="Evaluation datasets">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'monitor'}
            className={tab === 'monitor' ? 'on' : ''}
            onClick={() => setTab('monitor')}
          >
            Sensor monitor · {blocked.runs + baseline.runs} runs
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'optimizer'}
            className={tab === 'optimizer' ? 'on' : ''}
            onClick={() => setTab('optimizer')}
          >
            Layout optimizer · {optBench.summary.live.cases} cases
          </button>
        </div>

        {tab === 'monitor' ? (
          <>
            <p>
              We ran {baseline.runs} simulated crowds per exit, closing one door 10 seconds into each run. The monitor detected{' '}
              {blocked.detected} of {blocked.runs} blockages in a median of {blocked.median_detect_s} seconds. It raised{' '}
              {baseline.false_blocked_alarms} false blockage alerts in {baseline.runs} unblocked runs.
            </p>
            <p>
              Across matched runs, the median change in exposure with automatic responses was{' '}
              {signed(effect.median_exposure_change_pct)}%. In {effect.worse_exposure} runs, exposure rose. With D3 blocked, the
              median time to the last departure increased even as exposure fell.
            </p>
            <dl className="proof-strip">
              <div>
                <dt>Blockages detected</dt>
                <dd>
                  {blocked.detected}/{blocked.runs}
                </dd>
              </div>
              <div>
                <dt>Median latency</dt>
                <dd>{blocked.median_detect_s} s</dd>
              </div>
              <div>
                <dt>False alarms</dt>
                <dd>
                  {baseline.false_blocked_alarms}/{baseline.runs}
                </dd>
              </div>
              <div>
                <dt>Median exposure</dt>
                <dd className="teal">{signed(effect.median_exposure_change_pct)}%</dd>
              </div>
            </dl>
          </>
        ) : (
          <>
            <p>
              Every layout candidate is searched inside browser workers under explicit physical constraints — from movable
              registration desks to wider aisles — then confirmed on unseen holdout seeds before a winner is declared.
            </p>
            <p>
              Across {optBench.summary.live.cases} venue-and-constraint test cases, confirmed layouts cut mean high-density
              exposure by {optBench.summary.live.meanExposureConfirmed.toFixed(1)}% in live search and{' '}
              {optBench.summary.thorough.meanExposureConfirmed.toFixed(1)}% in thorough search, holding up across{' '}
              {optBench.summary.live.holdout} and {optBench.summary.thorough.holdout} holdout seeds.
            </p>
            <dl className="proof-strip">
              <div>
                <dt>Live mean delta</dt>
                <dd className="teal">{optBench.summary.live.meanExposureConfirmed.toFixed(1)}%</dd>
              </div>
              <div>
                <dt>Live holdout</dt>
                <dd>{optBench.summary.live.holdout}</dd>
              </div>
              <div>
                <dt>Thorough delta</dt>
                <dd className="teal">{optBench.summary.thorough.meanExposureConfirmed.toFixed(1)}%</dd>
              </div>
              <div>
                <dt>Thorough holdout</dt>
                <dd>{optBench.summary.thorough.holdout}</dd>
              </div>
            </dl>
          </>
        )}
      </div>

      <div className="outcomes">
        {tab === 'monitor' ? (
          <>
            <figure>
              <div className="matrix" aria-hidden="true">
                {Array.from({ length: effect.pairs }, (_, i) => (
                  <i
                    key={i}
                    className={i < effect.improved_exposure ? 'better' : i < effect.pairs - effect.worse_exposure ? 'same' : 'worse'}
                  />
                ))}
              </div>
              <figcaption>
                <span>{effect.improved_exposure} lower exposure</span>
                {effect.improved_exposure + effect.worse_exposure < effect.pairs && (
                  <span>{effect.pairs - effect.improved_exposure - effect.worse_exposure} unchanged</span>
                )}
                <span>{effect.worse_exposure} higher</span>
              </figcaption>
            </figure>
            <table>
              <caption>Median change with Auto, by blocked exit</caption>
              <thead>
                <tr>
                  <th>Exit</th>
                  <th>Exposure</th>
                  <th>Last out</th>
                </tr>
              </thead>
              <tbody>
                {Object.entries(effect.per_door).map(([door, row]) => (
                  <tr key={door}>
                    <th scope="row">{door}</th>
                    <td className="good">{signed(row.median_exposure_change_pct)}%</td>
                    <td className={row.median_end_change_s > 0 ? 'adverse' : ''}>{signed(row.median_end_change_s)} s</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <small>
              Woxsen model, seeds {eval_seeds.join('–')}. Each mark represents a matched pair, grouped by outcome. Exposure counts
              person-seconds at or above 3 people/m².
            </small>
          </>
        ) : (
          <>
            <table>
              <caption>Adaptive layout search benchmark (17 test cases)</caption>
              <thead>
                <tr>
                  <th>Budget</th>
                  <th>Confirmed</th>
                  <th>Mean exposure</th>
                  <th>Holdout</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">Live (13 evals)</th>
                  <td>
                    {optBench.summary.live.confirmed}/{optBench.summary.live.cases}
                  </td>
                  <td className="good">{optBench.summary.live.meanExposureConfirmed.toFixed(1)}%</td>
                  <td>{optBench.summary.live.holdout}</td>
                </tr>
                <tr>
                  <th scope="row">Thorough (72 evals)</th>
                  <td>
                    {optBench.summary.thorough.confirmed}/{optBench.summary.thorough.cases}
                  </td>
                  <td className="good">{optBench.summary.thorough.meanExposureConfirmed.toFixed(1)}%</td>
                  <td>{optBench.summary.thorough.holdout}</td>
                </tr>
                <tr>
                  <th scope="row">Baseline v1</th>
                  <td>
                    {optBench.summary.v1.confirmed}/{optBench.summary.v1.cases}
                  </td>
                  <td className="good">{optBench.summary.v1.meanExposureConfirmed.toFixed(1)}%</td>
                  <td>{optBench.summary.v1.holdout}</td>
                </tr>
              </tbody>
            </table>
            {woxsenOpt?.live.winner && (
              <div className="opt-finding">
                <span>
                  Woxsen auditorium · confirmed live winner ({woxsenOpt.live.holdout?.passed}/{woxsenOpt.live.holdout?.of}{' '}
                  holdout seeds)
                </span>
                <strong>{woxsenOpt.live.winner}</strong>
                <p>
                  Cut high-density exposure by{' '}
                  <b>{woxsenOpt.live.exposure !== null ? woxsenOpt.live.exposure.toFixed(1) + '%' : '—'}</b> (
                  {woxsenOpt.live.holdout ? woxsenOpt.live.holdout.meanExposure.toFixed(1) + '% holdout mean' : 'verified'}) —
                  inspectable side by side inside A-301 Comparison in both 2D Plan and 3D Axon.
                </p>
              </div>
            )}
            <small>
              Benchmarked via npm run bench:optimizer. Candidates failing holdout confirmation are never promoted to a winner.
            </small>
          </>
        )}
      </div>
    </section>
  )
}

function PresenterBar({
  slideIndex,
  onGo,
  onClose,
}: {
  slideIndex: number
  onGo: (idx: number) => void
  onClose: () => void
}) {
  const slide = deckSlides[slideIndex] ?? deckSlides[0]
  return (
    <aside className="presenter-bar" aria-label="Pitch deck presenter controls">
      <div className="pb-left">
        <span className="pb-count">
          {String(slideIndex + 1).padStart(2, '0')} / {String(deckSlides.length).padStart(2, '0')}
        </span>
        <span className="pb-time">{slide.timing}</span>
        <strong className="pb-title">{slide.title}</strong>
      </div>
      <p className="pb-cue">{slide.cue}</p>
      <div className="pb-actions">
        <button
          type="button"
          aria-label="Previous slide"
          disabled={slideIndex === 0}
          onClick={() => onGo(Math.max(0, slideIndex - 1))}
        >
          <ArrowLeft size={16} />
        </button>
        <button
          type="button"
          aria-label="Next slide"
          disabled={slideIndex === deckSlides.length - 1}
          onClick={() => onGo(Math.min(deckSlides.length - 1, slideIndex + 1))}
        >
          <ArrowRight size={16} />
        </button>
        <a className="pb-launch" href="?scene=alert">
          Live alert <ArrowUpRight size={15} />
        </a>
        <button type="button" className="pb-close" aria-label="Close pitch deck bar" onClick={onClose}>
          <X size={16} />
        </button>
      </div>
    </aside>
  )
}

export default function Showcase() {
  const [presenter, setPresenter] = useState(false)
  const [slideIndex, setSlideIndex] = useState(0)
  const [progress, setProgress] = useState(0)

  const goToSlide = (idx: number) => {
    const clamped = Math.max(0, Math.min(deckSlides.length - 1, idx))
    setSlideIndex(clamped)
    const target = document.getElementById(deckSlides[clamped].id)
    target?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }

  useEffect(() => {
    const id = location.hash.slice(1)
    if (chapters.some(([key]) => key === id)) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' })
  }, [])

  useEffect(() => {
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight
      setProgress(max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    const els = deckSlides.map((s) => document.getElementById(s.id)).filter(Boolean) as HTMLElement[]
    if (!els.length) return
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0]
        if (!visible) return
        const idx = deckSlides.findIndex((s) => s.id === visible.target.id)
        if (idx >= 0) setSlideIndex(idx)
      },
      { threshold: [0.25, 0.55] },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'p' || e.key === 'P') {
        setPresenter((p) => !p)
      } else if (presenter && (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === 'j' || e.key === 'J')) {
        e.preventDefault()
        goToSlide(slideIndex + 1)
      } else if (presenter && (e.key === 'ArrowLeft' || e.key === 'PageUp' || e.key === 'k' || e.key === 'K')) {
        e.preventDefault()
        goToSlide(slideIndex - 1)
      } else if (presenter && e.key === 'Escape') {
        setPresenter(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [presenter, slideIndex])

  return (
    <div className={'showcase ' + (presenter ? 'presenting' : '')} id="top">
      <a className="skip" href="#scenario">
        Skip to simulation
      </a>
      <Navigation presenter={presenter} onPresenter={() => setPresenter((p) => !p)} progress={progress} />
      <main>
        <section className="hero">
          <div className="hero-inner">
            <div className="hero-copy">
              <h1>
                Read the
                <br />
                crowd.
              </h1>
              <p>
                Simulate 600-person movement, detect stalled exits from blind sensors alone, and compare interventions live in 2D
                Plan and 3D Axon before the doors open.
              </p>
              <div className="hero-actions">
                <a className="action hot" href="#scenario">
                  Run the scenario <ArrowDown />
                </a>
                <a className="action ghost" href="?scene=alert">
                  Jump to live alert <ArrowUpRight />
                </a>
              </div>
              <dl className="hero-specs" aria-label="Verified system specifications">
                <div>
                  <dt>Crowd engine</dt>
                  <dd>20 Hz · 600 agents</dd>
                </div>
                <div>
                  <dt>Blind sensors</dt>
                  <dd>12 nodes · 1 Hz</dd>
                </div>
                <div>
                  <dt>Unseen eval</dt>
                  <dd className="teal">160/160 · 8 s</dd>
                </div>
                <div>
                  <dt>False alarms</dt>
                  <dd>0 / 40 runs</dd>
                </div>
              </dl>
            </div>
          </div>
          <Passage fallback={venueSeating} />
        </section>
        <div className="grid-rail">
          <Playbook />
          <Architecture />
          <Platform />
          <Evidence />
          <section className="close dark" id="controls">
            <h2 className="desktop">
              Your turn
              <br />
              at the controls.
            </h2>
            <h2 className="phone">
              Watch the
              <br />
              response.
            </h2>
            <div>
              <p className="desktop">
                Start with a full house, or step in eight seconds after D2 closes — compare timelines live in 2D Plan or synced
                3D Axon.
              </p>
              <p className="phone">
                Explore a read-only replay here. Open the simulator on a laptop to control exits and approve actions.
              </p>
              <div className="launch-grid">
                <a className="launch-card primary" href="?scene=alert">
                  <span className="lc-meta">00:18.0 · D2 blocked · Alert live</span>
                  <strong className="desktop">
                    Respond to the alert <ArrowUpRight />
                  </strong>
                  <strong className="phone">
                    View the alert <ArrowUpRight />
                  </strong>
                </a>
                <a className="launch-card" href="?scene=ready">
                  <span className="lc-meta">00:00.0 · 600 inside · All exits open</span>
                  <strong>
                    Start fresh <ArrowUpRight />
                  </strong>
                </a>
                <a className="launch-card desktop" href="?scene=doors">
                  <span className="lc-meta">00:10.0 · Crowd at doors · Pick an exit</span>
                  <strong>
                    Jump to 10 s <ArrowUpRight />
                  </strong>
                </a>
              </div>
            </div>
          </section>
        </div>
      </main>
      <footer className="dark">
        <div className="footer-inner">
          <Brand />
          <small>
            Simulated sensors and estimated geometry. For comparing scenarios only. No safe capacity or real evacuation outcome
            can be inferred.
          </small>
          <a className="link" href="#top">
            Back to top <ArrowUp />
          </a>
        </div>
      </footer>
      {presenter && <PresenterBar slideIndex={slideIndex} onGo={goToSlide} onClose={() => setPresenter(false)} />}
    </div>
  )
}
