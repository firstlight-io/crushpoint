import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, DoorClosed, RotateCcw, Radio } from 'lucide-react'
import { woxsen, banks, depth, pitch } from '../venue'
import { scenes } from './demo'

type Frame = { points: Float32Array; inside: number; rate: number; alert?: string }
const start = scenes.doors * 4,
  end = scenes.alert * 4

function Plan({ frame, closed }: { frame?: Frame; closed: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    ctx.setTransform(36, 0, 0, 36, 0, 0)
    ctx.clearRect(0, 0, 28, 23)
    if (!frame) return
    const pts = frame.points
    for (let i = 0; i < pts.length; i += 5) {
      if (pts[i] < 0) continue
      const rho = pts[i + 4]
      ctx.fillStyle = rho >= 4 ? '#ff552a' : rho >= 3 ? '#ffc876' : '#f2f2ed'
      ctx.beginPath()
      ctx.arc(pts[i], pts[i + 1], 0.149, 0, Math.PI * 2)
      ctx.fill()
    }
  }, [frame])
  return (
    <div
      className="model"
      role="img"
      aria-label={'Woxsen auditorium, estimated floor plan. Exit D2 is ' + (closed ? 'blocked' : 'open')}
    >
      <svg viewBox="0 0 36 28" aria-hidden="true">
        <g transform="translate(4 2)">
          <rect width="28" height="23" stroke="#b2b4b2" strokeWidth=".1" fill="none" />
          {woxsen.objects.map((b, i) => (
            <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="#242828" stroke="#6e7472" strokeWidth=".055" />
          ))}
          <text x="14" y="2.5">
            Stage
          </text>
          {banks(woxsen).map((b, i) => (
            <g key={i}>
              {Array.from({ length: woxsen.seats.rows }, (_, row) => (
                <path
                  key={row}
                  d={`M${b.x} ${b.y + depth * (row + 0.5)}h${b.w}`}
                  stroke="#393e40"
                  strokeWidth=".42"
                  strokeDasharray={`${pitch - 0.06} .06`}
                />
              ))}
            </g>
          ))}
          {woxsen.doors.map(({ at, width, side }, i) => {
            const x = side === 'S' ? at : side === 'E' ? 28 : 0,
              y = side === 'S' ? 23 : at
            const blocked = closed && i === 1
            return (
              <g key={i} transform={`translate(${x} ${y})`} fill={blocked ? '#ff7254' : '#95eddb'}>
                <rect x={-width / 2} y="-.13" width={width} height=".26" transform={side === 'S' ? undefined : 'rotate(90)'} />
                <text x={i === 0 ? 0 : i === 1 ? -2.4 : 2} y={i === 0 ? 1.83 : 0.33}>
                  D{i + 1}
                </text>
                {blocked && (
                  <circle
                    r="1.45"
                    fill="none"
                    stroke="currentColor"
                    color="#ff7254"
                    strokeWidth=".08"
                    strokeDasharray=".22 .12"
                  />
                )}
              </g>
            )
          })}
        </g>
      </svg>
      <canvas width="1008" height="828" ref={ref} />
    </div>
  )
}

export default function Playbook() {
  const [frames, setFrames] = useState<Frame[]>([])
  const [index, setIndex] = useState(start)
  const [running, setRunning] = useState(false)
  const [failed, setFailed] = useState(false)
  const primary = useRef<HTMLAnchorElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const focusNext = useRef(false)
  useEffect(() => {
    const target = index === end ? primary.current : trigger.current
    if (focusNext.current && !running && target) {
      if (document.activeElement === document.body) target.focus({ preventScroll: true })
      focusNext.current = false
    }
  }, [index, running])
  const frame = frames[index]
  const closed = running || index === end
  useEffect(() => {
    const worker = new Worker(new URL('./sample.ts', import.meta.url), { type: 'module' })
    const data: Frame[] = new Array(start)
    worker.onmessage = ({ data: f }) => {
      data.push(f)
      if (data.length === end + 1) {
        setFrames(data)
        worker.terminate()
      }
    }
    worker.onerror = () => setFailed(true)
    return () => worker.terminate()
  }, [])
  useEffect(() => {
    if (!running) return
    let raf = 0
    const t0 = performance.now()
    const play = (now: number) => {
      const i = Math.min(end, start + Math.floor((now - t0) * 0.008))
      setIndex(i)
      if (i < end) raf = requestAnimationFrame(play)
      else setRunning(false)
    }
    raf = requestAnimationFrame(play)
    return () => cancelAnimationFrame(raf)
  }, [running])
  function block() {
    focusNext.current = !!trigger.current?.matches(':focus-visible')
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) setIndex(end)
    else setRunning(true)
  }
  return (
    <section id="scenario" className="dark panel">
      <div className="story">
        <h2>
          One exit
          <br />
          goes quiet.
        </h2>
        <p>
          600 people are leaving Woxsen auditorium. Block the west exit and watch the monitor work from simulated door counts and
          density readings alone.
        </p>
        <div className="incident" role="status">
          <Radio size={21} />
          <span>
            {failed
              ? 'Preview unavailable. Open the simulator to run the scenario.'
              : !frame
                ? 'Preparing the model…'
                : (frame.alert ?? (closed ? 'Checking the drop in flow…' : 'All four exits are open'))}
          </span>
        </div>
        <div className="choices">
          {failed || index === end ? (
            <>
              <a ref={primary} className="action light" href="?scene=alert">
                <span className="desktop">Take over at 18 s</span>
                <span className="phone">View at 18 s</span>
                <ArrowUpRight />
              </a>
              {!failed && (
                <button
                  className="again"
                  onClick={(e) => {
                    focusNext.current = e.currentTarget.matches(':focus-visible')
                    setIndex(start)
                  }}
                >
                  <RotateCcw /> Reset
                </button>
              )}
            </>
          ) : (
            <>
              <button ref={trigger} className="action hot" disabled={!frame || running} onClick={block}>
                {running ? 'Monitoring at 2×' : 'Block exit D2'}
                <DoorClosed />
              </button>
              {!running && (
                <a className="link" href="?scene=doors">
                  <span className="desktop">Take over at 10 s</span>
                  <span className="phone">View at 10 s</span>
                  <ArrowUpRight />
                </a>
              )}
            </>
          )}
        </div>
      </div>
      <figure className="plate">
        <div className="caption">
          <span>Woxsen auditorium</span>
          <span>Estimated plan</span>
        </div>
        <Plan frame={frame} closed={closed} />
        <figcaption className="telemetry">
          <div>
            Simulated time<b>{(index / 4).toFixed(2)} s</b>
          </div>
          <div>
            Still inside<b>{frame?.inside ?? '—'}</b>
          </div>
          <div>
            D2 flow<b>{frame?.rate ?? '—'} /min</b>
          </div>
        </figcaption>
      </figure>
    </section>
  )
}
