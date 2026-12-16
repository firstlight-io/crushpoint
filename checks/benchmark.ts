import { Engine } from '../src/engine'
import { base, campus, festival, lecture, limit, woxsen } from '../src/venue'
for (const [v, d] of [
  [festival, -1],
  [campus, -1],
  [campus, 0],
  [campus, 1],
  [campus, 2],
  [lecture, -1],
  [woxsen, -1],
] as const) {
  const start = performance.now()
  const e = new Engine(base(v))
  if (d >= 0) e.apply({ door: d, closed: true })
  e.step(limit)
  const ms = Math.round(performance.now() - start)
  const m = e.metrics()
  console.log(
    v.name,
    d < 0 ? 'open' : 'D' + (d + 1) + ' closed',
    ms + 'ms',
    'remaining',
    m.left,
    'T95',
    m.t95?.toFixed(2),
    'clear',
    m.end?.toFixed(2),
    'exposure',
    Math.round(m.exposure),
    'hash',
    e.stateHash(),
  )
  if (e.left)
    console.log(
      [...e.x]
        .map((x, i) => [x, e.y[i], e.dest[i], e.rowEnd[i]])
        .filter((a) => a[0] >= 0)
        .slice(0, 4),
    )
  if (e.left || (v === festival && ms > 3000)) process.exitCode = 1
}
