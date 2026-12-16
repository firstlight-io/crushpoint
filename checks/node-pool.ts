// A worker_threads pool with the same contract as the browser Pool.run.
import { Worker } from 'node:worker_threads'
import { availableParallelism } from 'node:os'
import { key, type Entry, type Outcome } from '../src/analysis'
export class NodePool {
  private workers: Worker[] = []
  private cache = new Map<string, Outcome>()
  evaluations = 0
  // Simulated work in units of a full 180 s run.
  work = 0
  cpuMs = 0
  constructor(size = Math.max(1, Math.min(14, availableParallelism() - 2))) {
    for (let i = 0; i < size; i++)
      this.workers.push(
        new Worker(
          `import('tsx/esm/api').then(({ register }) => { register(); return import(${JSON.stringify(new URL('./eval-worker.ts', import.meta.url).href)}) })`,
          { eval: true },
        ),
      )
  }
  async run(entries: Entry[]) {
    const queue = [...entries]
    await Promise.all(
      this.workers.map(async (w) => {
        while (queue.length) {
          const e = queue.shift()!,
            id = key(e.trial) + (e.bound ? ':' + JSON.stringify(e.bound) : '')
          const hit = this.cache.get(id) ?? (e.bound ? this.cache.get(key(e.trial)) : undefined)
          if (hit) {
            e.outcome = hit
            e.cached = true
            continue
          }
          const t = performance.now()
          const data = await new Promise<{ outcome?: Outcome; error?: string }>((resolve) => {
            w.once('message', resolve)
            w.postMessage({ id: 0, trial: e.trial, bound: e.bound })
          })
          this.cpuMs += performance.now() - t
          this.evaluations++
          this.work += data.outcome ? data.outcome.stats.tick / 3600 : 0
          if (data.error) e.error = data.error
          else {
            e.outcome = data.outcome
            this.cache.set(id, data.outcome!)
          }
        }
      }),
    )
    return true
  }
  close() {
    return Promise.all(this.workers.map((w) => w.terminate()))
  }
}
