import {CELLS, COLUMNS, centerX, centerY} from './grid.js';
import {updateControl} from './pitch-control.js';
import {updateThreat} from './threat-map.js';
import {direction} from '../../v4/world.js';

export function createAwareness() {
  return {
    control: new Float32Array(CELLS),
    threat: [new Float32Array(CELLS), new Float32Array(CELLS)],
    openness: [new Float32Array(CELLS), new Float32Array(CELLS)],
    arrivals: [new Float64Array(CELLS), new Float64Array(CELLS)],
    xSquared: new Float64Array(COLUMNS),
    rayX: new Float64Array(CELLS), rayY: new Float64Array(CELLS), lengths: new Float64Array(CELLS),
  };
}

function updatePassingLanes(field, state) {
  const {ball} = state;
  for (let cell = 0; cell < CELLS; cell++) {
    const dx = centerX[cell] - ball.x, dy = centerY[cell] - ball.y;
    const distance = Math.sqrt(dx * dx + dy * dy);
    field.lengths[cell] = distance;
    field.rayX[cell] = distance ? dx / distance : 0;
    field.rayY[cell] = distance ? dy / distance : 0;
  }
  for (const openness of field.openness) openness.fill(1);
  for (const p of state.players) {
    if (!p.active || p.key === ball.holder) continue;
    const dx = p.x + p.vx * .18 - ball.x, dy = p.y + p.vy * .18 - ball.y;
    const openness = field.openness[1 - p.side];
    for (let cell = 0; cell < CELLS; cell++) {
      const along = dx * field.rayX[cell] + dy * field.rayY[cell];
      if (along <= 0 || along > field.lengths[cell]) continue;
      const lateral = Math.abs(dx * field.rayY[cell] - dy * field.rayX[cell]);
      const reach = .75 + Math.min(2.1, along * .07);
      if (lateral < reach) openness[cell] = Math.min(openness[cell], lateral / reach);
    }
  }
}

// The caller owns the buffers. Recording and the live decision layer use
// independent instances; inspecting a replay cannot advance the match or RNG.
export function refreshAwareness(field, state) {
  const attack = state.clock?.attackDirections?.[0] ?? direction(0, state);
  updateControl(field, state.players);
  updateThreat(field, state, attack);
  updatePassingLanes(field, state);
  return field;
}

const workspaces = new WeakMap();

// Reuse storage, never trust an old calculation. This also holds when a new
// checkpoint resumes between two planning ticks with no allocated workspace.
export function readPitch(state) {
  let field = workspaces.get(state);
  if (!field) {
    field = createAwareness();
    workspaces.set(state, field);
  }
  return refreshAwareness(field, state);
}
