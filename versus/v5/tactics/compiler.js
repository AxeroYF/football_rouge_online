import presets from './weights/presets.json' with {type:'json'};
import {effectiveTactics} from '../../v4/tactical-plan.js';
import {clamp} from '../../v4/world.js';

const compiled = new WeakMap();

export function weightsFor(state, side) {
  const tactics = effectiveTactics(state, side);
  const cached = compiled.get(tactics);
  if (cached) return cached;
  const team = state.input.teams[side];
  const preset = presets[team.preset];
  const weights = Object.freeze({
    advance:preset.advance * (.65 + .7 * tactics.directness),
    width:preset.spacing * tactics.width,
    risk:preset.risk * (.72 + .48 * tactics.mentality),
    press:clamp(preset.press * tactics.press, 0, 1),
    run:preset.run * (.78 + .44 * tactics.counterAttack),
    depth:tactics.lineHeight, compactness:tactics.compactness, tactics,
  });
  compiled.set(tactics, weights);
  return weights;
}
