import { useEffect, useState } from 'react'
import { ArrowDown, ArrowUp, ArrowUpRight, Menu, X, Plus, Minus } from 'lucide-react'
import mark from '../../symbol.svg'
import venue from '../../auditoriumpictures/WhatsApp Image 2026-12-16 at 1.18.40 PM (2).jpeg'
import evaluation from '../evidence/monitor-eval.json'
import Passage from './Passage'
import Playbook from './Playbook'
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
    'Send a steward, announce a route change or let Auto act. Compare the same crowd and blockage with and without the response. Track exposure to high density, time to 95% out and the last departure.',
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
  ['platform', 'Platform'],
  ['evidence', 'Evidence'],
]
function Brand() {
  return (
    <a href="#top" className="brand">
      <img src={mark} alt="" />
      Crushpoint
    </a>
  )
}
function Navigation() {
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
      <a className="action ink" href="?scene=ready">
        Open simulator <ArrowUpRight />
      </a>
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
        <figure>
          <img alt="Rows of tiered seating and desks as seen from the front of the auditorium" src={venue} loading="lazy" />
          <figcaption>
            Woxsen University <span>Kamkole, Telangana</span>
          </figcaption>
        </figure>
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
function Evidence() {
  return (
    <section className="evidence panel" id="evidence">
      <div className="story">
        <h2>
          What changed
          <br />
          when we acted?
        </h2>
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
      </div>
      <div className="outcomes">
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
                <td>{signed(row.median_exposure_change_pct)}%</td>
                <td className={row.median_end_change_s > 0 ? 'adverse' : ''}>{signed(row.median_end_change_s)} s</td>
              </tr>
            ))}
          </tbody>
        </table>
        <small>
          Woxsen model, seeds {eval_seeds.join('–')}. Each mark represents a matched pair, grouped by outcome. Exposure counts
          person-seconds at or above 3 people/m².
        </small>
      </div>
    </section>
  )
}
export default function Showcase() {
  useEffect(() => {
    const id = location.hash.slice(1)
    if (chapters.some(([key]) => key === id)) document.getElementById(id)?.scrollIntoView({ behavior: 'instant' })
  }, [])
  return (
    <div className="showcase" id="top">
      <a className="skip" href="#scenario">
        Skip to simulation
      </a>
      <Navigation />
      <main>
        <section className="hero">
          <div className="hero-copy">
            <h1>
              Read the
              <br />
              crowd.
            </h1>
            <p>Simulate crowd movement, spot bottlenecks and test a response before the doors open.</p>
            <a className="action hot" href="#scenario">
              Run the scenario <ArrowDown />
            </a>
          </div>
          <Passage fallback={venue} />
        </section>
        <Playbook />
        <Platform />
        <Evidence />
        <section className="close dark">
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
              Start with a full house, or step in eight seconds after D2 closes. The next decision is yours.
            </p>
            <p className="phone">
              Explore a read-only replay here. Open the simulator on a laptop to control exits and approve actions.
            </p>
            <div className="choices">
              <a className="action hot" href="?scene=alert">
                <span className="desktop">Respond to the alert</span>
                <span className="phone">View the alert</span>
                <ArrowUpRight />
              </a>
              <a className="link" href="?scene=ready">
                Start fresh <ArrowUpRight />
              </a>
            </div>
          </div>
        </section>
      </main>
      <footer className="dark">
        <Brand />
        <small>
          Simulated sensors and estimated geometry. For comparing scenarios only. No safe capacity or real evacuation outcome can
          be inferred.
        </small>
        <a className="link" href="#top">
          Back to top <ArrowUp />
        </a>
      </footer>
    </div>
  )
}
