import { it, expect } from 'vitest'
import { base } from '../venue'
import { LiveSession } from '../session'
import { launch, restore } from './demo'

it('hands over the same D2 incident and counterfactual with the sensor history intact', () => {
  const run = new LiveSession(base())
  const { tick, events } = launch('alert')!
  restore(run, events, tick)
  expect(run.state.alerts.some((a) => a.id === 'blocked-D2')).toBe(true)
  expect(run.live.tick).toBe(360)
  expect(run.live.stateHash()).toEqual(run.control.stateHash())
  expect(run.live.events).toEqual(events)
  expect(launch('doors')?.events).toHaveLength(0)
  expect(launch('alert&door=5')).toBeUndefined()
  expect(launch(null)).toBeUndefined()
})
