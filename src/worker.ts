import { Engine, replay, type Snapshot, type Checkpoint } from './engine'
import { run, type Bound, type Trial } from './analysis'
import { limit, type SimEvent, type Command } from './venue'
import { restore } from './showcase/demo'
import { LiveSession, type MonitorMode } from './session'
let session: LiveSession | undefined
let engines: Engine[] = [],
  logs: SimEvent[][] = [],
  tracks: Checkpoint[][] = [],
  cursor = 0
type Request =
  | { type: 'start'; trials: Trial[]; tick: number; tracks?: Checkpoint[][]; monitor?: MonitorMode }
  | { type: 'mode'; mode: MonitorMode }
  | { type: 'approve'; id: string; since: number; key: string }
  | { type: 'seek'; tick: number }
  | { type: 'advance'; steps: number }
  // targets: engine indexes to apply to. Omitted keeps the original rule:
  // the live engine, plus the counterfactual for main-entrance bias changes.
  | { type: 'apply'; cmd: Command; targets?: number[] }
  | { type: 'test'; trial: Trial; keep?: boolean; bound?: Bound }
  | { type: 'proof'; trial: Trial; tick: number }
  | { type: 'hash' }
function send(data: unknown, frames: Snapshot[] = []) {
  self.postMessage(data, {
    transfer: frames.flatMap((s) => [s.points.buffer, ...(s.exposure ? [s.exposure.buffer] : [])] as ArrayBuffer[]),
  })
}
self.onmessage = ({ data: m }: { data: Request }) => {
  try {
    if (m.type === 'test') {
      const outcome = run(m.trial, (s) => send({ progress: s }, [s]), m.keep !== false, m.bound)
      const buffers = new Set<ArrayBuffer>([
        outcome.peak.points.buffer as ArrayBuffer,
        ...[outcome.fields.exposure, outcome.fields.occupancy, outcome.fields.peak].map((a) => a.buffer as ArrayBuffer),
        ...(outcome.track ?? []).flatMap((c) =>
          [c.points, c.rows, c.routes, ...(c.fields ? [c.fields.exposure, c.fields.occupancy, c.fields.peak] : [])].map(
            (a) => a.buffer as ArrayBuffer,
          ),
        ),
      ])
      self.postMessage({ outcome }, { transfer: [...buffers] })
      return
    }
    if (m.type === 'proof') {
      send({ proof: replay(new Engine(m.trial.scenario), m.trial.events, m.tick).stateHash() })
      return
    }
    if (m.type === 'hash') {
      send({ hash: engines[0].stateHash(), tick: cursor, events: engines[0].events })
      return
    }
    if (m.type === 'start') {
      tracks = m.tracks ?? []
      logs = m.trials.map((t) => t.events)
      cursor = m.tick
      session = m.monitor ? new LiveSession(m.trials[0].scenario, m.monitor) : undefined
      if (session && m.tick) restore(session, logs[0], m.tick)
      engines = session ? [session.live, session.control] : m.trials.map((t) => replay(new Engine(t.scenario), t.events, m.tick))
    } else if (m.type === 'mode') {
      session?.setMode(m.mode)
    } else if (m.type === 'approve') {
      session?.approve(m.id, m.since, m.key)
    } else if (m.type === 'seek') {
      if (tracks.length !== engines.length || m.tick > limit) throw Error('Seeking is only available in a completed study.')
      engines.forEach((e, i) => e.seek(tracks[i], logs[i], m.tick))
      cursor = m.tick
    } else if (m.type === 'apply') {
      if (session) session.judge(m.cmd)
      else if (m.targets) for (const i of m.targets) engines[i]?.apply(m.cmd)
      else {
        engines[0].apply(m.cmd)
        if ('bias' in m.cmd && engines[1]) engines[1].apply(m.cmd)
      }
    } else {
      if (session) {
        session.advance(m.steps)
        cursor = session.live.tick
      } else {
        const end = Math.min(limit, cursor + m.steps)
        engines.forEach((e, i) => {
          for (const event of logs[i])
            if (event.tick > cursor && event.tick <= end) {
              e.step(event.tick - e.tick)
              e.apply(event)
            }
          e.step(end - e.tick)
        })
        cursor = end
      }
    }
    if (session) engines[1] = session.comparison
    const frames = engines.map((e) => e.snapshot(true))
    send({ frames, events: engines[0].events, monitor: session?.state, ack: m.type }, frames)
  } catch (e) {
    send({ error: (e as Error).message })
  }
}
