import { describe, it, expect } from 'vitest'
import { blend, sameShell } from './render'
import { woxsen } from './venue'
import { applyChanges } from './optimizer'

describe('geometry transitions', () => {
  const moved = applyChanges(woxsen, [{ kind: 'move', target: 1, box: { x: 0.2, y: 0.6, w: 3.6, h: 1.2 }, label: 'FOH console' }])
  it('starts on the shown layout, ends exactly on the new one, and passes through the midpoint', () => {
    expect(sameShell(woxsen, moved)).toBe(true)
    expect(blend(woxsen, moved, 0).objects).toEqual(woxsen.objects)
    expect(blend(woxsen, moved, 1).objects).toEqual(moved.objects)
    const mid = blend(woxsen, moved, 0.5).objects[1]
    expect(mid.x).toBeCloseTo((woxsen.objects[1].x + 0.2) / 2, 6)
    expect(mid.y).toBeCloseTo((woxsen.objects[1].y + 0.6) / 2, 6)
    expect(blend(woxsen, moved, 0.5).n).toBe(woxsen.n)
  })
  it('only animates between arrangements of the same building', () => {
    expect(sameShell(woxsen, { ...woxsen, w: 30 })).toBe(false)
    expect(sameShell(woxsen, { ...woxsen, objects: woxsen.objects.slice(1) })).toBe(false)
  })
})
