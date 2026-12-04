import speeds from '../tactics/weights/ground-flight.json' with {type:'json'};
import {clamp} from '../../v4/world.js';

// Effective speed from release to reception, fitted on tracked completed ground passes.
// Crossing, shooting and unaddressed clearances have different flight laws.
export function groundFlightSpeed(skill, distance, fromKeeper, toKeeper) {
  const knots=speeds.metres, values=toKeeper?speeds.keeperTo:fromKeeper?speeds.keeperFrom:speeds.outfield;
  let upper=1;
  while (upper<knots.length-1 && distance>knots[upper]) upper++;
  const fraction=clamp((distance-knots[upper-1])/(knots[upper]-knots[upper-1]),0,1);
  const average=values[upper-1]+fraction*(values[upper]-values[upper-1]);
  return average*clamp(1+(skill-75)*.001,.94,1.04);
}

export function finishingPassSpeed(skill,distance,firstTouch) {
  const regular=groundFlightSpeed(skill,distance,false,false);
  const weight=clamp((distance-4)/10,0,1)*clamp((skill+firstTouch-100)/85,0,1);
  return Math.min(19.5,regular*(1+.4*weight));
}
