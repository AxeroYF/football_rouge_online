import {demoInput,PRESETS} from './versus/v4/fixtures.js';
import {simulateMatch} from './versus/v4/engine.js';
import {VERSION} from './versus/v4/world.js';

const [home='press',away='counter',seed='friends-demo-01']=process.argv.slice(2);
if(!Object.hasOwn(PRESETS,home)||!Object.hasOwn(PRESETS,away))throw new Error('可选示例战术：'+Object.keys(PRESETS).join(', '));
const input=demoInput({home,away,seed,duration:5400});
const match=simulateMatch(input,{recording:false});
console.log(JSON.stringify({version:VERSION,home,away,seed,score:match.state.score,phase:match.state.phase}));
