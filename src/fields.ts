// Spatial field utilities shared by the renderer, comparison view and report.
// Numerical fields come from the engine (engine.ts). Everything here either
// derives comparisons from them or prepares display-only geometry.
import { cellSize, fieldShape, type Fields } from './engine'
import { banks, type Venue } from './venue'

export const cellArea = cellSize * cellSize
// Cells whose centre lies inside a seating bank or fixture.
export function solidCells(v: Venue) {
  const { cols, rows } = fieldShape(v.w, v.h),
    mask = new Uint8Array(cols * rows)
  for (const b of [...v.objects, ...banks(v)])
    for (let j = 0; j < rows; j++) {
      const y = (j + 0.5) * cellSize
      if (y < b.y || y > b.y + b.h) continue
      for (let i = 0; i < cols; i++) {
        const x = (i + 0.5) * cellSize
        if (x >= b.x && x <= b.x + b.w) mask[j * cols + i] = 1
      }
    }
  return mask
}
// Seats are occupied floor: people wait there, so seating banks are measured
// space, not obstacles, in the comparison. Only fixtures count as solid.
export function fixtureCells(v: Venue) {
  const { cols, rows } = fieldShape(v.w, v.h),
    mask = new Uint8Array(cols * rows)
  for (const b of v.objects)
    for (let j = 0; j < rows; j++) {
      const y = (j + 0.5) * cellSize
      if (y < b.y || y > b.y + b.h) continue
      for (let i = 0; i < cols; i++) {
        const x = (i + 0.5) * cellSize
        if (x >= b.x && x <= b.x + b.w) mask[j * cols + i] = 1
      }
    }
  return mask
}
export type Difference = {
  cols: number
  rows: number
  // proposed − original, person-seconds per m² at or above the threshold
  delta: Float32Array
  before: Float32Array
  after: Float32Array
  // 1 where the cell is a fixture or seating in exactly one layout
  changed: Uint8Array
  scale: number
  reduced: number
  increased: number
  total: { before: number; after: number }
}
// Cell-by-cell comparison on the shared 0.5 m grid anchored at the top-left
// wall corner. Both layouts keep the same footprint, so cells align exactly.
export function difference(a: Fields, b: Fields, va: Venue, vb: Venue, measure: 'exposure' | 'occupancy' = 'exposure'): Difference {
  if (a.cols !== b.cols || a.rows !== b.rows) throw Error('Layouts with different footprints cannot be compared cell by cell.')
  const n = a.cols * a.rows,
    delta = new Float32Array(n),
    before = new Float32Array(n),
    after = new Float32Array(n),
    changed = new Uint8Array(n)
  const sa = solidCells(va),
    sb = solidCells(vb)
  let reduced = 0,
    increased = 0,
    tb = 0,
    ta = 0
  const abs: number[] = []
  for (let i = 0; i < n; i++) {
    before[i] = a[measure][i] / cellArea
    after[i] = b[measure][i] / cellArea
    delta[i] = after[i] - before[i]
    changed[i] = sa[i] !== sb[i] ? 1 : 0
    tb += a[measure][i]
    ta += b[measure][i]
    if (delta[i] < 0) reduced -= delta[i] * cellArea
    else increased += delta[i] * cellArea
    if (delta[i]) abs.push(Math.abs(delta[i]))
  }
  abs.sort((x, y) => x - y)
  const p95 = abs.length ? abs[Math.min(abs.length - 1, Math.floor(abs.length * 0.95))] : 1
  return { cols: a.cols, rows: a.rows, delta, before, after, changed, scale: niceCeil(Math.max(1, p95)), reduced, increased, total: { before: tb, after: ta } }
}
export function niceCeil(x: number) {
  const p = 10 ** Math.floor(Math.log10(x)),
    m = x / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p
}
// Sum of a field over a square region centred on (x, y), in raw units.
export function region(f: Float32Array, cols: number, rows: number, x: number, y: number, half = 1) {
  let sum = 0
  for (let j = Math.max(0, Math.floor((y - half) / cellSize)); j < Math.min(rows, Math.ceil((y + half) / cellSize)); j++)
    for (let i = Math.max(0, Math.floor((x - half) / cellSize)); i < Math.min(cols, Math.ceil((x + half) / cellSize)); i++)
      sum += f[j * cols + i]
  return sum
}

// Marching squares on a scalar grid with cell size `step` metres. Returns
// line segments [x1, y1, x2, y2] in metres for the iso-level. Saddle cells
// are resolved with the cell-centre average. Allocation-free inner loop: it
// runs every displayed frame for four levels.
export function contours(grid: Float32Array, cols: number, rows: number, step: number, level: number, out: number[] = []) {
  out.length = 0
  for (let j = 0; j < rows - 1; j++) {
    const r0 = j * cols,
      r1 = r0 + cols,
      y = (j + 0.5) * step
    for (let i = 0; i < cols - 1; i++) {
      const a = grid[r0 + i],
        b = grid[r0 + i + 1],
        c = grid[r1 + i + 1],
        d = grid[r1 + i]
      const code = (a >= level ? 8 : 0) | (b >= level ? 4 : 0) | (c >= level ? 2 : 0) | (d >= level ? 1 : 0)
      if (code === 0 || code === 15) continue
      const x = (i + 0.5) * step
      const tx = x + (a === b ? 0.5 : (level - a) / (b - a)) * step,
        ry = y + (b === c ? 0.5 : (level - b) / (c - b)) * step,
        bx = x + (d === c ? 0.5 : (level - d) / (c - d)) * step,
        ly = y + (a === d ? 0.5 : (level - a) / (d - a)) * step,
        rx = x + step,
        by = y + step
      switch (code) {
        case 1:
        case 14:
          out.push(x, ly, bx, by)
          break
        case 2:
        case 13:
          out.push(bx, by, rx, ry)
          break
        case 3:
        case 12:
          out.push(x, ly, rx, ry)
          break
        case 4:
        case 11:
          out.push(tx, y, rx, ry)
          break
        case 6:
        case 9:
          out.push(tx, y, bx, by)
          break
        case 7:
        case 8:
          out.push(x, ly, tx, y)
          break
        default: {
          const centre = (a + b + c + d) / 4 >= level
          if ((code === 5) === centre) out.push(x, ly, tx, y, bx, by, rx, ry)
          else out.push(x, ly, bx, by, tx, y, rx, ry)
        }
      }
    }
  }
  return out
}

// Display density estimate on a 0.25 m grid: a truncated Gaussian (σ ≈ 0.53 m)
// per person, normalised so the surface integrates to people per m². Display
// only: the engine's numerical density counts neighbours within 0.8 m.
export const displayStep = 0.25
const kernel: number[] = []
for (let y = -5; y <= 5; y++)
  for (let x = -5; x <= 5; x++)
    if (x * x + y * y <= 25) kernel.push(x, y, Math.exp(-(x * x + y * y) / 9) / (((Math.PI * 9) / 16) * (1 - Math.exp(-25 / 9))))
export function splat(points: Float32Array, cols: number, rows: number, out: Float32Array) {
  out.fill(0)
  for (let i = 0; i < points.length; i += 5)
    if (points[i] >= 0) {
      const u = Math.floor(points[i] / displayStep),
        z = Math.floor(points[i + 1] / displayStep)
      for (let k = 0; k < kernel.length; k += 3) {
        const x = u + kernel[k],
          y = z + kernel[k + 1]
        if (x >= 0 && x < cols && y >= 0 && y < rows) out[y * cols + x] += kernel[k + 2]
      }
    }
  return out
}
