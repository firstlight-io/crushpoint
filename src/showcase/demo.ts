import { hz } from '../engine'
import type { LiveSession } from '../session'
import type { SimEvent } from '../venue'

export const scenes = { ready: 0, doors: 10, alert: 18 } as const

export function launch(scene: string | null) {
  if (scene !== 'ready' && scene !== 'doors' && scene !== 'alert') return undefined
  const events: SimEvent[] = scene === 'alert' ? [{ tick: scenes.doors * hz, door: 1, closed: true }] : []
  return { tick: scenes[scene] * hz, events }
}

// Reconstruct sensor history and the paired control, including the judge's
// decision at 10 s. Engine-only replay would leave the monitor at time zero.
export function restore(session: LiveSession, events: SimEvent[], tick: number) {
  for (const { tick: at, ...command } of events) {
    if (at > tick) break
    session.advance(at - session.live.tick)
    session.judge(command)
  }
  session.advance(tick - session.live.tick)
}
