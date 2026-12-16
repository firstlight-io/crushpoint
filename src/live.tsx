// Crushpoint Live: the operator's view of the safety monitor.
// View types mirror src/monitor.ts so the UI never reaches into engine state.
import { Radio, ShieldAlert, Megaphone, UserRound } from 'lucide-react'
import type { Metrics } from './engine'
import type { Action as ActionView, Alert as AlertView, Sensor } from './monitor'
import { actionKey, type Dispatch, type MonitorMode, type MonitorState } from './session'

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const rank = { critical: 0, warning: 1, info: 2 }
export const byUrgency = (a: AlertView, b: AlertView) =>
  rank[a.level] - rank[b.level] || Number(b.kind === 'blocked') - Number(a.kind === 'blocked') || a.since - b.since

export function AlertCard({
  alert,
  more,
  hide,
  dispatches,
  mode,
  onAct,
}: {
  alert: AlertView
  more: number
  hide: () => void
  dispatches: Dispatch[]
  mode: MonitorMode
  onAct: (a: ActionView) => void
}) {
  return (
    <section className={'alertCard ' + alert.level} aria-label="Live monitor alert">
      <p className="alertMeta">
        <ShieldAlert />
        <b>{alert.level === 'critical' ? 'Critical' : alert.level === 'warning' ? 'Warning' : 'Advice'}</b>
        <span className="mono">since {clock(alert.since)}</span>
        {more > 0 && <span className="muted">+{more}</span>}
        <button className="bare" onClick={hide} aria-label="Hide alert details">
          Hide
        </button>
      </p>
      <h2>{alert.title}</h2>
      <ul>
        {alert.evidence.slice(0, 3).map((e) => (
          <li key={e}>{e}</li>
        ))}
      </ul>
      <div className="alertActions">
        {alert.actions.map((a) => {
          const d = dispatches.find((x) => x.key === actionKey(a))
          const Icon = a.kind === 'steward' ? UserRound : Megaphone
          return d ? (
            <span key={a.label} className="dispatched mono">
              <Icon />
              {d.done
                ? a.kind === 'steward'
                  ? 'Steward cleared the exit'
                  : 'Announcement made'
                : `Steward on the way · arrives ${clock(d.due)}`}
            </span>
          ) : (
            <button key={a.label} className={a.kind === 'steward' ? 'primary' : ''} disabled={mode === 'off'} onClick={() => onAct(a)}>
              <Icon />
              {a.label}
            </button>
          )
        })}
      </div>
      {mode === 'auto' && <p className="muted small">Auto mode acts on every alert as it is raised.</p>}
    </section>
  )
}

export function MonitorBlock({
  sensors,
  state,
  selected,
  select,
  disabled,
  alerts,
  mode,
  setMode,
}: {
  sensors: Sensor[]
  state: MonitorState
  selected?: string
  select: (id: string) => void
  disabled: boolean
  alerts: AlertView[]
  mode: MonitorMode
  setMode: (m: MonitorMode) => void
}) {
  return (
    <section className="monitor" aria-label="Live monitor">
      <span className="srOnly" role="status">
        {alerts.map((a) => a.title).join('. ')}
      </span>
      <div className="row spread">
        <span className="row">
          <Radio className={mode === 'off' ? '' : 'live'} />
          Live monitor
        </span>
        <small className="mono">{mode === 'off' ? 'Off' : sensors.length + ' sensors'}</small>
      </div>
      <div className="segmented small" role="radiogroup" aria-label="Monitor mode">
        {(
          [
            ['ask', 'Ask first'],
            ['auto', 'Auto'],
            ['off', 'Off'],
          ] as const
        ).map(([m, name]) => (
          <button key={m} disabled={disabled} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>
            {name}
          </button>
        ))}
      </div>
      {mode !== 'off' &&
        (alerts.length ? (
          <ul className="alertList">
            {alerts.map((a) => (
              <li key={a.id} className={a.level}>
                <button className="bare" aria-pressed={selected === a.id} onClick={() => select(a.id)}>
                  <i />
                  {a.title}
                  <span className="mono muted">{clock(a.since)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">No active alerts</p>
        ))}
      {state.dispatches
        .filter((d) => !d.done)
        .map((d) => (
          <p className="small" key={d.key}>
            {d.label} · due {clock(d.due)}
          </p>
        ))}
      {mode !== 'off' && (
        <details className="sensorReadings">
          <summary>Sensor readings · {clock(state.readings.t)}</summary>
          {sensors.map((sensor) => (
            <div className="row spread" key={sensor.id}>
              <span>{sensor.label}</span>
              <span className="mono">
                {state.readings.values[sensor.id]?.toFixed(sensor.kind === 'counter' ? 0 : 1)} {sensor.kind === 'counter' ? '/min' : '/m²'}
              </span>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}

export function Effect({ live, control, off }: { live: Metrics; control: Metrics; off: boolean }) {
  const diff = (a: number | null, b: number | null, unit: string) => {
    if (a === null || b === null) return <span>—</span>
    const n = Math.round((a - b) * 10) / 10
    return (
      <b className={n < 0 ? 'good' : n > 0 ? 'worse' : ''}>
        {n > 0 ? '+' : ''}
        {n.toFixed(1)} {unit}
      </b>
    )
  }
  return (
    <section className="effect">
      <b>{off ? 'Live minus all open' : 'Live minus without monitor'}</b>
      <div>Exposure {diff(live.exposure, control.exposure, 'person-s')}</div>
      <div>95% out {diff(live.t95, control.t95, 's')}</div>
      <div>Last out {diff(live.end, control.end, 's')}</div>
      <small>
        {live.end === null || control.end === null
          ? 'Times appear when both runs reach each milestone.'
          : 'Negative values mean less exposure or time.'}
      </small>
    </section>
  )
}
