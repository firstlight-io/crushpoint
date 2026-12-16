import { describe, it, expect, vi } from 'vitest'
import { Engine, replay, speedFactor } from './engine'
import { base, campus, festival, lecture, contains, banks, invalid, limit, hash } from './venue'
import { failures, qualifies, run, rank, key, type Trial } from './analysis'
import { Pool, Player, type Entry } from './runtime'
// The cp-1 search lives on as the benchmark baseline; its tests stay unchanged.
import { candidates, combine, modes, parents, shortlist } from '../checks/legacy/optimizer-v1'
const small = base({ ...lecture, n: 65 })
const t: Trial = {
  name: 'test',
  scenario: small,
  events: [
    { door: 0, closed: true, tick: 141 },
    { bias: false, tick: 300 },
    { door: 0, closed: false, tick: 671 },
  ],
  edits: [],
}
describe('fixed steps', () => {
  it('restores exact state before, at and after events even on a checkpoint boundary',()=>{
    const events=[
      {door:0,closed:true,tick:0},{door:1,closed:true,tick:100},
      {bias:false,tick:100},{door:0,closed:false,tick:187},{door:1,closed:false,tick:250},
    ]
    const a=run({...t,events}),e=new Engine(small)
    for(const tick of [187,403,100,99,101,0,2300,249,limit]){
      e.seek(a.track!,events,tick)
      const expected=replay(new Engine(small),events,tick)
      expect(e.stateHash()).toBe(expected.stateHash())
      expect(e.snapshot().points).toEqual(expected.snapshot().points)
      e.step(23);expected.step(23);expect(e.stateHash()).toBe(expected.stateHash())
    }
    expect(()=>e.seek(a.track!,events,-1)).toThrow()
  })
  it('replays the ordered event history, independent of frame boundaries', () => {
    const engine = new Engine(small)
    engine.step(141)
    engine.apply({ door: 0, closed: true })
    engine.step(159)
    engine.apply({ bias: false })
    engine.step(371)
    engine.apply({ door: 0, closed: false })
    engine.step(limit - 671)
    expect(engine.events).toEqual(t.events)
    expect(engine.stateHash()).toEqual(run(t).hash)
    expect(replay(new Engine(small), t.events, limit).stateHash()).toBe(engine.stateHash())
    expect(key(t)).not.toBe(key({ ...t, events: t.events.slice(1) }))
    expect(hash({ a: 1, b: 2 })).toBe(hash({ b: 2, a: 1 }))
  })
  it('stops with no reachable door and resumes on reopening', () => {
    const e = new Engine(small)
    e.step(82)
    for (const door of [0, 1]) e.apply({ door, closed: true })
    expect(e.trapped).toBe(e.left)
    const original = e.x.slice()
    e.step(130)
    expect(e.x).toEqual(original)
    e.apply({ door: 1, closed: false })
    expect(e.trapped).toBe(0)
    expect(e.dest.every((d, i) => e.x[i] < 0 || d === 1)).toBe(true)
    e.step(limit - 212)
    expect(e.left).toBe(0)
    expect(e.flow[1]).toBe(small.venue.n)
  })
  it('keeps individual attributes stable across edits, with distinct seeds', () => {
    const a = new Engine(small),
      b = new Engine({ ...small, venue: { ...small.venue, objects: [] } })
    expect(a.speed).toEqual(b.speed)
    expect(a.radius).toEqual(b.radius)
    expect(a.familiar).toEqual(b.familiar)
    expect(a.x).toEqual(b.x)
    expect(a.delay).not.toEqual(new Engine({ ...small, seed: 21 }).delay)
  })
  it('uses monotone speed response and a free speed limit', () => {
    expect(speedFactor(0)).toBe(1)
    for (let d = 1; d <= 8; d++) expect(speedFactor(d)).toBeLessThanOrEqual(speedFactor(d - 1))
  })
  it.each([campus, festival, lecture])(
    'checks every active body every tick in $name including row exits and corners',
    (v) => {
      const e = new Engine(base(v)),
        rowY = e.y.slice(),
        rows = banks(v)
      for (let i = 0; i < v.n; i++)
        for (let j = 0; j < i; j++)
          if (Math.hypot(e.x[i] - e.x[j], e.y[i] - e.y[j]) < e.radius[i] + e.radius[j])
            throw Error('Initial overlap')
      for (let k = 0; k < limit && e.left; k++) {
        if (k === 242) e.apply({ door: 0, closed: true })
        if (k === 1105) e.apply({ door: 0, closed: false })
        e.step(1)
        for (let i = 0; i < v.n; i++) {
          const x = e.x[i],
            y = e.y[i],
            r = e.radius[i]
          if (x < 0) continue
          if (!Number.isFinite(x + y) || x < r || y < r || x > v.w - r || y > v.h - r)
            throw Error('Wall crossing')
          if (e.rowEnd[i] && y !== rowY[i]) throw Error('Row crossing')
          if (!e.rowEnd[i] && rows.some((b) => contains(b, x, y, r))) throw Error('Seating shortcut')
          if (v.objects.some((b) => contains(b, x, y, r))) throw Error('Obstacle crossing')
        }
      }
      expect(e.left).toBe(0)
      expect(e.flow.reduce((a, b) => a + b, 0)).toBe(v.n)
    },
    30000,
  )
})
describe('feasibility and search', () => {
 it('reallocates only the available aisle space and keeps paired fixtures intact in both combination orders',()=>{
   const singles=candidates({...t,scenario:base(campus)},modes[1])
   const pair=singles.find(c=>c.edits.length===2)!
   const seats=singles.filter(c=>c.scenario.venue.seats.banks!==campus.seats.banks)
   expect(new Set(seats.map(c=>c.scenario.venue.seats.gap)).size).toBeGreaterThan(1)
   expect(pair.edits.slice().sort()).toEqual(['o1','o2'])
   const individual=singles.find(c=>c.edits.length===1&&c.edits[0]==='o1')!
   expect(combine([pair,individual])).toHaveLength(0)
   for(const [c] of [combine([seats[0],pair]),combine([pair,seats[0]])]){
     const v=c.scenario.venue
     expect(v.objects).toEqual(pair.scenario.venue.objects)
     expect(v.seats).toEqual(seats[0].scenario.venue.seats)
     expect(v.seats.banks*v.seats.rows*v.seats.cols).toBe(630)
     expect(v.doors).toEqual(campus.doors)
     expect(v.n).toBe(campus.n)
     expect(invalid(v)).toBe('')
   }
   const list=parents([...seats,pair,individual].map(trial=>({trial})))
   expect(list.map(x=>x.trial)).toContain(pair)
 })
 it('selects complementary finalists without letting a fast failure through',()=>{
    const ref=run(t)
    Object.assign(ref.stats,{t95:110,end:120,exposure:100,left:0})
    const rows=[ [40,109,135],[46,100,119],[50,99,110],[97,90,98] ].map(([exposure,t95,end])=>({trial:t,outcome:{...ref,stats:{...ref.stats,t95,end,exposure}}}))
    expect(shortlist(rows,ref)).toEqual([rows[0],rows[2]])
 })
  it('rejects malformed geometry and infeasible populations', () => {
    for (const patch of [
      { w: NaN },
      { n: 0 },
      { n: 600.1 },
      { n: 631 },
      { n: 2001 },
      { doors: [] },
      { doors: [campus.doors[0], campus.doors[0]] },
      { objects: [{ ...campus.objects[0], y: 6 }] },
    ]) {
      expect(() => new Engine(base({ ...campus, ...patch }))).toThrow()
    }
    expect(
      () =>
        new Engine(
          base({ ...festival, w: 8, h: 8, n: 700, objects: [], doors: [{ side: 'S', at: 4, width: 2 }] }),
        ),
    ).toThrow(/Insufficient/)
    expect(new Engine(base({ ...festival, n: 2000 })).left).toBe(2000)
  })
  it('rejects partial evacuation and excessive delay to 95 percent out', () => {
    const m = { ...new Engine(small).metrics(), left: 0, exposure: 100, t95: 100, end: 120 }
    expect(qualifies(m, { ...m, exposure: 90, t95: 105 })).toBe(true)
    for (const patch of [{ exposure: 91 }, { end: null }, { t95: 106 }, { left: 1 }])
      expect(qualifies(m, { ...m, exposure: 70, ...patch })).toBe(false)
    expect(qualifies({ ...m, left: 1, end: null }, m)).toBe(true)
    expect(qualifies({ ...m, exposure: 0 }, { ...m, exposure: 0 })).toBe(false)
    expect(rank({ ...m, left: 1 }, m)).toBeLessThan(0)
  })
  it('uses independent failures and preserves constraints including events and all objects', () => {
    const original = { ...t, scenario: base(campus) },
      singles = candidates(original, modes[0]),
      pairs = combine(singles)
    expect(singles.length).toBeGreaterThan(1)
    expect(pairs.length).toBeGreaterThan(0)
    for (const c of [...singles, ...pairs]) {
      const v = c.scenario.venue
      expect(invalid(v)).toBe('')
      expect(v.doors).toEqual(campus.doors)
      expect(v.n).toBe(campus.n)
      expect(v.seats).toEqual(campus.seats)
      expect(c.events).toEqual(t.events)
      expect(v.objects.map((b) => b.w * b.h)).toEqual(campus.objects.map((b) => b.w * b.h))
    }
    const tests = failures(base(campus), t.events, 141)
    expect(tests.length).toBe(4)
    for (const item of tests.slice(1)) expect(item.events.filter((e) => 'door' in e)).toHaveLength(1)
  })
})
it('ignores delayed results and callbacks from cancelled workers', async () => {
  const workers: Mock[] = []
  class Mock {
    onmessage?: (a: { data: unknown }) => void
    constructor() {
      workers.push(this)
    }
    terminate() {}
    postMessage() {}
  }
  vi.stubGlobal('Worker', Mock)
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', () => {})
  try {
    const pool = new Pool(),
      p = new Player(),
      update = vi.fn(),
      item: Entry = { trial: t }
    const done = pool.run([item], update)
    pool.cancel()
    workers[0].onmessage?.({ data: { outcome: { hash: 'stale' } } })
    expect(await done).toBe(false)
    expect(update).not.toHaveBeenCalled()
    expect(item.outcome).toBeUndefined()
    p.open([t])
    p.open([t])
    workers[1].onmessage?.({ data: { error: 'old run' } })
    expect(p.state.error).toBe('')
    workers[2].onmessage?.({ data: { error: 'new run' } })
    expect(p.state.error).toBe('new run')
    p.dispose()
  } finally {
    vi.unstubAllGlobals()
  }
})
