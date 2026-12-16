import { useState } from 'react'
import { Cpu, Radio, ShieldAlert, GitCompare, CheckCircle2, Lock } from 'lucide-react'

type StageId = 'physics' | 'sensors' | 'detector' | 'counterfactual' | 'action'

type Stage = {
  id: StageId
  step: string
  title: string
  rate: string
  summary: string
  contract: string
  proof: string
  icon: typeof Cpu
}

const stages: Stage[] = [
  {
    id: 'physics',
    step: '01',
    title: 'Crowd physics',
    rate: '20 Hz · Web Worker',
    summary: '600 agents navigate seating banks, aisles and four doors on a 0.5 m spatial field grid. Deterministic seeded stepping replays bit-identically.',
    contract: 'Outputs: agent positions (x, y), local density ρ (people/m²), door crossings',
    proof: 'Door closure switches stay strictly inside the simulator. Nothing leaks past the sensor boundary.',
    icon: Cpu,
  },
  {
    id: 'sensors',
    step: '02',
    title: '12 blind sensors',
    rate: '1 Hz · SensorBus',
    summary: 'Four optical doorway counters (D1–D4) measure rolling exit flow in people/min; eight 3 × 3 m zone sensors sample local approach and aisle density.',
    contract: 'Inputs: noisy 1 Hz flow & density readings only · Zero access to door switches',
    proof: 'Mirroring physical IR break-beams and overhead people counters — swap the bus for MQTT hardware without changing a line of detector logic.',
    icon: Radio,
  },
  {
    id: 'detector',
    step: '03',
    title: 'Anomaly monitor',
    rate: '8 s median detect',
    summary: 'Tracks sustained flow collapse against each exit’s rolling baseline, cross-checked against crowd presence and neighbouring door rates to suppress normal pauses.',
    contract: 'Outputs: structured incident alert, evidence readings, severity, recommended action',
    proof: 'Evaluated on 200 unseen runs (seeds 100–139): 160/160 blockages detected, 0/40 false alarms on unblocked baselines.',
    icon: ShieldAlert,
  },
  {
    id: 'counterfactual',
    step: '04',
    title: 'Paired counterfactual',
    rate: 'Matched seed twin',
    summary: 'Splits the exact same crowd and blockage history into two parallel timelines — Live scenario vs Without monitor — so every delta is causal, never estimated.',
    contract: 'Measures: exposure delta (person-s ≥ 3/m²), 95% clearance delta, last-out delta',
    proof: '155 of 160 paired runs lowered crush exposure (-8.91% median); the 5 adverse runs are reported just as plainly.',
    icon: GitCompare,
  },
  {
    id: 'action',
    step: '05',
    title: 'Closed-loop response',
    rate: 'Ask · Auto · Off',
    summary: 'Operator approves a steward dispatch or PA reroute (Ask first), lets the policy act automatically (Auto), or observes unassisted flow (Off) — synced in Plan and 3D Axon.',
    contract: 'Actions: steward clearance at stalled exit, directional PA reroute, layout search hand-off',
    proof: 'Every intervention is logged with its exact simulation tick for deterministic replay and printable engineering reports.',
    icon: CheckCircle2,
  },
]

const nodes: { id: StageId; x: number; y: number; label: string; sub: string; side: 'sim' | 'mon' }[] = [
  { id: 'physics', x: 36, y: 84, label: 'Venue physics', sub: '600 agents · 20 Hz', side: 'sim' },
  { id: 'sensors', x: 248, y: 84, label: '12 blind sensors', sub: '4 counters + 8 zones', side: 'mon' },
  { id: 'detector', x: 460, y: 84, label: 'Monitor', sub: '8 s median detect', side: 'mon' },
  { id: 'counterfactual', x: 672, y: 34, label: 'Counterfactual', sub: 'Matched twin run', side: 'mon' },
  { id: 'action', x: 672, y: 138, label: 'Response', sub: 'Steward / PA / Auto', side: 'mon' },
]

export default function Architecture() {
  const [active, setActive] = useState<StageId>('sensors')
  const current = stages.find((s) => s.id === active) ?? stages[1]
  const Icon = current.icon

  return (
    <section className="arch panel" id="architecture">
      <div className="arch-head">
        <h2>
          Closed-loop IoT,
          <br />
          without cheating.
        </h2>
        <p>
          The monitor never reads the simulator’s door switches. It observes the room solely through twelve virtual sensors sampled
          once a second, isolates causal impact against a matched twin, and dispatches replayable actions.
        </p>
      </div>

      <div className="arch-board">
        <figure className="schematic-wrap">
          <svg className="schematic" viewBox="0 0 884 252" role="img" aria-label="Sensor-only closed-loop architecture diagram with isolation boundary between physics and monitor">
            <defs>
              <marker id="arr-ink" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M1 1.5 L8.5 5 L1 8.5" fill="none" stroke="#697384" strokeWidth="1.5" />
              </marker>
              <marker id="arr-hot" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                <path d="M1 1.5 L8.5 5 L1 8.5" fill="none" stroke="#ff5b31" strokeWidth="1.7" />
              </marker>
            </defs>

            {/* Zone labels */}
            <text x="36" y="24" className="sch-zone">
              SIMULATED VENUE
            </text>
            <text x="248" y="24" className="sch-zone">
              SENSOR-ONLY MONITOR &amp; DECISION ENGINE
            </text>

            {/* Hard isolation boundary */}
            <line x1="216" y1="12" x2="216" y2="238" className="sch-wall" />
            <rect x="163" y="206" width="106" height="24" rx="3" className="sch-wall-tag" />
            <text x="216" y="222" textAnchor="middle" className="sch-wall-text">
              NO DOOR STATE
            </text>

            {/* Signal paths */}
            <path
              d="M 192 114 L 244 114"
              className={'sch-wire ' + (active === 'physics' || active === 'sensors' ? 'on' : '')}
              markerEnd={active === 'physics' || active === 'sensors' ? 'url(#arr-hot)' : 'url(#arr-ink)'}
            />
            <path
              d="M 404 114 L 456 114"
              className={'sch-wire ' + (active === 'sensors' || active === 'detector' ? 'on' : '')}
              markerEnd={active === 'sensors' || active === 'detector' ? 'url(#arr-hot)' : 'url(#arr-ink)'}
            />
            <path
              d="M 616 102 C 644 102, 642 64, 668 64"
              className={'sch-wire ' + (active === 'detector' || active === 'counterfactual' ? 'on' : '')}
              markerEnd={active === 'detector' || active === 'counterfactual' ? 'url(#arr-hot)' : 'url(#arr-ink)'}
            />
            <path
              d="M 616 126 C 644 126, 642 168, 668 168"
              className={'sch-wire ' + (active === 'detector' || active === 'action' ? 'on' : '')}
              markerEnd={active === 'detector' || active === 'action' ? 'url(#arr-hot)' : 'url(#arr-ink)'}
            />
            {/* Feedback loop from Response back to Venue physics */}
            <path
              d="M 750 198 L 750 232 L 114 232 L 114 148"
              className={'sch-wire feedback ' + (active === 'action' || active === 'physics' ? 'on' : '')}
              markerEnd={active === 'action' || active === 'physics' ? 'url(#arr-hot)' : 'url(#arr-ink)'}
            />
            <text x="454" y="226" textAnchor="middle" className="sch-loop-label">
              Logged operator / auto intervention (exact tick)
            </text>

            {/* Animated dual telemetry packets: vermilion control loop + teal counterfactual branch */}
            <circle r="4" className="sch-pulse">
              <animateMotion dur="4.2s" repeatCount="indefinite" path="M 114 114 L 538 114 C 642 114, 642 168, 750 168 L 750 232 L 114 232 L 114 114" />
            </circle>
            <circle r="3.5" className="sch-pulse teal">
              <animateMotion dur="3.4s" repeatCount="indefinite" path="M 326 114 L 538 114 C 642 114, 642 64, 750 64" />
            </circle>

            {/* Interactive SVG nodes */}
            {nodes.map((n) => {
              const isOn = active === n.id
              return (
                <g
                  key={n.id}
                  className={'sch-node ' + (isOn ? 'on ' : '') + n.side}
                  onClick={() => setActive(n.id)}
                  style={{ cursor: 'pointer' }}
                >
                  <rect x={n.x} y={n.y} width="156" height="60" rx="5" />
                  <text x={n.x + 14} y={n.y + 26} className="sch-title">
                    {n.label}
                  </text>
                  <text x={n.x + 14} y={n.y + 45} className="sch-sub">
                    {n.sub}
                  </text>
                </g>
              )
            })}
          </svg>
        </figure>

        <div className="arch-controls" role="tablist" aria-label="Closed-loop system stages">
          {stages.map((s) => {
            const selected = s.id === active
            return (
              <button
                key={s.id}
                role="tab"
                aria-selected={selected}
                aria-controls="arch-detail"
                id={'tab-' + s.id}
                className={selected ? 'on' : ''}
                onClick={() => setActive(s.id)}
              >
                <span className="step">{s.step}</span>
                <span>{s.title}</span>
              </button>
            )
          })}
        </div>

        <div className="arch-detail" id="arch-detail" role="tabpanel" aria-labelledby={'tab-' + current.id}>
          <div className="arch-detail-head">
            <div className="arch-detail-title">
              <Icon size={20} aria-hidden="true" />
              <h3>{current.title}</h3>
            </div>
            <span className="arch-rate">{current.rate}</span>
          </div>
          <p>{current.summary}</p>
          <div className="arch-meta">
            <div>
              <span>Signal contract</span>
              <b>{current.contract}</b>
            </div>
            <div>
              <span>
                <Lock size={13} aria-hidden="true" /> Engineering guarantee
              </span>
              <b>{current.proof}</b>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
