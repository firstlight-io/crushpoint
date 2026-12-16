// Node worker for the optimizer benchmark: runs one trial without replay checkpoints.
import { parentPort } from 'node:worker_threads'
import { run, type Bound, type Trial } from '../src/analysis'
parentPort!.on('message', ({ id, trial, bound }: { id: number; trial: Trial; bound?: Bound }) => {
  try {
    const outcome = run(trial, undefined, false, bound)
    parentPort!.postMessage({ id, outcome })
  } catch (e) {
    parentPort!.postMessage({ id, error: (e as Error).message })
  }
})
