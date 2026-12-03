export const COLUMNS = 21;
export const ROWS = 14;
export const CELLS = COLUMNS * ROWS;
export const CELL_WIDTH = 105 / COLUMNS;
export const CELL_HEIGHT = 68 / ROWS;

export function cellAt(x, y) {
  const column = Math.max(0, Math.min(COLUMNS - 1, Math.floor(x / CELL_WIDTH)));
  const row = Math.max(0, Math.min(ROWS - 1, Math.floor(y / CELL_HEIGHT)));
  return row * COLUMNS + column;
}

export const centerX = Float64Array.from({length: CELLS}, (_, i) => (i % COLUMNS + .5) * CELL_WIDTH);
export const centerY = Float64Array.from({length: CELLS}, (_, i) => (Math.floor(i / COLUMNS) + .5) * CELL_HEIGHT);
