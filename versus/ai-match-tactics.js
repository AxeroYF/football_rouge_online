import {compilePrincipleDimensions,isPrinciplesPlan} from './public/tactical-principles.js';
import {resolveV2SplitTacticalPlan} from './public/v2-tactical-profiles.js';
import {formationRoleZones,sanitizeFormationLines} from './public/formation-rules.js';
import {v2PlayerDutySuitability} from './public/v2-player-duty-options.js';
import {effectivePrematchFitness,prematchUnavailableReason} from './public/fitness-rules.js';

const responses = {
  balanced:{reason:'按本队常规打法开局',styles:[]},
  press:{reason:'对手高位施压，越过首道压迫并保留前场接应',styles:['vertical','counter','longBall']},
  direct:{reason:'对手纵向推进，后腰封线、中卫保护身后',styles:['vertical','counter','balanced']},
  fastFront:{reason:'对手有多名高速终结点，边卫留守、中卫协防，夺球后尽快向前',styles:['vertical','counter']},
  wide:{reason:'对手主攻边路，边前卫回防并保护传中落点',styles:['wing','counter','balanced']},
  block:{reason:'对手低位防守，拉开宽度并增加禁区接应',styles:['wing','control']},
  control:{reason:'对手偏好短传组织，限制接球点并抢回传',styles:['press','vertical']},
};

export function scoutAiOpponent(team,competition,playersById={}) {
  if (team?.humanOwned || team?.ownerId) {
    // Scouts can recognise known forwards in a published XI, even when a different cup plan is saved.
    const forwards = (team.preferredStarterIds ?? []).filter(id => {
      const p = playersById[id] ?? team.roster?.find(player => player.id === id);
      return ['ST','LW','RW'].includes(p?.role);
    });
    const threat = forwards.length >= 3 ? 'direct' : 'balanced';
    return {...responses[threat], threat, flank:undefined, reason:threat === 'direct' ? '对手公开首发有三名前锋，后腰封线、中卫保护身后' : responses.balanced.reason};
  }
  const schemeId=team?.lineupSchemeAssignments?.[competition];
  const scheme=schemeId && team.lineupSchemes?.find(s=>s.id===schemeId);
  const plan=scheme?.tacticalPlans?.opening ?? team?.tacticalPlans?.opening ?? {};
  const style=plan.style ?? scheme?.style ?? team?.style;
  const split=resolveV2SplitTacticalPlan({...plan,style});
  const dimensions=isPrinciplesPlan(plan)?compilePrincipleDimensions(plan):plan.tacticalDimensions??{};
  const direction=plan.inPossessionDetails?.attackDirection;
  const route=direction && direction!=='balanced'?direction:plan.attackFocus??scheme?.attackFocus??team?.attackFocus;
  // Opposing boards are viewed from opposite ends of the pitch.
  const flank=({left:'right',right:'left'})[route];
  const starters=scheme?.preferredStarterIds??team?.preferredStarterIds??[];
  const forwardThreats=starters.filter(id=>{
    const p=team.roster?.find(p=>p.id===id)??playersById[id];
    const state=team.playerState?.[id];
    return ['ST','LW','RW'].includes(p?.role)&&p.attributes?.pace>=92&&p.attributes?.finishing>=90
      &&!prematchUnavailableReason({state:{...state,fitness:effectivePrematchFitness(state,competition)}},competition);
  });
  let threat='balanced';
  if(forwardThreats.length>=2)threat='fastFront';
  else if(split.defensiveBlock==='highPress'||dimensions.pressing>=72)threat='press';
  else if(flank||split.possessionStyle==='wingPlay'||dimensions.attackingWidth>=72)threat='wide';
  else if(['vertical','longBall'].includes(split.possessionStyle)||dimensions.directness>=64||split.transitionStyle==='counterAttack')threat='direct';
  else if(split.defensiveBlock==='lowBlock'||dimensions.defensiveLine<=35)threat='block';
  else if(plan.possessionStyle==='possession'||(!plan.possessionStyle&&style==='possession'))threat='control';
  return {threat,flank,...responses[threat]};
}

export function adaptAiInstructions(plan,scout,phase) {
  const defense={};
  switch(scout.threat){
    case 'press':
      Object.assign(plan,{pressureEscape:'direct',buildUpOutlet:'target',possessionStyle:'vertical',transitionStyle:'counterAttack'});
      break;
    case 'fastFront':case 'direct':
      Object.assign(plan,{defensiveBlock:'midBlock',restDefense:'conservative',lossTransition:'regroup',defensiveFocus:'striker',pressAssignment:'screen',possessionStyle:'vertical'});
      Object.assign(defense,{defensiveWidth:'protectCenter',lineStrategy:'drop'});
      break;
    case 'wide':
      Object.assign(plan,{defensiveFocus:'wide',pressTrigger:'wide',pressureEscape:'switch'});
      Object.assign(defense,{defensiveWidth:'forceWide',defenseDirection:scout.flank??'balanced'});
      break;
    case 'block':
      Object.assign(plan,{possessionStyle:'wingPlay',pressureEscape:'switch'});
      break;
    case 'control':
      Object.assign(plan,{defensiveFocus:'creator',pressTrigger:'backPass',pressAssignment:'screen'});
      break;
  }
  plan.outOfPossessionDetails=defense;
  if(phase==='leading')Object.assign(plan,{tactic:'defensive',restDefense:'conservative',clockManagement:'slow',setPieceCommitment:'protect'});
  if(phase==='trailing')Object.assign(plan,{tactic:'positive',defensiveBlock:'midBlock',clockManagement:'quick',setPieceCommitment:'attack'});
}

const lineFor = role => role==='GK'?'goalkeeper':['ST','LW','RW'].includes(role)?'attack':['CB','LB','RB','LWB','RWB'].includes(role)?'defense':'midfield';
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));

export function designAiBoard(assignments,baseLines,scout,phase,style) {
  // Move the lines independently. Keep the keeper fixed and an outlet ahead of midfield.
  const lines=sanitizeFormationLines({
    attack:baseLines.attack+(phase==='leading'?2:phase==='trailing'?-4:0),
    midfield:baseLines.midfield+(phase==='leading'?5:phase==='trailing'?-4:0),
    defense:baseLines.defense+(['direct','fastFront'].includes(scout.threat)?3:0)+(phase==='leading'?3:phase==='trailing'?-1:0),
    goalkeeper:baseLines.goalkeeper,
  });
  const zones=Object.fromEntries(formationRoleZones(lines).map(z=>[z.role,z]));
  const best=(roles,duty)=>assignments.filter(a=>roles.includes(a.slot.role)).sort((a,b)=>
    v2PlayerDutySuitability(b.player,b.slot.role,duty)-v2PlayerDutySuitability(a.player,a.slot.role,duty))[0]?.player.id;
  const striker=best(['ST'],scout.threat==='press'?'targetForward':'advancedForward');
  const cover=best(['CB'],'coverDefender'),anchor=best(['DM'],'anchor'),runner=best(['AM'],'shadowStriker');
  const overlap=best(['LB','RB','LWB','RWB'],'overlappingFullback');
  const positions={},duties={};
  for(const {slot,player} of assignments){
    const {role,position}=slot,line=lineFor(role),zone=zones[role];
    if(role==='GK'){positions[player.id]={...position};continue;}
    const wide=position.x<26||position.x>74,side=position.x<50?'left':'right';
    const defendFlank=scout.threat==='wide'&&(!scout.flank||scout.flank===side);
    let x=position.x,y=lines[line]+position.y-baseLines[line],duty;
    if(wide)x+=(side==='left'?-1:1)*(scout.threat==='block'||phase==='trailing'?4:phase==='leading'?-3:0);
    switch(role){
      case 'ST':
        duty=player.id===striker?(scout.threat==='press'?'targetForward':'advancedForward'):'deepLyingForward';
        if(duty==='deepLyingForward')y+=3;
        break;
      case 'LW':case 'RW': duty=style==='control'&&scout.threat!=='block'?'insideForward':'bylineWinger';break;
      case 'CB':
        duty=player.id===cover||scout.threat==='fastFront'?'coverDefender':style==='control'?'ballPlayingDefender':'stopper';
        y+=player.id===cover?2:-1;
        break;
      case 'DM':
        duty=player.id===anchor?'anchor':style==='press'?'ballWinningMidfielder':'deepLyingPlaymaker';break;
      case 'LB':case 'RB':case 'LWB':case 'RWB':
        duty=phase==='leading'||defendFlank||['direct','fastFront'].includes(scout.threat)||(player.id!==overlap&&phase!=='trailing')?'holdingFullback':'overlappingFullback';
        break;
      case 'LM':case 'RM': duty=defendFlank||phase==='leading'?'defensiveWideMidfielder':'wideMidfielder';break;
      case 'AM': duty=phase==='trailing'&&player.id===runner?'shadowStriker':'advancedPlaymaker';break;
    }
    // Even near a line boundary, the displayed position must accept the assigned duty.
    positions[player.id]={x:clamp(x,zone.xMin+1,zone.xMax-1),y:clamp(y,zone.yMin+.5,zone.yMax-.5)};
    duties[player.id]=duty;
  }
  return {positions,lines,duties};
}
