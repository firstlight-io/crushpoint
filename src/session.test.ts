import { expect, it } from 'vitest'
import { Engine, hz, replay } from './engine'
import { actionKey, LiveSession, type MonitorMode } from './session'
import { base } from './venue'

function blocked(mode: MonitorMode) {
  const session = new LiveSession(base(), mode)
  session.advance(10 * hz)
  session.judge({ door: 1, closed: true })
  session.advance(8 * hz)
  return session
}

it('keeps judge events paired and applies an approved response at its exact tick, once', () => {
  const s = blocked('ask')
  const alert = s.state.alerts.find((a) => a.id === 'blocked-D2')!
  expect(alert.since).toBe(18)
  expect(s.live.stateHash()).toBe(s.control.stateHash())
  s.advance(7)
  for (const action of alert.actions) {
    const key = actionKey(action)
    s.approve(alert.id, alert.since - 1, key)
    expect(s.state.dispatches.find((d) => d.key === key)).toBeUndefined()
    s.approve(alert.id, alert.since, key)
    s.approve(alert.id, alert.since, key)
  }
  expect(s.live.metrics().bias).toBe(false)
  expect(s.control.metrics().bias).toBe(true)
  s.advance(15 * hz - 1)
  expect(s.live.metrics().closed[1]).toBe(true)
  s.advance(9)
  expect(s.live.metrics().closed[1]).toBe(false)
  expect(s.control.metrics().closed[1]).toBe(true)
  expect(s.live.events).toHaveLength(3)
  expect(s.live.events[2].tick).toBe(33 * hz + 7)
  expect(s.control.events).toHaveLength(1)
  expect(replay(new Engine(base()), s.live.events, s.live.tick).stateHash()).toBe(s.live.stateHash())
})

it('auto is independent of render cadence and off never dispatches', () => {
  const auto = blocked('auto')
  auto.advance(21 * hz)
  const fast = new LiveSession(base(), 'auto')
  for (let t = 0; t < 200; t += 10) fast.advance(10)
  fast.judge({ door: 1, closed: true })
  while (fast.live.tick < auto.live.tick) fast.advance(Math.min(7, auto.live.tick - fast.live.tick))
  expect(fast.live.stateHash()).toBe(auto.live.stateHash())
  expect(fast.live.metrics().closed[1]).toBe(false)
  const off = blocked('off')
  off.advance(21 * hz)
  expect(off.live.stateHash()).toBe(auto.control.stateHash())
  expect(off.state.dispatches).toHaveLength(0)
  expect(off.state.marks).toHaveLength(0)
  expect(off.comparison.metrics().closed[1]).toBe(false)
  off.judge({ bias: false })
  off.advance(5)
  expect(off.comparison.metrics().bias).toBe(false)
  expect(off.comparison.tick).toEqual(off.live.tick)
  off.setMode('ask')
  expect(off.comparison.stateHash()).toEqual(off.live.stateHash())
})

it('a new manual closure overrides a pending steward', () => {
  const s = blocked('ask')
  s.setMode('auto')
  expect(s.state.dispatches.some((d) => !d.done)).toBe(true)
  s.judge({ door: 1, closed: false })
  s.judge({ door: 1, closed: true })
  s.advance(17 * hz)
  expect(s.live.metrics().closed[1]).toBe(true)
  expect(s.control.metrics().closed[1]).toBe(true)
})

it('removes stale alerts when the live crowd leaves between sensor samples', () => {
  const s = blocked('auto')
  s.advance(130 * hz)
  expect(s.live.left).toBe(0)
  expect(s.state.alerts).toHaveLength(0)
  expect(s.live.metrics().exposure).toBeLessThan(s.control.metrics().exposure)
  expect(s.live.metrics().end!).toBeGreaterThan(s.control.metrics().end!)
}, 20000)
