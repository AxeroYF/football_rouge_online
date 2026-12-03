import {CELLS, centerX, centerY, COLUMNS, ROWS} from './grid.js';
import area from '../tactics/weights/area-epv.json' with {type:'json'};

const clamp01 = n => Math.max(0, Math.min(1, n));
if (area.columns!==COLUMNS || area.rows!==ROWS || area.values.length!==CELLS || !(area.upper>area.lower&&area.lower>0) ||
    !area.values.every(x=>Number.isFinite(x)&&x>0&&x<=1)) throw new Error('V5 区域价值表损坏');
const baseThreat = Float32Array.from(area.values,v=>.025+.83*clamp01((v-area.lower)/(area.upper-area.lower)));

// Start with a spatial fit to pre-possession attacking EPV. Normalize it
// for utility scoring, then account for the defending line and the far post.
export function updateThreat(field, state, attackDirection) {
  for (let side = 0; side < 2; side++) {
    const direction = side === 0 ? attackDirection : -attackDirection;
    let keeperY = 34, deepest = 0;
    for (const p of state.players) {
      if (!p.active || p.side === side) continue;
      if (p.role === 'GK') keeperY = p.y;
      else deepest = Math.max(deepest, direction === 1 ? p.x : 105 - p.x);
    }
    const target = field.threat[side];
    for (let cell = 0; cell < CELLS; cell++) {
      const local = direction === 1 ? cell : CELLS - 1 - cell;
      const x = centerX[local];
      const box = clamp01((x - 70) / 22);
      const farPost = clamp01((Math.abs(centerY[cell] - keeperY) - Math.abs(centerY[cell] - 34)) / 6);
      target[cell] = baseThreat[local] + box * (.04 * clamp01((x - deepest + 5) / 10) + .055 * farPost);
    }
  }
}
