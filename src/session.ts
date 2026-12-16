import { Engine, hz, replay } from './engine'
import { Monitor, SensorBus, sensorLayout, type Action, type Alert, type Readings } from './monitor'
import { limit, type Command, type Scenario } from './venue'

export type MonitorMode = 'ask' | 'auto' | 'off'
export type Dispatch = { key: string; label: string; due: number; done: boolean; command: Command }
export type MonitorState = {
  mode: MonitorMode
  readings: Readings
  alerts: Alert[]
  dispatches: Dispatch[]
  marks: { tick: number; kind: 'alert' | 'action' | 'clear'; label: string }[]
}
export const actionKey = (a: Action) => ('door' in a.command ? 'door-' + a.command.door : 'bias')

// Only the live engine receives responses. Advancing to each sample and
// dispatch boundary makes playback speed and frame drops immaterial.
export class LiveSession {
  readonly live: Engine
  readonly control: Engine
  readonly state: MonitorState
  private allOpen?: Engine
  private handled = new Set<string>()
  private bus: SensorBus
  private monitor: Monitor

  constructor(scenario: Scenario, mode: MonitorMode = 'ask') {
    this.live = new Engine(scenario)
    this.control = new Engine(scenario)
    const layout = sensorLayout(scenario.venue)
    this.bus = new SensorBus(layout, scenario.venue, scenario.seed)
    this.monitor = new Monitor(layout, scenario.venue)
    const readings = this.bus.sample(this.live.snapshot())!
    this.state = { mode, readings, alerts: this.monitor.update(readings), dispatches: [], marks: [] }
  }

  judge(cmd: Command) {
    this.live.apply(cmd)
    this.control.apply(cmd)
    if ('bias' in cmd) this.allOpen?.apply(cmd)
    // An explicit override supersedes an outstanding dispatch for that exit.
    this.state.dispatches = this.state.dispatches.filter((d) => ('door' in cmd ? d.key !== 'door-' + cmd.door : d.key !== 'bias'))
  }

  // Preserve the original all-open comparison when monitoring is off.
  // Reconstruct it only on demand, without disturbing the matched control.
  get comparison() {
    if (this.state.mode !== 'off') return this.control
    return (this.allOpen ??= replay(
      new Engine(this.live.scenario),
      this.live.events.filter((e) => 'bias' in e),
      this.live.tick,
    ))
  }

  setMode(mode: MonitorMode) {
    if (mode !== 'off') this.allOpen = undefined
    this.state.mode = mode
    if (mode === 'auto') this.respond()
  }

  approve(id: string, since: number, key: string) {
    if (this.state.mode === 'off' || !this.live.left || this.live.tick >= limit) return
    const alert = this.state.alerts.find((a) => a.id === id && a.since === since)
    const action = alert?.actions.find((a) => actionKey(a) === key)
    if (!action || this.state.dispatches.some((d) => d.key === key)) return
    const due = this.live.tick / hz + (action.kind === 'steward' ? action.delay : 0)
    this.state.dispatches.push({ key, label: action.label, due, done: false, command: action.command })
    this.state.marks.push({ tick: this.live.tick, kind: 'action', label: action.label })
    this.deliver()
  }

  private respond() {
    for (const a of this.state.alerts) {
      const incident = a.id + '@' + a.since
      if (this.handled.has(incident)) continue
      this.handled.add(incident)
      for (const action of a.actions) this.approve(a.id, a.since, actionKey(action))
    }
  }

  private deliver() {
    for (const d of this.state.dispatches) {
      if (d.done || Math.round(d.due * hz) > this.live.tick) continue
      this.live.apply(d.command)
      d.done = true
      if ('door' in d.command)
        this.state.marks.push({ tick: this.live.tick, kind: 'action', label: 'Steward arrived at D' + (d.command.door + 1) })
    }
  }

  advance(steps: number) {
    const end = Math.min(limit, this.live.tick + steps)
    while (this.live.tick < end) {
      const now = this.live.tick
      let next = Math.min(end, now + hz - (now % hz))
      for (const d of this.state.dispatches) if (!d.done) next = Math.min(next, Math.round(d.due * hz))
      this.live.step(next - now)
      this.control.step(next - now)
      this.allOpen?.step(next - now)
      this.deliver()
      if (next % hz && this.live.left) continue
      if (next % hz) {
        if (this.state.mode !== 'off') {
          for (const a of this.state.alerts) this.state.marks.push({ tick: next, kind: 'clear', label: a.title })
        }
        this.state.alerts = []
        continue
      }
      const r = this.bus.sample(this.live.snapshot())
      if (!r) continue
      const previous = this.state.alerts
      const alerts = this.live.left ? this.monitor.update(r) : []
      this.state.readings = r
      this.state.alerts = alerts
      if (this.state.mode === 'off') continue
      for (const a of alerts) if (!previous.some((p) => p.id === a.id)) this.state.marks.push({ tick: next, kind: 'alert', label: a.title })
      for (const a of previous) if (!alerts.some((p) => p.id === a.id)) this.state.marks.push({ tick: next, kind: 'clear', label: a.title })
      if (this.state.mode === 'auto') this.respond()
    }
  }
}
