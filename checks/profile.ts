import { Engine } from '../src/engine'
import { base, festival, woxsen, limit } from '../src/venue'
for (let k=0;k<3;k++) for (const v of [festival, woxsen]) {
  let t=performance.now(); const e = new Engine(base(v)); const init=performance.now()-t
  e.step(limit); const tot=performance.now()-t
  console.log(v.name, 'init', init.toFixed(0)+'ms', 'total', tot.toFixed(0)+'ms', 'end', e.end, 'T95', e.t95, 'exp', Math.round(e.exposure), 'left', e.left)
}
