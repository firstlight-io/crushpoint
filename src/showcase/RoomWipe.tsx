import { useRef, useState } from 'react'
import { MoveHorizontal } from 'lucide-react'
import { woxsen, banks, depth, pitch } from '../venue'

export type HallView = {
  id: string
  label: string
  src: string
  alt: string
  caption: string
  detail: string
}

// Interactive before/after architectural wipe: drag or use arrow keys to wipe the
// real Woxsen auditorium photograph directly into Crushpoint's 12-sensor digital twin.
export default function RoomWipe({ views }: { views: readonly HallView[] }) {
  const [photo, setPhoto] = useState(0)
  const [split, setSplit] = useState(52)
  const frameRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const active = views[photo]

  const updateFromClientX = (clientX: number) => {
    const rect = frameRef.current?.getBoundingClientRect()
    if (!rect || !rect.width) return
    const next = Math.round(((clientX - rect.left) / rect.width) * 100)
    setSplit(Math.max(8, Math.min(92, next)))
  }

  return (
    <div className="wipe-block">
      <div className="specimen-bar" role="group" aria-label="Auditorium reference views">
        {views.map((v, i) => (
          <button
            key={v.id}
            type="button"
            className={photo === i ? 'on' : ''}
            aria-pressed={photo === i}
            onClick={() => setPhoto(i)}
          >
            {v.label}
          </button>
        ))}
        <span className="wipe-hint desktop" aria-hidden="true">
          Drag to compare twin
        </span>
      </div>

      <figure className="specimen">
        <div
          ref={frameRef}
          className="wipe-stage"
          onPointerDown={(e) => {
            dragging.current = true
            e.currentTarget.setPointerCapture(e.pointerId)
            updateFromClientX(e.clientX)
          }}
          onPointerMove={(e) => {
            if (dragging.current) updateFromClientX(e.clientX)
          }}
          onPointerUp={() => {
            dragging.current = false
          }}
          onPointerCancel={() => {
            dragging.current = false
          }}
        >
          {/* Base layer: actual Woxsen auditorium photo */}
          <img className="wipe-photo" alt={active.alt} src={active.src} />

          {/* Overlay layer: clipped 12-sensor architectural CAD digital twin */}
          <div className="wipe-twin" style={{ clipPath: `inset(0 0 0 ${split}%)` }} aria-hidden="true">
            <svg viewBox="0 0 38 31" className="wipe-svg">
              <g transform="translate(5 4.6)">
                {/* Dimension lines */}
                <line x1="0" y1="-1.1" x2="28" y2="-1.1" stroke="#525a66" strokeWidth=".08" />
                <text x="14" y="-1.45" className="wipe-dim">
                  28.00 m · 644 m² estimated
                </text>
                <line x1="-1.3" y1="0" x2="-1.3" y2="23" stroke="#525a66" strokeWidth=".08" />
                <text x="-1.75" y="11.5" transform="rotate(-90 -1.75 11.5)" className="wipe-dim">
                  23.00 m
                </text>

                {/* Floor slab + interior boundary */}
                <rect width="28" height="23" fill="#0d1015" stroke="#d9e0ea" strokeWidth=".14" />

                {/* Stage & fixtures */}
                {woxsen.objects.map((b, i) => (
                  <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} fill="#181d25" stroke="#535d6c" strokeWidth=".07" />
                ))}
                <text x="14" y="2.55" className="wipe-stage-txt">
                  STAGE
                </text>

                {/* Tiered seating rows */}
                {banks(woxsen).map((b, i) => (
                  <g key={i}>
                    {Array.from({ length: woxsen.seats.rows }, (_, row) => (
                      <path
                        key={row}
                        d={`M${b.x} ${b.y + depth * (row + 0.5)}h${b.w}`}
                        stroke="#2b323e"
                        strokeWidth=".4"
                        strokeDasharray={`${pitch - 0.06} .06`}
                      />
                    ))}
                  </g>
                ))}

                {/* Four aisle density sensor zones */}
                {[
                  [9.4, 8.2],
                  [18.6, 8.2],
                  [9.4, 15.2],
                  [18.6, 15.2],
                ].map(([cx, cy], i) => (
                  <g key={'aisle-' + i}>
                    <rect
                      x={cx - 1.5}
                      y={cy - 1.5}
                      width="3"
                      height="3"
                      fill="rgba(134, 218, 207, 0.06)"
                      stroke="#86dacf"
                      strokeOpacity="0.45"
                      strokeWidth=".08"
                      strokeDasharray=".28 .22"
                    />
                    <circle cx={cx} cy={cy} r=".18" fill="#86dacf" />
                    <circle cx={cx} cy={cy} r=".55" fill="none" stroke="#86dacf" strokeWidth=".06" className="wipe-beacon" />
                  </g>
                ))}

                {/* Four doorway optical counters + approach sensor footprints */}
                {woxsen.doors.map(({ at, width, side }, i) => {
                  const x = side === 'S' ? at : side === 'E' ? 28 : 0,
                    y = side === 'S' ? 23 : at
                  const sx = side === 'S' ? at - 1.5 : side === 'E' ? 25 : 0
                  const sy = side === 'S' ? 20 : Math.min(20, Math.max(0, at - 1.5))
                  const isD2 = i === 1
                  const tone = isD2 ? '#ff6a4a' : '#86dacf'
                  return (
                    <g key={i}>
                      <rect
                        x={sx}
                        y={sy}
                        width="3"
                        height="3"
                        fill={isD2 ? 'rgba(255, 77, 46, 0.14)' : 'rgba(134, 218, 207, 0.08)'}
                        stroke={tone}
                        strokeOpacity="0.72"
                        strokeWidth=".09"
                        strokeDasharray=".28 .22"
                      />
                      <circle cx={sx + 1.5} cy={sy + 1.5} r=".16" fill={tone} />
                      <g transform={`translate(${x} ${y})`} fill={tone}>
                        <rect x={-width / 2} y="-.16" width={width} height=".32" transform={side === 'S' ? undefined : 'rotate(90)'} />
                        <text x={i === 0 ? 0 : i === 1 ? -2.2 : 2.1} y={i === 0 ? 1.8 : 0.35} className="wipe-door-txt">
                          D{i + 1}
                        </text>
                      </g>
                    </g>
                  )
                })}
              </g>
            </svg>
          </div>

          {/* Corner state badges */}
          <span className="wipe-tag left" aria-hidden="true">
            Real auditorium
          </span>
          <span className="wipe-tag right" aria-hidden="true">
            Digital twin · 12 sensors
          </span>

          {/* Interactive divider handle */}
          <div
            className="wipe-handle"
            style={{ left: split + '%' }}
            role="slider"
            tabIndex={0}
            aria-label="Compare real auditorium photo with digital twin floor plan"
            aria-valuemin={8}
            aria-valuemax={92}
            aria-valuenow={split}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault()
                setSplit((s) => Math.max(8, s - 6))
              } else if (e.key === 'ArrowRight') {
                e.preventDefault()
                setSplit((s) => Math.min(92, s + 6))
              }
            }}
          >
            <span className="wipe-knob" aria-hidden="true">
              <MoveHorizontal size={15} />
            </span>
          </div>
        </div>

        <figcaption>
          {active.caption} <span>{active.detail}</span>
        </figcaption>
      </figure>
    </div>
  )
}
