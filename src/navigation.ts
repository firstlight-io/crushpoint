import { banks, contains, doorPoint, type Venue, type Door } from './venue'
export const cell = 0.25
export class Navigation {
  solids: import('./venue').Box[]
  cols: number
  rows: number
  free: Uint8Array
  fields: { distance: Float32Array; next: Int32Array; door: Door }[]
  constructor(public v: Venue) {
    this.solids = [...v.objects, ...banks(v)]
    this.cols = Math.ceil(v.w / cell)
    this.rows = Math.ceil(v.h / cell)
    this.free = new Uint8Array(this.rows * this.cols)
    for (let i = 0; i < this.free.length; i++) {
      const x = this.x(i),
        y = this.y(i)
      if (
        x >= 0.22 &&
        y >= 0.22 &&
        x <= v.w - 0.22 &&
        y <= v.h - 0.22 &&
        !this.solids.some((b) => contains(b, x, y, 0.32))
      )
        this.free[i] = 1
    }
    this.fields = v.doors.map((d) => this.dijkstra(d))
  }
  x(i: number) {
    return ((i % this.cols) + 0.5) * cell
  }
  y(i: number) {
    return (Math.floor(i / this.cols) + 0.5) * cell
  }
  index(x: number, y: number) {
    const c = Math.floor(x / cell) + Math.floor(y / cell) * this.cols
    if (this.free[c]) return c
    let best = -1,
      d = Infinity
    for (let j = -2; j <= 2; j++)
      for (let k = -2; k <= 2; k++) {
        const i = c + j * this.cols + k
        if (this.free[i]) {
          const r = (this.x(i) - x) ** 2 + (this.y(i) - y) ** 2
          if (r < d) {
            d = r
            best = i
          }
        }
      }
    return best
  }
  // Multi-source, eight-connected distance in metres. Diagonals cannot cut a solid corner.
  dijkstra(door: Door) {
    const size = this.free.length,
      distance = new Float32Array(size).fill(Infinity),
      next = new Int32Array(size).fill(-1)
    const heap: number[] = [],
      costs: number[] = []
    function push(id: number, cost: number) {
      let i = heap.length
      while (i > 0) {
        const p = (i - 1) >> 1
        if (costs[p] <= cost) break
        heap[i] = heap[p]
        costs[i] = costs[p]
        i = p
      }
      heap[i] = id
      costs[i] = cost
    }
    const p = doorPoint(this.v, door),
      flat = 'NS'.includes(door.side)
    for (let i = 0; i < size; i++)
      if (this.free[i]) {
        const dx = Math.abs(this.x(i) - p.x),
          dy = Math.abs(this.y(i) - p.y)
        if ((flat ? dy : dx) < 0.48 && (flat ? dx : dy) <= door.width / 2 - 0.22) {
          distance[i] = flat ? dy : dx
          next[i] = i
          push(i, distance[i])
        }
      }
    while (heap.length) {
      const u = heap[0],
        du = costs[0],
        last = heap.pop()!,
        val = costs.pop()!
      if (heap.length) {
        let i = 0
        while (2 * i + 1 < heap.length) {
          let k = 2 * i + 1
          if (k + 1 < heap.length && costs[k + 1] < costs[k]) k++
          if (costs[k] >= val) break
          heap[i] = heap[k]
          costs[i] = costs[k]
          i = k
        }
        heap[i] = last
        costs[i] = val
      }
      if (du > distance[u]) continue
      for (let y = -1; y <= 1; y++)
        for (let x = -1; x <= 1; x++) {
          const a = u + x + y * this.cols
          if (!this.free[a] || (x && y && (!this.free[u + x] || !this.free[u + y * this.cols]))) continue
          const d = du + (x && y ? Math.SQRT2 : 1) * cell
          if (d + 1e-5 < distance[a]) {
            distance[a] = d
            next[a] = u
            push(a, distance[a])
          }
        }
    }
    return { door, distance, next }
  }
}
