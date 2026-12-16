import { LiveSession } from '../session'
import { base } from '../venue'
import { hz } from '../engine'
import { launch, scenes } from './demo'

const run = new LiveSession(base())
const event = launch('alert')!.events[0]
const step = hz / 4
for (let tick = 0; tick <= hz * scenes.alert; tick += step) {
  if (tick) run.advance(step)
  if (tick === event.tick) run.judge({ door: 1, closed: true })
  if (tick < event.tick) continue
  const { points, stats } = run.live.snapshot()
  const { readings, alerts } = run.state
  self.postMessage(
    {
      points,
      inside: stats.left,
      rate: readings.values['C-D2'],
      rates: [
        readings.values['C-D1'] ?? 0,
        readings.values['C-D2'] ?? 0,
        readings.values['C-D3'] ?? 0,
        readings.values['C-D4'] ?? 0,
      ],
      alert: alerts.find((a) => a.id === 'blocked-D2')?.title,
    },
    { transfer: [points.buffer] },
  )
}
