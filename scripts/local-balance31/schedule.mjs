import assert from 'node:assert/strict';
import { anchors, clubs, digest, read } from './design.mjs';

export const profiles = { possession: anchors.possession, direct: anchors.direct };
const table = [56,88].flatMap(p => [51,76].map(l => {
  const tag = 'p' + p + 'l' + l;
  profiles[tag] = { pressing:p, defensiveLine:l };
  return tag;
}));
const ids = clubs.map(t => t.id).sort((a,b) => digest(a).localeCompare(digest(b)));
const rivals = new Map(ids.map(id => [id, []]));
const rotation = [...ids];
for (let round = 0; round < 3; round++) {
  for (let i=0; i<8; i++) {
    const a=rotation[i], b=rotation[15-i];
    rivals.get(a).push(b);
    rivals.get(b).push(a);
  }
  rotation.splice(1,0,rotation.pop());
}
export const references = read('references.json').rows;
export function plan(candidate=false) {
  const rows = references.map(r => ({key:'r-'+r.id,kind:'replay',version:'base',home:r.home,away:r.away,hp:'real',ap:'real',seed:r.seed,group:r.group,original:r.id}));
  for (const focus of ids) for (const rival of rivals.get(focus)) for (const homeFocus of [true,false]) {
    const home=homeFocus?focus:rival, away=homeFocus?rival:focus;
    const seed=digest(['pressure-v1',focus,rival].join('/')).slice(0,24);
    for (const style of ['possession','direct']) {
      const block=[focus,rival,homeFocus?'H':'A',style].join('_');
      for (const cell of table) for (const version of candidate?['base','candidate']:['base']) {
        rows.push({key:[version,block,cell].join('-'),kind:'press',version,block,cell,focus,style,homeFocus,home,away,
          hp:homeFocus?cell:style,ap:homeFocus?style:cell,seed});
      }
    }
  }
  assert.equal(rows.length,96+768*(candidate?2:1));
  assert.equal(new Set(rows.map(r=>r.key)).size,rows.length);
  return rows;
}
