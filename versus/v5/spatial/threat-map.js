import {CELLS, centerX, centerY} from './grid.js';

const clamp01 = n => Math.max(0, Math.min(1, n));
const baseThreat = Float32Array.from(centerX, (x, i) => {
  const progress = x / 105;
  const centrality = 1 - Math.abs(centerY[i] - 34) / 34;
  return .025 + progress ** 2.6 * (.16 + .69 * centrality);
});

// A side-relative heuristic, not a fitted xT probability. Position of the
// deepest defender and the keeper distinguish runs behind and far-post space.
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
