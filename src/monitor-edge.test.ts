import { expect, it } from 'vitest'
import { Monitor, SensorBus, sensorLayout } from './monitor'
import { woxsen, woxsenHall, base } from './venue'
import { Engine, hz } from './engine'

function readings() {
  const monitor = new Monitor(sensorLayout(woxsen), woxsen)
  let t = 0
  return (values: Record<string, number>, gap = 1) => {
    t += gap
    return monitor.update({ t, tick: t * hz, values })
  }
}

it('reports falling pressure and de-escalates without losing the incident', () => {
  const read = readings()
  for (let i = 0; i < 4; i++) read({ 'A-D1': 5.9 })
  const warning = read({ 'A-D1': 4.2 })[0]
  expect(warning.since).toBe(4)
  expect(warning.level).toBe('warning')
  expect(warning.evidence.join(' ')).not.toContain('LoS F')
})

it('keeps a partial recovery distinct from a continuing flow interruption', () => {
  const read = readings()
  read({ 'C-D1': 80, 'C-D2': 60 })
  for (let i = 0; i < 4; i++) read({ 'C-D1': 80 })
  const alert = read({ 'C-D1': 80, 'C-D2': 24 }).find((a) => a.id === 'blocked-D2')!
  expect(alert.evidence[0]).toContain('resumed')
  for (let i = 0; i < 6; i++) read({ 'C-D1': 6000 })
  for (let i = 0; i < 5; i++) read({})
  expect(read({}).some((a) => a.kind === 'blocked')).toBe(false)
})

it('does not re-raise an imbalance for a one-sample density fluctuation', () => {
  const read = readings()
  const flow = { 'C-D1': 90, 'C-D2': 30, 'A-D2': 0.9 }
  const initial = read(flow).find((a) => a.kind === 'imbalance')!
  read({ ...flow, 'A-D2': 1.1 })
  expect(read(flow).find((a) => a.kind === 'imbalance')?.since).toBe(initial.since)
})

it('limits the rolling rate to five seconds even with missed readings', () => {
  const bus = new SensorBus(sensorLayout(woxsen), woxsen, 42)
  const frame = new Engine(base()).snapshot()
  bus.sample(frame)
  frame.stats.tick = 6 * hz
  frame.stats.flow[0] = 20
  bus.sample(frame)
  frame.stats.tick += hz
  expect(bus.sample(frame)?.values['C-D1']).toBe(0)
})

it('fits shorter aisle sensors below the conference seating', () => {
  const sensors = sensorLayout(woxsenHall)
  expect(sensors.some((s) => s.kind === 'density' && s.door === undefined && s.box.h < 3)).toBe(true)
})
