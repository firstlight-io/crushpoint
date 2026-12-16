// Minimal SVG chart primitives with one visual grammar: hairline axes in the
// label tone, mono tick labels, data in bone, comparison in lime, limits in
// red. Every chart states its units and draws only supplied measurements.
import type { ReactNode } from 'react'

export type Scale = { min: number; max: number; px: [number, number] }
export const scale = (s: Scale) => (v: number) => s.px[0] + ((v - s.min) / (s.max - s.min || 1)) * (s.px[1] - s.px[0])
export function ticks(min: number, max: number, count = 4) {
  const span = max - min || 1,
    step0 = span / count,
    p = 10 ** Math.floor(Math.log10(step0)),
    m = step0 / p,
    step = (m < 1.5 ? 1 : m < 3 ? 2 : m < 7 ? 5 : 10) * p
  const out: number[] = []
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(+v.toFixed(10))
  return out
}
export const fmt = (v: number, digits = 0) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : v.toFixed(digits))

export function Frame({
  width,
  height,
  x,
  y,
  xLabel,
  yLabel,
  xTicks,
  yTicks,
  xFormat = (v: number) => fmt(v),
  yFormat = (v: number) => fmt(v),
  children,
  title,
  className,
}: {
  width: number
  height: number
  x: Scale
  y: Scale
  xLabel: string
  yLabel: string
  xTicks?: number[]
  yTicks?: number[]
  xFormat?: (v: number) => string
  yFormat?: (v: number) => string
  children: ReactNode
  title: string
  className?: string
}) {
  const sx = scale(x),
    sy = scale(y)
  const xt = xTicks ?? ticks(x.min, x.max),
    yt = yTicks ?? ticks(y.min, y.max)
  return (
    <svg className={'chart ' + (className ?? '')} viewBox={'0 0 ' + width + ' ' + height} role="img" aria-label={title}>
      <g className="grid">
        {yt.map((v) => (
          <line key={'y' + v} x1={x.px[0]} x2={x.px[1]} y1={sy(v)} y2={sy(v)} />
        ))}
      </g>
      <g className="axis">
        <line x1={x.px[0]} x2={x.px[1]} y1={y.px[0]} y2={y.px[0]} />
        <line x1={x.px[0]} x2={x.px[0]} y1={y.px[0]} y2={y.px[1]} />
        {xt.map((v) => (
          <text key={'xt' + v} x={sx(v)} y={y.px[0] + 14} textAnchor="middle">
            {xFormat(v)}
          </text>
        ))}
        {yt.map((v) => (
          <text key={'yt' + v} x={x.px[0] - 6} y={sy(v) + 3.5} textAnchor="end">
            {yFormat(v)}
          </text>
        ))}
        <text className="label" x={x.px[1]} y={y.px[0] + 29} textAnchor="end">
          {xLabel}
        </text>
        <text className="label" x={x.px[0]} y={y.px[1] - 9} textAnchor="start">
          {yLabel}
        </text>
      </g>
      {children}
    </svg>
  )
}
export const path = (pts: [number, number][]) => pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1)).join('')
export const steps = (pts: [number, number][]) =>
  pts.map((p, i) => (i ? 'H' + p[0].toFixed(1) + 'V' + p[1].toFixed(1) : 'M' + p[0].toFixed(1) + ' ' + p[1].toFixed(1))).join('')
