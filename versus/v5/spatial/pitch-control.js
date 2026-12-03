import {CELLS, COLUMNS, ROWS, centerX, centerY} from './grid.js';

// Compare squared arrival times first. Only the two winners per cell need a square root.
export function updateControl(field, players) {
  const [home, away] = field.arrivals;
  home.fill(Infinity);
  away.fill(Infinity);
  for (const p of players) {
    if (!p.active) continue;
    const speed = (3.4 + (p.attributes?.pace ?? 76) * .043) * (.65 + .35 * p.fitness / 100);
    const inverseSpeedSquared = 1 / (speed * speed);
    const x = p.x + p.vx * .30;
    const y = p.y + p.vy * .30;
    const best = field.arrivals[p.side];
    for (let col = 0; col < COLUMNS; col++) {
      const dx = centerX[col] - x;
      field.xSquared[col] = dx * dx * inverseSpeedSquared;
    }
    for (let row = 0, cell = 0; row < ROWS; row++) {
      const dy = centerY[cell] - y;
      const ySquared = dy * dy * inverseSpeedSquared;
      for (let col = 0; col < COLUMNS; col++, cell++) {
        const timeSquared = field.xSquared[col] + ySquared;
        if (timeSquared < best[cell]) best[cell] = timeSquared;
      }
    }
  }
  for (let cell = 0; cell < CELLS; cell++) {
    const difference = Math.sqrt(away[cell]) - Math.sqrt(home[cell]);
    field.control[cell] = Number.isFinite(difference) ? .5 + .5 * difference / (.75 + Math.abs(difference))
      : home[cell] === away[cell] ? .5 : home[cell] < away[cell] ? 1 : 0;
  }
}
