// Frozen copy of the Crushpoint v1 layout search (cp-1.0.0), kept only so the
// benchmark can compare the upgraded optimizer with the original method on the
// same engine. Do not import this from application code.
import { hash, invalid, pitch, type Venue } from '../../src/venue'
import type { Snapshot } from '../../src/engine'
import { qualifies, type Trial, type Outcome } from '../../src/analysis'
export type Mode = 'Temporary fixtures' | 'Seating & fixtures' | 'Structural changes'
export const modes: Mode[] = ['Temporary fixtures', 'Seating & fixtures', 'Structural changes']
export type Entry = { trial: Trial; outcome?: Outcome }
export function candidates(original: Trial, mode: Mode, frame?: Snapshot) {
  const v = original.scenario.venue,
    result: Trial[] = []
  const layouts = new Set([hash(v)])
  function add(name: string, edit: string | string[], modify: (p: Venue) => void) {
    const p = structuredClone(v)
    modify(p)
    const id = hash(p)
    if (invalid(p) || layouts.has(id)) return
    layouts.add(id)
    result.push({ ...original, name, scenario: { ...original.scenario, venue: p }, edits: Array.isArray(edit) ? edit : [edit] })
  }
  const pressure = (i: number) => {
    const b = v.objects[i],
      a = frame?.points
    let sum = 0
    if (a)
      for (let k = 0; k < a.length; k += 5)
        if (a[k] >= 0) sum += a[k + 4] / (1 + (a[k] - b.x - b.w / 2) ** 2 + (a[k + 1] - b.y - b.h / 2) ** 2)
    return sum
  }
  const pressures = v.objects.map((_,i)=>pressure(i))
  const ids = v.objects
    .map((_, i) => i)
    .filter((i) => v.objects[i].kind !== 'stage')
    .sort((a, b) => pressures[b] - pressures[a])
  const paired = new Set<number>()
  const numberOf=(id:number)=>v.objects.slice(0,id+1).filter(o=>o.kind===v.objects[id].kind).length
  for (const i of ids) {
    const b = v.objects[i],
      side = b.x + b.w / 2 < v.w / 2,
      edge = side ? 0.1 : v.w - 0.1 - Math.min(b.h, b.w)
    const label = (b.kind === 'desk' ? 'Desk ' : 'Barrier ') + numberOf(i)
    const edit = 'o' + i
    // Treat a mirrored registration desk or barrier pair as one movable assembly.
    // Keep both object IDs so later combinations cannot move either member twice.
    const opposite = ids.find(j=>{
      const c=v.objects[j]
      return i!==j && !paired.has(j) && c.kind===b.kind && c.w===b.w && c.h===b.h &&
        Math.abs(c.y-b.y)<.05 && Math.abs(c.x+b.x+b.w-v.w)<.05
    })
    if(opposite!==undefined&&!paired.has(i)){
      paired.add(i);paired.add(opposite)
      const left=side?i:opposite, right=side?opposite:i
      add((b.kind==='desk'?'Desks':'Barriers')+' '+numberOf(Math.min(i,opposite))+' & '+numberOf(Math.max(i,opposite))+' at rear',[edit,'o'+opposite],p=>{
        p.objects[left].x=1
        p.objects[right].x=p.w-1-b.w
        p.objects[left].y=p.objects[right].y=p.h-b.h-.45
      })
    }
    add(label + ' by stage', edit, (p) =>
      Object.assign(p.objects[i], { x: edge, y: 0.6, w: Math.min(b.w, b.h), h: Math.max(b.w, b.h) }),
    )
    add(label + ' at rear', edit, (p) =>
      Object.assign(p.objects[i], { x: side ? 1 : p.w - 1 - b.w, y: p.h - b.h - 0.45 }),
    )
    add(label + ' inward', edit, (p) =>
      Object.assign(p.objects[i], {
        x: (p.w - b.w) * 0.5 + (side ? -1 : 1) * (0.5 + b.w * 0.5),
        y: p.h - b.h - 2,
      }),
    )
    add(label + ' outward', edit, (p) =>
      Object.assign(p.objects[i], { x: side ? 1 : p.w - b.w - 1, y: b.y + 1.1 }),
    )
    add(label + ' rotated', edit, (p) =>
      Object.assign(p.objects[i], { x: b.x + (b.w - b.h) / 2, y: p.h - b.w - 0.5, w: b.h, h: b.w }),
    )
  }
  if (mode !== modes[0] && v.seats.banks) {
    // Repartition the same seats across more or fewer aisles, keeping row count fixed.
    const across = v.seats.banks * v.seats.cols, clear = v.w - across * pitch
    for (let count = 2; count <= 6; count++) {
      if (across % count || count === v.seats.banks) continue
      // Interior aisles collect rows from both sides. Compare distributing the
      // clear width evenly, favoring the interior, and favoring the perimeter.
      const uniform=clear/(count+1)
      const interior=(clear-2*Math.max(1,uniform/2))/(count-1)
      for(const width of [interior,uniform,uniform*.9]){
        const gap=Math.floor((width+1e-8)*20)/20
        add(count+' banks, '+gap+' m aisles','s',p=>Object.assign(p.seats,{banks:count,cols:across/count,gap}))
      }
    }
    for (const gap of [1.4, 1.8, 2.1, 2.8, 3.1, 3.5]) add(gap + ' m aisles', 's', (p) => (p.seats.gap = gap))
    for (const y of [-0.6, 0.4]) add(y < 0 ? 'Seats forward' : 'Seats back', 's', (p) => (p.seats.y += y))
  }
  if (mode === modes[2]) {
    v.doors.forEach((_, i) => add('Widen D' + (i + 1) + ' by 1 m', 'd' + i, (p) => (p.doors[i].width += 1)))
    for (const side of ['W', 'E', 'S', 'N'] as const)
      add('New opening · ' + side, 'new', (p) =>
        p.doors.push({ side, at: ('WE'.includes(side) ? v.h : v.w) * 0.35, width: 1.8 }),
      )
  }
  // Interleave families so a dense venue cannot exhaust the budget with one type of change.
  const seen = new Map<string, number>()
  return result
    .map((t) => {
      const id = t.edits.join(','),
        order = seen.get(id) ?? 0
      seen.set(id, order + 1)
      return { t, order }
    })
    .sort((a, b) => a.order - b.order)
    .slice(0, 12)
    .map((x) => x.t)
}
export function combine(singles: Trial[]) {
  const result: Trial[] = []
  const seen = new Set(singles.map(t=>hash(t.scenario.venue)))
  for (const [i, a] of singles.entries())
    for (const b of singles.slice(i + 1)) {
      if (b.edits.some(k=>a.edits.includes(k))) continue
      const p = structuredClone(a.scenario.venue),
        q = b.scenario.venue
      for(const k of b.edits){
        const id=+k.slice(1)
        if (k === 's') p.seats = q.seats
        else if (k === 'new') p.doors.push(q.doors.at(-1)!)
        else if (k[0] === 'o') p.objects[id] = q.objects[id]
        else p.doors[id] = q.doors[id]
      }
      const fingerprint=hash(p)
      if (!invalid(p)&&!seen.has(fingerprint)){
        seen.add(fingerprint)
        result.push({
          ...a,
          name: a.name + ' + ' + b.name,
          edits: [...a.edits, ...b.edits],
          scenario: { ...a.scenario, venue: p },
        })
      }
      if (result.length === 6) return result
    }
  return result
}
// Preserve breadth when the four best individual scores all alter the same
// object. Prefer the highest-ranked representative of each compatible change.
export function parents(ranked:Entry[]){
 const selected:Entry[]=[]
 for (const e of ranked) {
  if(selected.every(other=>!other.trial.edits.some(id=>e.trial.edits.includes(id))))selected.push(e)
  if(selected.length===4)break
 }
 return [...selected,...ranked.filter(e=>!selected.includes(e))].slice(0,4)
}
export function shortlist(ranked:Entry[],ref:Outcome){
 const eligible=ranked.filter(e=>e.outcome&&qualifies(ref.stats,e.outcome.stats))
 if(eligible.length<2)return eligible
 // Seek independent evidence for the exposure leader and the quickest
 // remaining qualifying layout. Neither may bypass the three-seed criteria.
 const fast=eligible.slice(1).sort((a,b)=>a.outcome!.stats.end!-b.outcome!.stats.end!)[0]
 return [eligible[0],fast]
}
