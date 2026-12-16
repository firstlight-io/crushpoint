import { type Snapshot, type Checkpoint } from './engine'
import { type Trial, type Outcome, type Entry, key } from './analysis'
import { optimize, type Budget, type Mode, type Objective, type Study } from './optimizer'
import { limit, type Command, type SimEvent } from './venue'
import { actionKey, type MonitorMode, type MonitorState } from './session'
import type { Action, Alert } from './monitor'
export const spawn = () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
type Live = {
  monitor?: MonitorState
  frames: Snapshot[]
  events: SimEvent[]
  playing: boolean
  speed: number
  history: number[]
  error: string
  revision: number
  seeking?:number
  applying?:boolean
}
export class Player {
  private listeners = new Set<() => void>()
  private worker?: Worker
  private busy = false
  private request = 0
  private last = 0
  private debt = 0
  private pendingSeek?:number
  private commands=0
  state: Live = { frames: [], events: [], playing: false, speed: 3, history: [], error: '', revision: 0 }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  get = () => this.state
  update(p: Partial<Live>) {
    this.state = { ...this.state, ...p }
    this.listeners.forEach((f) => f())
  }
  open(trials: Trial[], tick = 0, play = false,tracks?:Checkpoint[][], monitor?: MonitorMode) {
    this.dispose()
    const w = (this.worker = spawn())
    this.busy = true
    this.debt = 0
    this.pendingSeek=undefined
    this.commands=0
    this.update({
      monitor: undefined,
      frames: [],
      history: [],
      playing: play,
      events: [],
      seeking:undefined,
      applying:false,
      error: '',
      revision: this.state.revision + 1,
    })
    w.onmessage = ({ data }) => {
      if (w !== this.worker) return
      if (data.error) {
        this.update({ error: data.error, playing: false, applying:false, seeking:undefined })
        return
      }
      if (!data.frames) return
      if (!['apply', 'mode', 'approve'].includes(data.ack)) {
        this.busy = false
        if(this.pendingSeek!==undefined){
          this.flushSeek()
          return
        }
      } else this.commands--
      const s = data.frames[0].stats,
        h = this.state.history
      const history = s.tick >= h.length * 10 ? [...h, s.current] : h
      this.update({
        frames: data.frames,
        monitor: data.monitor,
        applying:this.commands>0,
        seeking:undefined,
        events: data.events,
        history,
        playing: this.state.playing && s.tick < limit && data.frames.some((f: Snapshot) => f.stats.left > 0),
      })
    }
    w.onerror = () => {
      if (w === this.worker)
        this.update({ error: 'Simulation interrupted. Reset to try again.', playing: false })
    }
    w.postMessage({ type: 'start', trials, tick,tracks, monitor })
    this.last = performance.now()
    this.request = requestAnimationFrame(this.frame)
  }
  private frame = (now: number) => {
    const { playing, speed } = this.state
    if (playing) {
      this.debt = Math.min(10, this.debt + (Math.min(150, now - this.last) * speed) / 50)
      if (!this.busy && this.debt >= 1) {
        const steps = Math.floor(this.debt)
        this.busy = true
        this.debt -= steps
        this.worker?.postMessage({ type: 'advance', steps })
      }
    }
    this.last = now
    this.request = requestAnimationFrame(this.frame)
  }
  apply(cmd: Command, targets?: number[]) {
    this.commands++
    this.update({applying:true})
    this.worker?.postMessage({ type: 'apply', cmd, targets })
  }
  monitorMode(mode: MonitorMode) {
    this.commands++
    this.update({ applying: true })
    this.worker?.postMessage({ type: 'mode', mode })
  }
  approve(alert: Alert, action: Action) {
    this.commands++
    this.update({ applying: true })
    this.worker?.postMessage({ type: 'approve', id: alert.id, since: alert.since, key: actionKey(action) })
  }
  seek(tick:number){
    this.pendingSeek=tick
    this.debt=0
    this.update({playing:false,seeking:tick})
    if(!this.busy)this.flushSeek()
  }
  private flushSeek(){
    this.busy=true
    this.worker?.postMessage({type:'seek',tick:this.pendingSeek})
    this.pendingSeek=undefined
  }
  fingerprint(): Promise<{ tick: number; hash: string; events: SimEvent[] }> {
    const w = this.worker!
    return new Promise((resolve) => {
      const cb = (e: MessageEvent) => {
        if (e.data.hash) {
          w.removeEventListener('message', cb)
          if (this.worker === w) resolve(e.data)
        }
      }
      w.addEventListener('message', cb)
      w.postMessage({ type: 'hash' })
    })
  }
  dispose() {
    cancelAnimationFrame(this.request)
    this.worker?.terminate()
    this.worker = undefined
  }
}
export type { Entry } from './analysis'
const cache = new Map<string, Outcome>()
let cacheBytes = 0
const memory = (o: Outcome) =>
  (o.track ?? []).reduce(
    (sum, c) => sum + c.points.byteLength + c.rows.byteLength + c.routes.byteLength + (c.fields ? c.fields.exposure.byteLength * 3 : 0),
    o.fields.exposure.byteLength * 3 + o.peak.points.byteLength,
  )
function remember(id: string, value: Outcome) {
  const old = cache.get(id)
  if (old) {
    cacheBytes -= memory(old)
    cache.delete(id)
  }
  cache.set(id, value)
  cacheBytes += memory(value)
  while (cache.size > 400 || cacheBytes > 96 * 1024 * 1024) {
    const first = cache.keys().next().value!
    cacheBytes -= memory(cache.get(first)!)
    cache.delete(first)
  }
}
export const clearCache = () => {
  cache.clear()
  cacheBytes = 0
}
const cores = globalThis.navigator?.hardwareConcurrency ?? 4
// Measured on the demonstration laptop (i7-13620H): throughput saturates at
// about four busy workers. Eight lets each search generation run as a single
// wave, so no candidate waits alone at the end of a generation.
export const maxWorkers = Math.max(1, Math.min(8, cores - 2))
// Workers persist between batches of one study and terminate on cancel.
// An epoch counter discards any message from a cancelled study.
export class Pool {
  private idle: Worker[] = []
  private busy = new Set<Worker>()
  private epoch = 0
  private pending = new Set<() => void>()
  constructor(private limit = maxWorkers) {}
  cancel() {
    this.epoch++
    for (const w of [...this.idle, ...this.busy]) w.terminate()
    this.idle = []
    this.busy.clear()
    this.pending.forEach((f) => f())
    this.pending.clear()
  }
  get size() {
    return this.limit
  }
  get busyCount() {
    return this.busy.size
  }
  get generation() {
    return this.epoch
  }
  async run(entries: Entry[], update: () => void, fresh = false, keep = true) {
    const epoch = this.epoch,
      queue = [...entries]
    const lane = async () => {
      let w = this.idle.pop() ?? spawn()
      this.busy.add(w)
      try {
        while (queue.length && this.epoch === epoch) {
          const entry = queue.shift()!,
            id = key(entry.trial) + (entry.bound ? ':' + JSON.stringify(entry.bound) : ''),
            old = cache.get(id) ?? (entry.bound ? cache.get(key(entry.trial)) : undefined)
          if (old && !fresh && (!keep || old.track)) {
            entry.outcome = old
            entry.cached = true
            update()
            continue
          }
          const ok = await new Promise<boolean>((resolve) => {
            const finish = (ok: boolean) => {
              this.pending.delete(stop)
              resolve(ok)
            }
            const stop = () => finish(false)
            this.pending.add(stop)
            const fail = (err: string) => {
              if (epoch === this.epoch) {
                entry.error = err
                update()
              }
              finish(false)
            }
            w.onerror = () => fail('Worker interrupted')
            w.onmessage = ({ data }) => {
              if (this.epoch !== epoch) return
              if (data.error) {
                fail(data.error)
                return
              }
              if (data.progress) {
                entry.progress = data.progress
                update()
                return
              }
              if (old && old.track && keep) entry.match = old.hash === data.outcome.hash
              else if (old && fresh) entry.match = old.hash === data.outcome.hash
              entry.outcome = data.outcome
              entry.progress = undefined
              if (entry.match !== false) remember(id, data.outcome)
              update()
              finish(true)
            }
            w.postMessage({ type: 'test', trial: entry.trial, keep, bound: entry.bound })
          })
          if (!ok && this.epoch === epoch) {
            // A worker that reported an error may hold a broken state. Replace it.
            w.terminate()
            this.busy.delete(w)
            w = spawn()
            this.busy.add(w)
          }
        }
      } finally {
        this.busy.delete(w)
        if (this.epoch === epoch) this.idle.push(w)
        else w.terminate()
      }
    }
    await Promise.all(Array.from({ length: Math.min(queue.length, this.limit) }, lane))
    return epoch === this.epoch
  }
}
// Progress messages arrive dozens of times a second during a search. The
// interface is updated at most every 120 ms; phase changes and completion are
// always delivered immediately, so no state is skipped, only coalesced.
export function study(
  pool: Pool,
  trial: Trial,
  mode: Mode,
  objective: Objective,
  notify: (s: Study) => void,
  fresh = false,
  budget?: Budget,
) {
  let latest: Study | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    last = 0,
    phase = ''
  // Updates from a cancelled study are dropped, including any already queued.
  const epoch = pool.generation
  const flush = () => {
    timer = undefined
    last = performance.now()
    if (latest && pool.generation === epoch) notify({ ...latest, candidates: [...latest.candidates], counts: { ...latest.counts }, history: [...latest.history] })
  }
  const schedule = (urgent = false) => {
    if (urgent) {
      if (timer) clearTimeout(timer)
      flush()
    } else if (!timer) timer = setTimeout(flush, Math.max(0, 120 - (performance.now() - last)))
  }
  const evaluate = (entries: Entry[], opts: { track: boolean }) => pool.run(entries, () => schedule(), fresh, opts.track)
  return optimize(
    trial,
    mode,
    objective,
    evaluate,
    (s) => {
      if (pool.generation !== epoch) return
      latest = s
      const changed = s.phase !== phase || s.done
      phase = s.phase
      schedule(changed)
    },
    budget,
  )
}
// Recompute an exploratory candidate with replay checkpoints for comparison.
export async function withTrack(pool: Pool, entry: Entry) {
  if (entry.outcome?.track) return entry
  const copy: Entry = { trial: entry.trial }
  const ok = await pool.run([copy], () => {}, false, true)
  return ok && copy.outcome ? { ...entry, outcome: copy.outcome } : undefined
}
