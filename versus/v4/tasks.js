import {clamp,distance,coordinates,playerByKey,STEP} from './world.js';
import {planCoordination,activeTransition,supportPosition} from './coordination.js';
import {activePlayers,offsideSnapshot,inPenaltyArea} from './rules.js';
import {aerialReach,verticalAt} from './aerial.js';
import {shotOpportunity} from './opportunity.js';
import {effectiveTactics,highPressEffort,tacticalMode,usesLongBallPlan} from './tactical-plan.js';
import {keeperPassSkill,distributionStyle,groundPassSpeed} from './goalkeeper.js';
import {deepBuildUpBonus,progressUrgency,stationaryCarryTime} from './tempo.js';
import {dutyFor,roleTask,passIntentBonus,shotIntentBonus} from './execution.js';
export const TASK_LABELS = Object.freeze({keeper:'守门保护',press:'上抢',screen:'封线保护',mark:'跟防',recover:'回撤',
  support:'回接',width:'拉开',run:'前插',overlap:'套上',hold:'留守',carry:'持球推进',receive:'接球',chase:'争夺自由球',
  coverOverlap:'套上补位',recoverOverlap:'套上回追',pressCover:'压迫保护',counterPress:'丢球反抢',outlet:'转换出口',secondSupport:'二点保护',dismissed:'已被罚下',sentOff:'已被罚下',bench:'替补待命',injured:'受伤离场',substituted:'已被替换',setPiece:'定位球',secure:'控制与观察',interval:'阶段休息',shootoutWait:'点球大战等待'});

// Line spacing is measured from the back of the block in team-local metres.
// Wide forwards defend alongside midfield; the striker screens one line higher.
const defensiveLine = {CB:0, LB:.3, RB:.3, DM:.9, CM:1.55, LW:1.95, RW:1.95, ST:2.85};

// After the ball leaves the wide player's foot, shade towards the first playable
// header on its observed flight. A ball still capable of entering goal takes priority.
function crossKeeperY(state,side,opponents,depth,ballY){
  const {localPoint,direction}=coordinates(state),flight=state.ball.flight;
  const b=localPoint(state.ball,side),vx=state.ball.vx*direction(side),vy=state.ball.vy*direction(side);
  const remaining=flight.endsAt-state.time;
  if(vx<0){
    const goalTime=-b.x/vx;
    if(goalTime<=remaining&&Math.abs(b.y+vy*goalTime-34)<4.4)return ballY;
  }
  for(let t=STEP/2;t<=Math.min(1.8,remaining)+.001;t+=STEP/2){
    const x=b.x+vx*t,y=b.y+vy*t;
    if(x<2||x>18||Math.abs(y-34)>13)continue;
    const height=verticalAt(state.ball,t).z;
    if(height<=1.15)continue;
    const reachable=opponents.some(p=>{
      if(p.role==='GK'||p.key===flight.from||height>aerialReach(p))return false;
      const at=localPoint(p,side);
      return Math.hypot(x-at.x-p.vx*direction(side)*t,y-at.y-p.vy*direction(side)*t)<1.1+2*t;
    });
    if(!reachable)continue;
    const left=Math.hypot(x,y-30.34),right=Math.hypot(x,y-37.66);
    const goalY=(right*30.34+left*37.66)/(left+right);
    const headerY=goalY+(y-goalY)*clamp(depth/x,0,1);
    // While the ball is still wide, retain a near-side cushion.
    const shift=clamp(4.5-(Math.abs(b.y-34)-6)*.19,1.2,4.5);
    return ballY+clamp(clamp(headerY,30.34,37.66)-ballY,-shift,shift);
  }
  return ballY;
}

// Both sides plan from the same pre-movement world. No movement is committed here.
export function planTasks(state,groups=planCoordination(state)) {
  const {localPoint,worldPoint}=coordinates(state);
  const holder=playerByKey(state,state.ball.holder);
  const owner=holder?.side ?? state.ball.flight?.side ?? state.lastOwner;
  const transition=activeTransition(state);
  const tasks=new Map();
  for (let side=0;side<2;side++) {
    const own=activePlayers(state).filter(p=>p.side===side), opponent=activePlayers(state).filter(p=>p.side!==side);
    const tactics=effectiveTactics(state,side), ball=localPoint(state.ball,side), attacking=side===owner;
    const group=groups[side];
    // Delay a free carrier while waiting for the planned pressing cue.
    // Keep the centre-backs and the other midfielders in their block.
    let delayingMid=null;
    if(!state.legacyOpenPlay&&!attacking&&holder&&tactics.pressTrigger==='backPass'&&!group.press&&ball.x<60&&ball.x>18){
      let best=16;
      for(const q of own){
        if(!['DM','CM'].includes(q.role)||group.recoverers.includes(q.key)||group.centralMarks?.some(mark=>mark.marker===q.key))continue;
        const gap=distance(q,holder);
        if(gap<best&&localPoint(q,side).x<=ball.x+1){best=gap;delayingMid=q.key;}
      }
    }
    const escapingPress=holder?.side===side&&group.transition==='counterAttack'&&transition?.lossMode==='counterPress'
      &&highPressEffort(state,effectiveTactics(state,1-side))>0;
    const handoff=group.farPost?.handoff?group.farPost:group.centralMarks?.find(mark=>mark.handoff);
    const blockDepth=Math.max(3,ball.x*.5+Math.max(0,ball.x-40)*.35+(tactics.lineHeight-.5)*10);
    const lineSpacing=4+7*tactics.lineHeight+3*(1-tactics.compactness);
    const nearGoal=clamp((50-ball.x)/35,0,1);
    const retreat=clamp((60-ball.x)/35,0,1);
    const outletSpace=tactics.lineStrategy==='drop'?0:12*tactics.lineHeight;
    const delivery=state.ball.flight;
    const entryPoint=delivery?.kind==='pass'&&!delivery.restartType&&delivery.side!==side
      ?localPoint(delivery.receivePoint??delivery.target??state.ball,side):ball;
    const guardCross=!state.legacyCrossCover&&!attacking&&tactics.lineStrategy!=='offside'
      &&(holder||delivery?.kind==='pass'&&!delivery.restartType)&&entryPoint.x<50&&Math.abs(entryPoint.y-34)>13;
    const beyondLine=guardCross&&holder?offsideSnapshot(state,holder).candidates:[];
    const presser=playerByKey(state,group.press?.presser);
    const steppingBack=!attacking&&holder&&presser?.role==='CB'&&dutyFor(state,presser)==='stopper'
      &&own.filter(q=>q.role==='CB').length===2?presser:null;
    let receiverMarker=null,markPoint=null;
    let markedReceiver=null;
    const marks=new Set();
    if(group.keeperDefense?.threat)marks.add(group.keeperDefense.threat);
    if(group.farPost)marks.add(group.farPost.runner);
    for(const mark of group.centralMarks??[])marks.add(mark.runner);
    if(!state.legacyReceivingLanes&&holder?.side===1-side&&ball.x<53&&ball.x>13){
      const offside=offsideSnapshot(state,holder);
      let best=0;
      for(const runner of opponent){
        const at=localPoint(runner,side),gap=distance(holder,runner);
        if(runner.key===holder.key||runner.role==='GK'||at.x>=ball.x-4||at.x<6||at.x>29||
          Math.abs(at.y-34)>17||gap>39||offside.candidates.includes(runner.key)||marks.has(runner.key))continue;
        const nearest=own.filter(q=>q.role!=='GK').reduce((d,q)=>Math.min(d,distance(q,runner)),Infinity);
        if(nearest<3.5)continue;
        const shade={x:at.x+(ball.x-at.x)*2.8/gap,y:at.y+(ball.y-at.y)*2.8/gap};
        const point=worldPoint(shade,side);
        const marker=own.filter(q=>q.key!==group.keeperDefense?.cover&&!['GK','ST','LW','RW'].includes(q.role)&&q.key!==group.press?.presser&&q.key!==handoff?.relief&&q.key!==group.farPost?.marker&&
          !group.centralMarks?.some(mark=>mark.marker===q.key))
          .sort((a,b)=>distance(a,point)-distance(b,point))[0];
        const reach=marker?distance(marker,point):Infinity;
        const value=30-at.x*.45-Math.abs(at.y-34)*.35-reach*.65;
        if(reach<12&&value>best){best=value;receiverMarker=marker;markPoint=point;markedReceiver=runner.key;}
      }
    }
    if(!state.legacyReceivingLanes&&delivery?.kind==='pass'&&delivery.side!==side&&delivery.to&&delivery.to!==group.keeperDefense?.threat&&delivery.trajectory==='ground'&&!delivery.restartType){
      const point=localPoint(delivery.receivePoint??delivery.target,side);
      if(point.x<30&&Math.abs(point.y-34)<20){
        // Once the pass is struck the offside line is fixed. One nearby player
        // can meet the pass goal-side without pulling the far-post marker out.
        markPoint=worldPoint({x:Math.max(1,point.x-2.4),y:point.y+(34-point.y)*.045},side);
        const assigned=group.centralMarks?.find(mark=>mark.runner===delivery.to);
        if(assigned)receiverMarker=playerByKey(state,assigned.marker);
        else receiverMarker=own.filter(q=>q.key!==group.keeperDefense?.cover&&q.role!=='GK'&&q.key!==group.farPost?.marker&&distance(q,markPoint)<12&&
          !group.centralMarks?.some(mark=>mark.marker===q.key)&&
          (!handoff||handoff.runner!==delivery.to&&handoff.marker!==q.key&&handoff.relief!==q.key))
          .sort((a,b)=>distance(a,markPoint)-distance(b,markPoint)||a.key.localeCompare(b.key))[0];
        markedReceiver=delivery.to;
      }
    }
    let knockdownSupport=null,supportPoint=null;
    let diagonalRunner=null,runPoint=null;
    // In direct buildup the target must still be available to feet or in the air.
    // Once the ball reaches the wing in the final third, a cutback can release a runner.
    if(!state.legacyReceivingLanes&&holder?.side===side&&holder.role!=='GK'&&ball.x>59&&ball.x<94&&
       (!usesLongBallPlan(state,side)||ball.x>81&&Math.abs(ball.y-34)>12)&&
       opponent.every(q=>distance(q,holder)>2)){
      const line=offsideSnapshot(state,holder).line;
      let best=0;
      for(const runner of own){
        if(runner.key===holder.key||!['ST','LW','RW','CM'].includes(runner.role)||group.restDefense.includes(runner.key))continue;
        const at=localPoint(runner,side);
        if(at.x<70||at.x>95||at.x<ball.x-5||at.x>line||Math.abs(at.y-34)>21||distance(runner,holder)>30)continue;
        const current=Math.min(...opponent.filter(q=>q.role!=='GK').map(q=>distance(q,runner)));
        if(current>5.5)continue;
        for(const sign of [-1,1]){
          const lane={x:Math.min(line-.8,96,at.x+6),y:clamp(at.y+sign*5,15,53)};
          const point=worldPoint(lane,side),space=Math.min(...opponent.map(q=>distance(q,point)));
          const value=Math.min(space,10)-current-.8-Math.abs(lane.y-34)*.09;
          if(value>best&&space>3.5){best=value;diagonalRunner=runner.key;runPoint=lane;}
        }
      }
    }
    if(!state.legacyShotSelection&&delivery?.intent==='targetBall'&&delivery.side===side){
      const landing=localPoint(delivery.receivePoint,side);
      supportPoint={x:clamp(landing.x-6,4,101),y:clamp(landing.y+(landing.y<34?4:-4),4,64)};
      const at=worldPoint(supportPoint,side);
      knockdownSupport=own.filter(p=>p.role!=='GK'&&p.key!==delivery.to&&p.key!==delivery.from&&!group.restDefense.includes(p.key)&&distance(p,at)<20)
        .sort((a,b)=>distance(a,at)-distance(b,at)||a.key.localeCompare(b.key))[0];
    }
    const linePlayers=!state.legacyTacticalDecisions&&!attacking&&holder&&ball.x<50
      ?own.map(p=>({key:p.key,x:localPoint(p,side).x})).sort((a,b)=>a.x-b.x).slice(0,3):[];
    let linkRunner=null,linkTarget=null;
    if(!state.legacyOpenPlay&&attacking&&holder&&ball.x>38&&ball.x<82&&
        !own.some(q=>q.role==='LW'||q.role==='RW')){
      const forwards=own.filter(q=>q.role==='ST');
      if(forwards.length===1&&forwards[0]!==holder){
        const striker=localPoint(forwards[0],side);
        if(striker.x>ball.x+12){
          linkTarget={x:clamp(Math.min(striker.x-4,ball.x+17),35,90),y:clamp(striker.y+(ball.y<34?8:-8),13,55)};
          const point=worldPoint(linkTarget,side);
          const options=own.filter(q=>q.role==='CM'&&q!==holder&&!group.support.includes(q.key)&&
            !group.restDefense.includes(q.key)&&q.key!==group.overlap?.cover);
          linkRunner=options.sort((a,b)=>distance(a,point)-distance(b,point))[0]?.key;
        }
      }
    }
    for (const p of own) {
      if(state.shootout?.current){
        const keeper=p.key===state.shootout.current.keeper;
        const target=keeper&&p.penaltyDive&&state.time<p.penaltyDive.until?{x:p.x,y:34+p.penaltyDive.sign*3}:keeper?worldPoint({x:clamp(ball.x*.09,0,3),y:clamp(34+(ball.y-34)*.4,30.4,37.6)},side):{x:p.x,y:p.y};
        tasks.set(p.key,{type:keeper?'keeper':'shootoutWait',target,reason:keeper?'点球大战守门，按已发出的球路移动':'点球大战等待；主罚者不能补射',partners:[]});continue;
      }
      let type='recover', target={...p.anchor}, reason='保持本方防守结构',partners=[],targetPlayer=null;
      if (p.role==='GK') {
        // At an acute angle, set just in front of the near post. Standing several
        // metres off the line here leaves a much longer return path for a cross.
        let depth=clamp(ball.x*.09,2.5,7);
        // A press near our byline can turn an interception back into a shooting chance
        // before the keeper has time to recover from offering a short outlet.
        const contestedRecovery=!state.legacyCrossApproach&&holder?.side===side&&holder!==p&&
          ball.x<10&&Math.abs(ball.y-34)>7&&opponent.some(q=>distance(q,holder)<6);
        const wideBall=!state.legacyCrossApproach&&(!attacking||contestedRecovery)&&!state.ball.flight?.restartType&&
          (holder||delivery?.intent==='cross')&&Math.abs(ball.y-34)>12;
        if(wideBall)depth=Math.min(depth,clamp(ball.x*3.66/Math.abs(ball.y-34),.65,depth));
        type='keeper';target={x:depth,y:clamp(34+(ball.y-34)*depth/Math.max(depth,ball.x),28,40)};
        reason='沿球与球门中心连线调整站位，保持球门覆盖';
        const duty=dutyFor(state,p);
        const shortBuild=duty==='ballPlayingGoalkeeper'&&distributionStyle(state,side,tactics)==='short';
        if(shortBuild&&!contestedRecovery&&holder?.side===side&&holder!==p&&ball.x<52){
          target={x:clamp(ball.x-14,4,17),y:clamp(ball.y+(ball.y<34?10:-10),22,46)};
          reason='在持球队友斜后方提供回传角度';partners=[holder.key];
        }
        if(!state.legacyBackpassAndFouls&&!contestedRecovery&&holder?.side===side&&holder!==p&&ball.x<(shortBuild?45:28)){
          const flank=ball.y<32?-1:ball.y>36?1:localPoint(p,side).y<34?-1:1;
          target.x=shortBuild?clamp(ball.x-12,7,17):clamp(ball.x*.2,3.8,5.5);
          target.y=34+flank*clamp(Math.abs(ball.y-34)*.45+4.5,5,shortBuild?15:7);
          partners=[holder.key];reason='在球门侧前方提供脚下回传角度';
        }
        if(duty==='sweeperKeeper'&&!state.ball.flight?.restartType&&state.ball.flight?.kind!=='shot'){
          const backs=own.filter(q=>q.role==='CB');
          const line=Math.min(...backs.map(q=>localPoint(q,side).x),55);
          const extra=clamp((line-15)*.36,0,12)*(.25+.75*tactics.lineHeight)*clamp((ball.x-20)/25,0,1);
          target.x+=extra;reason='根据中卫实际纵深和球的位置保护防线身后';
        }
        const flight=state.ball.flight,reaction=.08+(100-p.attributes.reflexes)*.0015;
        const velocity=state.ball.vx*coordinates(state).direction(side);
        if(flight?.kind==='shot'&&flight.side!==side&&state.time-flight.startedAt>=reaction&&velocity<-.1){
          const arrival=(depth-ball.x)/velocity;
          if(arrival>=0){const crossing=localPoint({x:state.ball.x+state.ball.vx*arrival,y:state.ball.y+state.ball.vy*arrival},side);target.y=clamp(crossing.y,28,40);reason='射门已离脚，经过反应时间后按可见球路移动扑救';}
        }
        if(!state.legacyCrossApproach&&flight?.intent==='cross'&&flight.side!==side&&!flight.restartType&&flight.trajectory==='loft'){
          const y=crossKeeperY(state,side,opponent,depth,target.y);
          if(y!==target.y){target.y=y;reason='传中已离脚，保留近角并向可能的头球角度横移';}
        }
        if(p.penaltyDive&&state.time<p.penaltyDive.until){target=localPoint({x:p.x,y:34+p.penaltyDive.sign*3},side);reason='点球前已选择扑救方向，按实际移动拦截球路';}
      } else if (attacking) {
        target={x:clamp(p.anchor.x+(ball.x-45)*.48+6+(tactics.mentality-.5)*10,8,100),y:clamp(34+(p.anchor.y-34)*tactics.width,4,64)};
        type=group.restDefense.includes(p.key)?'hold':['LW','RW'].includes(p.role)?'width':'run';
        reason=type==='hold'?'保留中路反击保护':type==='width'?'拉开宽度，提供边路出口':'向前提供接应';
        if(type==='hold'){
          target.x=Math.min(target.x,Math.max(20,ball.x-12));
          // Set the rest defence while we still have the ball. A high block
          // preparing to counterpress cannot also start its recovery from deep.
          if(tactics.lossReaction==='counterPress'&&tactics.restDefense!=='conservative'){
            const stepUp=highPressEffort(state,tactics)*clamp((tactics.lineHeight-.5)/.22,0,1)
              *clamp((ball.x-42)/22,0,1);
            const depth=tactics.restDefense==='adventurous'?16:12;
            target.x+=Math.min(Math.max(0,ball.x-6-target.x),depth*stepUp);
            target.y+=(ball.y-target.y)*.32*stepUp;
          }
        }
        const wideEntry=ball.x>75&&(ball.y<22||ball.y>46),inside=ball.y<34?1:-1;
        if(wideEntry&&p.role==='ST'){
          type='run';target={x:clamp(ball.x-3,72,97),y:34-inside*3};
          reason='边路深入后回到球后中路接应倒三角，避免一直顶着越位线';
        }
        if(wideEntry&&(['LW','RW'].includes(p.role))&&(p.anchor.y-34)*(ball.y-34)<0){
          type='run';target={x:clamp(ball.x-5,70,95),y:34+inside*10};
          reason='远侧边锋进入后点，和中锋错开横向接应位置';
        }
        const supportIndex=group.support.indexOf(p.key);
        if(p.key===linkRunner&&type==='run'){
          target=linkTarget;
          reason='单前锋与持球人距离较远，空闲中场进入斜向接应位置';
        }
        // Wide midfielders behind a lone striker arrive from deeper than wingers.
        // Only the far midfielder attacks the area; the near one remains an outlet.
        if(!state.legacyOpenPlay&&wideEntry&&type==='run'&&supportIndex<0&&['LM','RM'].includes(p.sourceRole)
          &&(p.anchor.y-34)*(ball.y-34)<0){
          target={x:clamp(ball.x-8,68,92),y:34+inside*9};
          reason='远侧边前卫从第二线接应回做，给单前锋提供支援';
        }
        if (supportIndex>=0 && holder) {
          type='support';target=supportPosition(ball,supportIndex,holder.role==='GK');
          if(!state.legacyOpenPlay&&tactics.chanceCreation==='patient'&&supportIndex===1&&holder.role!=='GK'&&ball.x<75){
            // Keep one safe return pass. The other receiver can step between lines
            // if the pass there is clear and the receiver has room to turn.
            const pocket={x:clamp(ball.x+14,18,84),y:clamp(ball.y+(p.anchor.y<ball.y?-9:9),6,62)};
            const point=worldPoint(pocket,side);
            const clear=opponent.every(q=>distance(q,point)>3.5&&
              distance(q,{x:holder.x+(point.x-holder.x)*.5,y:holder.y+(point.y-holder.y)*.5})>2.5);
            if(clear)target=pocket;
          }
          reason=supportIndex===0?'在持球者斜后方接应，保留安全出球':'与回接队友错开角度，形成第二个接球点';partners=[holder.key,...group.support.filter(key=>key!==p.key)];
          if(wideEntry&&supportIndex===1)reason='第二接应点留在中路球后，与门前接应错开纵深';
          if(holder.role==='GK'){
            reason=supportIndex===0?'门将持球时回接到防线前，提供斜向短传出口':'与第一接应点错开纵深，连接门将出球与中场推进';
          }
        }
        if(group.transition==='counterAttack'&&supportIndex<0&&['LW','RW','ST'].includes(p.role)) {
          type='outlet';target.x=clamp(Math.max(target.x,ball.x+18+(tactics.counterAttack-.5)*16),25,100);reason='刚夺回球权，提供向前转换出口';partners=[holder?.key].filter(Boolean);
        }
      } else {
        // Press intensity controls who engages; it must not drag the entire back line excessively forward.
        target={x:clamp(p.anchor.x-10+(ball.x-50)*.28+(tactics.lineHeight-.45)*30,7,85),y:clamp(34+(p.anchor.y-34)*(1-.36*tactics.compactness)+(ball.y-34)*.12,5,63)};
        if(!state.legacyTacticalDecisions){
          // Keep the formation's preferred positions while limiting the space
          // between units once the opposition plays through the first press.
          const line=defensiveLine[p.role];
          const depthLimit=blockDepth+line*(lineSpacing+outletSpace/defensiveLine.ST);
          // The back line can hold its height until the ball threatens the box.
          // Front players start tracking back earlier, as the press is bypassed.
          const weight=tactics.lineStrategy==='drop'?retreat:
            line>=defensiveLine.LW?retreat*(1-.28*tactics.lineHeight):nearGoal*(1-.85*tactics.lineHeight);
          target.x-=Math.max(0,target.x-depthLimit)*weight;
          const weakSide=(p.anchor.y-34)*(ball.y-34)<0;
          const tuck=nearGoal*tactics.compactness*(weakSide ? .32 : .08);
          target.y+=(34-target.y)*tuck;
          reason='随球回收，与相邻一线保持距离并保护中路';
        }
        if(tactics.defensiveWidth==='protectCenter')target.y=34+(target.y-34)*.8;
        if(p.key===delayingMid){type='screen';target={x:ball.x-3,y:34+(ball.y-34)*.91};reason='等待逼抢信号时，最近中场先延缓推进并封住内线';}
        if(tactics.defensiveWidth==='forceWide')target.y=clamp(34+(target.y-34)*1.15,4,64);
        if(tactics.lineStrategy==='drop')target.x=Math.max(4,target.x-4);
        if(tactics.lineStrategy==='offside'&&p.role==='CB')target.x=clamp(18+tactics.lineHeight*30+(ball.x-50)*.18,10,48);
        if(tactics.defenseDirection==='left')target.y=Math.max(4,target.y-3);if(tactics.defenseDirection==='right')target.y=Math.min(64,target.y+3);
        if(tactics.defenseDirection==='center')target.y=34+(target.y-34)*.85;
        if(group.transition==='regroup'){target.x=Math.min(target.x,p.anchor.x,ball.x-5);target.x=clamp(target.x,4,95);reason='丢球转换：先回到球门侧恢复结构';}
        if(group.farPost?.marker===p.key){
          const runner=playerByKey(state,group.farPost.runner),q=localPoint(runner,side);
          type='mark';targetPlayer=runner.key;
          target={x:clamp(q.x-1.5,2,28),y:q.y+Math.sign(ball.y-q.y)*(tactics.marking==='zonal'?2.5:1.2)};
          reason='球侧队友压迫，远侧后卫留在后点接应人与球门之间';
        }else if (p.key!==group.keeperDefense?.cover&&!group.centralMarks?.some(mark=>mark.handoff&&mark.marker===p.key)&&
          ((p.role==='CB'&&tactics.marking!=='zonal')||tactics.marking==='man'&&['DM','CM'].includes(p.role))) {
          const threat=opponent.filter(q=>q.role!=='GK'&&!marks.has(q.key)).sort((a,b)=>distance(a,p)-distance(b,p)||a.key.localeCompare(b.key))[0];
          if(threat){const q=localPoint(threat,side);
            if(q.x<(tactics.marking==='man'?50:35)){type='mark';target={x:clamp(q.x-(2+(75-p.attributes.marking)*.015),5,tactics.marking==='man'?49:34),y:clamp(q.y,6,62)};targetPlayer=threat.key;marks.add(threat.key);reason='分担不同进攻人，保持球门侧跟防';}
          }
        }
        const press=group.press;
        if(press?.presser===p.key){type=press.counterPress?'counterPress':'press';target=tactics.pressAssignment==='screen'&&!press.counterPress?{x:clamp(ball.x-3,2,103),y:ball.y}:ball;reason=press.counterPress?'丢球后短时就近反抢；其他人保留封线和保护':tactics.pressAssignment==='screen'?'保持球门侧距离，优先封锁出球方向':'一人接近持球点，避免多人重复上抢';partners=[press.screen,press.cover].filter(Boolean);}
        if(press?.screen===p.key){type='screen';target=localPoint(press.lane,side);targetPlayer=press.outlet;partners=[press.presser];reason='移动到持球者与实际接应人的传球线上';}
        if(press?.cover===p.key){
          // Squeeze up and across behind the presser in midfield. Beating this
          // group leaves real space behind it and towards the far side.
          const squeeze=highPressEffort(state,tactics)*clamp((ball.x-32)/24,0,1);
          type='pressCover';
          target={x:clamp(ball.x-12+8*squeeze,5,90),y:clamp(34+(ball.y-34)*(.3+.45*squeeze),10,58)};
          partners=[press.presser,press.screen].filter(Boolean);
          reason=squeeze>0?'随高压队友向球侧前移补防':'保护上抢和封线队友身后的纵深';
        }
      }
      if(group.overlap&&p.role!=='GK') {
        const overlap=group.overlap;
        if(p.key===overlap.runner) {
          type=overlap.phase==='outbound'?'overlap':'recoverOverlap';partners=[overlap.cover];
          target=overlap.phase==='outbound'?{x:clamp(ball.x+14,40,97),y:overlap.flank==='right'?63:5}:{...p.anchor};
          reason=overlap.phase==='outbound'?`${overlap.flank==='right'?'右':'左'}侧套上：中场已分配身后保护`:'套上后丢球或转移，实际跑回原防守位置';
        }
        if(p.key===overlap.cover){type='coverOverlap';partners=[overlap.runner];target={x:clamp(ball.x-17,18,58),y:overlap.flank==='right'?50:18};reason=`保护${overlap.flank==='right'?'右':'左'}侧套上空位，直到边卫实际回位`;}
      }
      if(group.recoverers.includes(p.key)){type='recover';target={x:clamp(ball.x-6-(state.legacyOpenPlay?0:6*highPressEffort(state,tactics)),4,95),y:clamp(ball.y*.55+p.anchor.y*.45,4,64)};reason='压迫已被突破，先实际回到球门侧再重新施压';}
      if(group.secondBall) {
        if(group.secondBall.primary===p.key){type='chase';target=localPoint(group.secondBall.landing,side);partners=[group.secondBall.backup].filter(Boolean);reason='按移动球的落点争夺二点，不预先指定赢家';}
        else if(group.secondBall.backup===p.key&&p.role!=='GK'){type='secondSupport';const landing=localPoint(group.secondBall.landing,side);target={x:clamp(landing.x-5,3,102),y:clamp(landing.y+(p.anchor.y<34?-5:5),3,65)};partners=[group.secondBall.primary];reason='第一人争球，第二人保护后方与下一落点';}
      }
      const farSideRun=attacking&&type==='run'&&['LW','RW'].includes(p.role)&&ball.x>75
        &&Math.abs(ball.y-34)>12&&(p.anchor.y-34)*(ball.y-34)<0;
      const holdOffsideLine=!attacking&&p.role==='CB'&&tactics.lineStrategy==='offside'&&type==='recover';
      const coveringOutlet=type==='support'&&group.supportHandoffs?.some(h=>(h.relief??h.wing)===p.key);
      if(!farSideRun&&!holdOffsideLine&&!coveringOutlet)({type,target,reason}=roleTask(state,p,{type,target,reason},ball,attacking));
      if(steppingBack&&p.role==='CB'&&dutyFor(state,p)==='coverDefender'&&tactics.lineStrategy!=='offside'
        &&(type==='recover'&&!group.recoverers.includes(p.key)||type==='mark'&&targetPlayer===holder.key)){
        // Cover the inside shoulder of the stepping defender. A real marking job
        // on a different runner, or a receiver assignment below, takes precedence.
        const mate=localPoint(steppingBack,side);
        target.x=clamp(Math.min(target.x,mate.x-3,ball.x-2),3,95);
        const insideY=34+(mate.y-34)*.55;
        target.y+=clamp(insideY-target.y,-9,9);
        type='recover';targetPlayer=null;partners=[steppingBack.key];
        reason='搭档上抢，从内侧保护他身后的传球通道';
      }
      if(type==='mark'&&targetPlayer&&linePlayers.length===3&&target.x<15){
        const runner=localPoint(playerByKey(state,targetPlayer),side);
        const peerLine=linePlayers.filter(q=>q.key!==p.key)[1].x;
        // Once the pass is struck the offside line is frozen. Dropping teams
        // also keep a deeper cushion while the passer still controls the ball.
        const cushion=tactics.lineStrategy==='drop'?3:tactics.lineStrategy==='offside'?.6:1.5;
        if(runner.x<14&&ball.x>runner.x+4&&peerLine>runner.x+cushion){
          target.x=Math.max(target.x,Math.min(peerLine-cushion,ball.x-2,22));
          reason='无球队员跑向底线，按其余防守队员的实际纵深收住，继续封住横向线路';
        }
      }
      if(!attacking&&holder?.control?.keeperHands){
        // Screen the next pass while the keeper is holding the ball in their hands.
        target.x=Math.min(target.x,ball.x-5);
        if(type==='press'||type==='counterPress')type='screen';
      }
      if(p.key===group.wideOutlet&&holder&&attacking&&p.key!==diagonalRunner){
        const inBox=ball.x>74&&Math.abs(ball.y-34)>11;
        type='outlet';
        target={x:clamp(ball.x+(inBox?-4:18),35,96),y:inBox?34+(ball.y<34?8:-8):(p.anchor.y<34?10:58)};
        reason='远侧边前卫保持纵深，球到边路后接应后点';
      }
      if(p.key===diagonalRunner&&!coveringOutlet){
        type='run';target=runPoint;partners=[holder.key];reason='脚下接球点被盯住，斜向离开防守人，为持球者提供空当';
      }
      if(attacking&&p.role!=='GK'&&p.key!==holder?.key&&state.ball.mode==='held'){
        const line=offsideSnapshot(state,holder).line;
        target.x=Math.min(target.x,Math.max(50,line-.8));
        if(type==='outlet'&&escapingPress&&ball.x<78){
          // Choose between nearby lanes at the same onside depth. Keep the
          // planned route unless moving across buys meaningful extra space.
          const clearance=y=>Math.min(...opponent.map(q=>distance(q,worldPoint({x:target.x,y},side))));
          let best=clearance(target.y)+2;
          for(const y of [clamp(target.y-7,4,64),clamp(target.y+7,4,64)]){
            const space=clearance(y);
            if(space>best){target.y=y;best=space;reason='反抢队员集中在球侧，横移到无人保护的接应通道';}
          }
        }
      }
      if(p.key===holder?.key&&p.role!=='GK'){
        const duty=dutyFor(state,p);
        const wide=ball.x>55&&Math.abs(ball.y-34)>12;
        const inward=wide&&duty==='bylineWinger'?0:wide&&duty==='insideForward'?.34:.16;
        type='carry';target={x:clamp(ball.x+8,5,101),y:clamp(ball.y+(34-ball.y)*inward,4,64)};reason='持球向前，等待可用出球窗口';
        if(!state.legacyReceivingLanes&&ball.x>59&&ball.x<96){
          const blocked=opponent.some(q=>{const r=localPoint(q,side);return q.role!=='GK'&&r.x>ball.x+1.8&&r.x<ball.x+6&&Math.abs(r.y-ball.y)<2.5;});
          if(blocked){
            const step=3.6+(p.attributes.dribbling-70)*.04;
            const lanes=[-1,1].map(sign=>({x:target.x,y:clamp(ball.y+sign*step,3,65)}));
            const room=lane=>{
              const middle=worldPoint({x:(ball.x+lane.x)/2,y:(ball.y+lane.y)/2},side),end=worldPoint(lane,side);
              return Math.min(...opponent.map(q=>Math.min(distance(q,middle),distance(q,end))))-Math.abs(lane.y-34)*.055;
            };
            target=room(lanes[0])>room(lanes[1])?lanes[0]:lanes[1];
            reason='正面有防守人挡路，向空间较大的一侧带球';
          }
        }
        if(state.ball.carryTurn){
          target=localPoint(state.ball.carryTurn,side);reason='持续持球未能移动，回撤侧移寻找出球角度';
        }
      }
      if(p.key===holder?.key&&p.control&&state.time<p.control.until){type='secure';target=localPoint(p.control.target,side);reason='先控制来球并观察接应，受压时可提前出球';}
      if(state.ball.flight?.to===p.key){type='receive';target=localPoint(state.ball.flight.receivePoint??state.ball.flight.target,side);reason=state.ball.flight.trajectory==='loft'?'移动到已经发出的高球接应点，按实际高度争顶':'根据已经发出的球路移动接球';partners=[state.ball.flight.from];}
      if(knockdownSupport?.key===p.key){type='secondSupport';target=supportPoint;partners=[delivery.to];reason='支点准备争顶，一人移动到其侧后方接应摆渡';}
      if(receiverMarker?.key===p.key){type='mark';target=localPoint(markPoint,side);targetPlayer=markedReceiver;reason=delivery?'危险区域地面球已发出，从球门侧接近落点':'中路接应人无人照看，提前封住其脚下接球线路';}
      const centralMark=group.centralMarks?.find(mark=>mark.marker===p.key);
      const boxMark=centralMark??(group.farPost?.marker===p.key?group.farPost:null);
      const tight=boxMark?.handoff;
      const incoming=boxMark&&delivery?.kind==='pass'&&delivery.to===boxMark.runner&&
        (delivery.trajectory==='loft'||delivery.trajectory==='ground'&&markPoint);
      if(centralMark||incoming||tight||boxMark?.rebound){
        const runner=playerByKey(state,boxMark.runner);
        const at=localPoint(incoming?delivery.receivePoint??delivery.target:runner,side);
        const flank=localPoint(incoming&&delivery.start?delivery.start:state.ball,side);
        type='mark';targetPlayer=runner.key;partners=[];
        target={x:clamp(at.x-(incoming||tight ? .6 : 1.3),1,25),y:clamp(at.y+Math.sign(flank.y-at.y)*(incoming||tight ? .5 : 1),1,67)};
        if(incoming&&delivery.trajectory==='loft'&&tight){
          // Meet the cross on its incoming path, within actual contact reach.
          const dx=flank.x-at.x,dy=flank.y-at.y,span=Math.max(1,Math.hypot(dx,dy));
          target={x:clamp(at.x+.5*dx/span-.15,1,25),y:clamp(at.y+.5*dy/span,1,67)};
        }
        if(!incoming&&!boxMark.rebound&&tactics.lineStrategy==='offside'&&linePlayers.length===3)target.x=Math.max(target.x,linePlayers[1].x-.6);
        reason=incoming?(delivery.trajectory==='loft'?'传中已经离脚，沿球门侧接近落点争顶':'贴身跟防接球人，从球门侧封住接球点'):
          boxMark.rebound?'队友争抢反弹球，从球门侧封住补射人':tight?'跟住门前接应人的移动，队友负责向球施压':boxMark.stepCover?'搭档上抢，接管内侧未被保护的接应人':'保护门前，贴住中路接应人';
      }
      const intervention=group.keeperDefense;
      if(intervention?.keeper===p.key){
        type='keeper';target=localPoint(intervention.target,side);targetPlayer=intervention.threat;
        partners=[intervention.cover].filter(Boolean);
        reason=intervention.kind==='intercept'?'先于后卫和前锋到达球路，出击截球':'后卫已被突破，向前封住单刀射门角度';
      }else if(intervention?.cover===p.key){
        type='recover';target=localPoint(intervention.coverTarget,side);targetPlayer=null;partners=[intervention.keeper];
        reason='门将已出击，回到门将身后保护球门与横传';
      }
      if(!state.legacyCrossApproach&&(type==='press'||type==='counterPress')&&p.key===presser?.key
        &&tactics.pressAssignment!=='screen'&&entryPoint.x<42&&Math.abs(entryPoint.y-34)>14){
        const wide=holder??(delivery?.trajectory==='ground'?playerByKey(state,delivery.to):null);
        if(wide&&wide.side!==side){
          const outlet=opponent.filter(q=>q!==wide&&q.role!=='GK').map(q=>localPoint(q,side))
            .filter(q=>q.x<29&&Math.abs(q.y-34)<15).sort((a,b)=>Math.hypot(a.x-10,a.y-34)-Math.hypot(b.x-10,b.y-34))[0];
          if(outlet){
            const dx=outlet.x-entryPoint.x,dy=outlet.y-entryPoint.y,len=Math.hypot(dx,dy);
            // Approach from the inside, narrowing the angle before closing to tackle.
            const cushion=clamp(distance(p,wide)*.35,1.4,2.5);
            const lead=holder?clamp(distance(p,wide)/8,.15,.55)*coordinates(state).direction(side):0;
              target={x:clamp(entryPoint.x+wide.vx*lead+cushion*dx/Math.max(1,len),1,104),
                y:clamp(entryPoint.y+wide.vy*lead+cushion*dy/Math.max(1,len),1,67)};
            reason='从内侧封住传中脚前线路，再接近持球人';
          }
        }
      }
      let guardInsideRun=false;
      // As a pass travels wide, retain depth on the inside runner. Chasing his check
      // towards midfield at full speed spends the acceleration needed for his return run.
      if(guardCross&&type==='mark'&&p.role==='CB'&&targetPlayer&&targetPlayer!==holder?.key&&targetPlayer!==delivery?.to&&!beyondLine.includes(targetPlayer)){
        const runner=playerByKey(state,targetPlayer),at=localPoint(runner,side);
        if(at.x<30&&Math.abs(at.y-34)<16){
          const depthSpeed=runner.vx*coordinates(state).direction(side);
          const goalSide=at.x-2+Math.min(0,depthSpeed)*.55;
          target.x=clamp(Math.min(target.x,goalSide),1,30);
          guardInsideRun=true;
          reason='边路可能传中，守住中路跑动者的球门侧';
        }
      }
      tasks.set(p.key,{type,target:worldPoint(target,side),reason,source:state.input.teams[side].preset,plan:tacticalMode(state,side),partners,targetPlayer,...(guardInsideRun?{guardInsideRun}:{}),
        transitionId:transition?.id??null});
    }
  }
  return tasks;
}

export function commitTasks(state,tasks) {
  for(const p of state.players){if(p.active===false){const labels={bench:'替补席等待',injured:'受伤离场',substituted:'已被替换',sentOff:'已被罚下'};p.task={type:p.status==='playing'?'dismissed':p.status??'dismissed',target:{x:p.x,y:p.y},reason:labels[p.status]??'不参与比赛',partners:[]};continue;}const task=tasks.get(p.key),same=p.task?.type===task.type&&p.task?.transitionId===task.transitionId;
    p.task={...task,since:same?p.task.since:state.time,until:same?p.task.until:state.time+.8};}
}

export function movePlayers(state, tasks) {
  commitTasks(state,tasks);
  const active=state.players.filter(p=>p.active!==false);
  const effort=state.input.teams.map((_,side)=>highPressEffort(state,effectiveTactics(state,side)));
  const next=state.players.map(p=>{
    if(p.active===false)return {...p,vx:0,vy:0};
    // Group assignments own commitment; per-player stale tasks must not duplicate pressers or delay a turnover.
    const task=p.task;
    const dx=task.target.x-p.x,dy=task.target.y-p.y,d=Math.hypot(dx,dy);
    const response=task.type==='carry'?1+(p.attributes.dribbling-75)*.0015:
      ['run','support','width','overlap','outlet'].includes(task.type)?1+(p.attributes.offBall-75)*.0015:
      ['mark','screen','pressCover','recover','keeper'].includes(task.type)?1+(p.attributes.positioning-75)*.0015:1;
    let paceFactor=task.type==='carry'?.79:1;
    if(task.type==='carry'&&!state.legacyShotSelection){
      const dir=coordinates(state).direction(p.side);
      const gap=Math.min(...active.filter(q=>q.side!==p.side&&(q.x-p.x)*dir>=-1&&Math.abs(q.y-p.y)<5).map(q=>distance(p,q)));
      // Control the ball in shorter strides as a goal-side opponent closes.
      paceFactor*=1-clamp((10-gap)/9,0,1)*clamp(.46-(p.attributes.dribbling-75)*.004,.30,.62);
    }
    const speed=(3.4+p.attributes.pace*.043)*(.65+.35*p.fitness/100)*paceFactor*response;
    const acceleration=(2+p.attributes.acceleration*.045)*(1+(p.attributes.agility-75)*.003);
    const approach=task.type==='receive'?Math.sqrt(2*acceleration*Math.max(0,d-.15)):Infinity;
    let vx=d>.15?dx/d*Math.min(speed,d/STEP,approach):0,vy=d>.15?dy/d*Math.min(speed,d/STEP,approach):0;
    if(task.guardInsideRun){
      const dir=coordinates(state).direction(p.side);
      // Step out under control, but keep full recovery pace towards goal.
      if(vx*dir>0)vx=dir*Math.min(vx*dir,Math.max(0,dx*dir)*.65);
      if(!state.legacyCrossApproach&&vx*dir<0){
        const runner=playerByKey(state,task.targetPlayer);
        const gap=(runner.x-p.x)*dir;
        const trackingSpeed=Math.max(0,-runner.vx*dir);
        // Match the runner's pace; spend only the remaining goal-side cushion on closing speed.
        const closingSpeed=Math.sqrt(2*acceleration*Math.max(0,1.7-gap));
        vx=dir*Math.max(vx*dir,-(trackingSpeed+closingSpeed));
      }
    }
    // Local separation changes movement, not position by teleportation.
    for (const q of active) {
      if(q.key===p.key||q.active===false)continue;
      const gap=distance(p,q);
      if(gap<1.4&&gap>.001) {vx+=(p.x-q.x)/gap*(1.4-gap)*1.3;vy+=(p.y-q.y)/gap*(1.4-gap)*1.3;}
    }
    const magnitude=Math.hypot(vx,vy);if(magnitude>speed){vx*=speed/magnitude;vy*=speed/magnitude;}
    const change=Math.hypot(vx-p.vx,vy-p.vy),maxChange=acceleration*STEP;
    if(change>maxChange){vx=p.vx+(vx-p.vx)*maxChange/change;vy=p.vy+(vy-p.vy)*maxChange/change;}
    const x=clamp(p.x+vx*STEP,.3,104.7),y=clamp(p.y+vy*STEP,.3,67.7);
    vx=(x-p.x)/STEP;vy=(y-p.y)/STEP;
    const pressing=task.type==='press'||task.type==='counterPress';
    const pressSupport=task.type==='pressCover'||task.type==='screen'&&state.coordination?.[p.side]?.press?.screen===p.key
      ||task.type==='recover'&&state.coordination?.[p.side]?.recoverers?.includes(p.key);
    const costPerMetre=(pressing?.0025:.0014)+effort[p.side]*(pressing?.014:pressSupport?.006:0);
    const moving=Math.hypot(vx,vy),load=moving*STEP*costPerMetre*(1.25-p.attributes.stamina/200);
    const watchesBall=['keeper','receive','screen','mark'].includes(task.type);
    const facing=watchesBall?Math.atan2(state.ball.y-y,state.ball.x-x):moving>.05?Math.atan2(vy,vx):p.facing;
    return {...p,x,y,vx,vy,facing,fitness:p.fixedFitness??Math.max(0,p.fitness-load*(state.input.environment?.fatigue??1)*(state.input.teams[p.side].headCoach?.staminaDrainMultiplier??1)),task};
  });
  state.players=next;
}

// Estimate the contest at the receiving point before the kick. Physical contact
// and the eventual winner are resolved by the flight simulation.
function targetBallMatchup(state,receiver,target,travel,opponents) {
  let marker=null,threat=-Infinity;
  for(const rival of opponents){
    const horizon=Math.min(.65,travel);
    const gap=Math.hypot(target.x-rival.x-rival.vx*horizon,target.y-rival.y-rival.vy*horizon);
    const radius=2.5+travel*(3.4+rival.attributes.pace*.043)*.55;
    const pressure=clamp(1-gap/radius,0,1);
    if(!pressure)continue;
    const keeper=rival.role==='GK'&&inPenaltyArea(target,rival.side,state);
    const reachGap=aerialReach(receiver)-aerialReach(rival,keeper);
    const headingGap=receiver.attributes.heading-(keeper?rival.attributes.goalkeeping:rival.attributes.heading);
    const edge=clamp(reachGap*2.6+headingGap*.025,-1.5,1.5);
    const cost=pressure*(1.65-edge);
    if(cost>threat){
      threat=cost;
      marker={rival:rival.key,pressure,reachGap,headingGap,edge};
    }
  }
  if(!marker)return {rival:null,band:'free',adjustment:0};
  return {...marker,band:marker.edge>.25?'favorable':marker.edge<-.25?'unfavorable':'even',adjustment:-threat};
}

export function actionCandidates(state,carrier,{allowTargetBall=true,goalKick=false}={}) {
  const {localPoint,worldPoint,direction}=coordinates(state);
  const tactics=effectiveTactics(state,carrier.side),local=localPoint(carrier,carrier.side);
  const opponents=activePlayers(state).filter(p=>p.side!==carrier.side),goal=worldPoint({x:105,y:34},carrier.side);
  const nearest=Math.min(...opponents.map(p=>distance(p,carrier)));
  const urgency=progressUrgency(state,carrier.side);
  const buildUp=deepBuildUpBonus(state,carrier.side,nearest,tactics);
  const defense=1-carrier.side;
  const brokenPress=state.phase==='playing'&&!state.restart&&state.coordination?.[defense]?.recoverers?.length
    ?highPressEffort(state,effectiveTactics(state,defense)):0;
  const directPlan=usesLongBallPlan(state,carrier.side);
  const playingKeeper=carrier.role==='GK'&&dutyFor(state,carrier)==='ballPlayingGoalkeeper';
  const style=distributionStyle(state,carrier.side,tactics);
  const keeperLong=playingKeeper&&(style==='direct'||nearest<4);
  const lookLong=allowTargetBall&&!state.legacyTargetBalls&&local.x<=65&&!(local.x>60&&Math.abs(local.y-34)>12);
  const candidates=[{type:'carry',utility:carrier.role==='GK'?-5:1.2+Math.min(10,nearest)*.29*clamp((102-local.x)/12,.1,1)+(urgency+buildUp)*clamp((nearest-3)/5,0,1),progressUrgency:urgency+buildUp,
    reason:buildUp>0?'后场长时间未推进，面前无人逼抢，考虑带球向前':urgency>.1?'本轮控球尚未向前推进，有空间时争取推进；靠近底线降低继续带球收益':'比较可用推进空间，接近底线时继续带球的收益下降'}];
  const stalled=stationaryCarryTime(state,carrier);
  if(stalled>2.4){
    candidates[0].utility-=clamp(stalled-2.4,0,3);
    candidates[0].reason='连续带球未能移动，重新比较回做、传中和射门机会';
  }
  const offside=goalKick?{candidates:[]}:offsideSnapshot(state,carrier);
  for(const receiver of activePlayers(state).filter(p=>p.side===carrier.side&&p.key!==carrier.key)) {
    const d=distance(carrier,receiver);
    const receiverLocal=localPoint(receiver,carrier.side),weakSide=local.y<24&&receiverLocal.y>42||local.y>44&&receiverLocal.y<26;
    const inGroundRange=d<=(weakSide?56:46)+(carrier.attributes.vision-75)*.12;
    const teamOutlet=(keeperLong||directPlan||tactics.buildUpOutlet==='target')&&(receiver.role==='ST'||['LW','RW','AM'].includes(receiver.sourceRole??receiver.role));
    const passSkill=carrier.role==='GK'?keeperPassSkill(carrier.attributes,d):carrier.attributes.passing;
    const range=keeperLong?63+passSkill*.22:60+(carrier.attributes.vision-75)*.12;
    const longOutlet=lookLong&&d>=25&&d<=range
      &&(teamOutlet||nearest<5&&dutyFor(state,receiver)==='targetForward');
    if(d<4||(!inGroundRange&&!longOutlet))continue;
    // Solve the moving-target intercept: a receiver running towards the passer
    // shortens the flight, while one running away lengthens it. Using d/s alone
    // overleads a fast approaching receiver beyond the reachable arrival point.
    const passSpeed=groundPassSpeed(passSkill,d,!state.legacyBackpassAndFouls&&receiver.role==='GK');
    const rx=receiver.x-carrier.x,ry=receiver.y-carrier.y;
    const a=receiver.vx**2+receiver.vy**2-passSpeed**2,b=2*(rx*receiver.vx+ry*receiver.vy);
    const leadSeconds=clamp(2*d*d/(Math.sqrt(b*b-4*a*d*d)-b),0,2.5);
    const target={x:clamp(receiver.x+receiver.vx*leadSeconds,.5,104.5),y:clamp(receiver.y+receiver.vy*leadSeconds,.5,67.5)};
    const delta=(target.x-carrier.x)*direction(carrier.side);
    let margin=9,blockedNow=0,closingRisk=0;
    const targetLocal=localPoint(target,carrier.side);
    let screen=0;
    for(const defender of opponents) {
      const dx=target.x-carrier.x,dy=target.y-carrier.y;
      const lengthSquared=dx*dx+dy*dy;
      const u=clamp(((defender.x-carrier.x)*dx+(defender.y-carrier.y)*dy)/lengthSquared,0,1);
      const crossing={x:carrier.x+dx*u,y:carrier.y+dy*u};
      const gap=distance(defender,crossing),arrival=gap/(3.4+defender.attributes.pace*.043);
      if(longOutlet&&u>.12&&u<.78)screen=Math.max(screen,clamp(1-gap/3.5,0,1));
      if(u>0&&u<1&&gap<.9)blockedNow++;
      if(!state.legacyTacticalDecisions&&targetLocal.x>65&&u>.12&&u<.98&&gap<8){
        const horizon=Math.min(.8,Math.sqrt(lengthSquared)*u/passSpeed);
        const movingGap=Math.hypot(defender.x+defender.vx*horizon-crossing.x,defender.y+defender.vy*horizon-crossing.y);
        if(movingGap<gap-.75)closingRisk=Math.max(closingRisk,clamp((2.5-movingGap)*.32,0,.8));
      }
      margin=Math.min(margin,arrival-(Math.sqrt(lengthSquared)*u/passSpeed));
    }
    if(longOutlet&&(keeperLong||screen>.25||nearest<4||d>46)&&delta>=18&&targetLocal.x>=(keeperLong?38:52.5)&&Math.abs(targetLocal.y-34)<=(keeperLong?29:19)&&!offside.candidates.includes(receiver.key)){
      const matchup=targetBallMatchup(state,receiver,target,Math.max(1.3,distance(carrier,target)/passSpeed),opponents);
      const quality=(passSkill-75)*.012+(receiver.attributes.heading-75)*.009;
      const support=Math.min(...state.players.filter(p=>p.active!==false&&p.side===carrier.side&&p.key!==receiver.key&&p.key!==carrier.key).map(p=>distance(p,target)));
      // A knockdown needs support. From the edge of the final third an isolated
      // receiver also has little prospect of heading directly at goal.
      const isolated=clamp((support-7)/13,0,1);
      const speculativeHeader=clamp((targetLocal.x-70)/8,0,1)*clamp((distance(target,goal)-12)/14,0,1);
      const holdUp=(1-speculativeHeader)*(1-isolated*.5);
      const utility=.88+screen*.38+clamp(delta/50,0,1)*.8+(directPlan?.32:0)+(receiver.role==='ST'&&tactics.buildUpOutlet==='target'?.24:0)
        +clamp((5-nearest)/5,0,1)*.4+quality+(keeperLong?(style==='direct'?3.7:.85):0)+matchup.adjustment-isolated*.55-speculativeHeader*.7+holdUp*.55;
      candidates.push({type:'pass',to:receiver.key,target,leadSeconds,intent:'targetBall',trajectory:'loft',onside:true,utility,matchup,
        reason:matchup.rival?'比较前场接应者与落点防守人的争顶高度、头球能力和到位距离':'前场接应点无人能及时争顶，比较越过中场的高球与脚下接应'});
    }
    if(!inGroundRange)continue;
    const open=Math.min(...opponents.map(p=>distance(p,target)));
    const preferred=tactics.route==='left'&&targetLocal.y<28||tactics.route==='right'&&targetLocal.y>40;
    const transition=activeTransition(state),counterBonus=transition?.to===carrier.side&&delta>5?.35*tactics.directness:0;
    const switchBonus=weakSide&&opponents.filter(p=>distance(p,carrier)<16).length>=3?clamp((open-nearest)*.09,0,.65):0;
    const cutback=local.x>75&&(local.y<22||local.y>46)&&targetLocal.x>78&&Math.abs(targetLocal.y-34)<12&&delta<6;
    const cutbackBonus=cutback?.7*clamp(open/8,0,1)*clamp(margin+.2,0,1):0;
    const tacticalBias=passIntentBonus(tactics,carrier,receiver,targetLocal,local,nearest,dutyFor(state,carrier));
    const recycle=!state.legacyShotSelection&&local.x>76&&delta<3&&delta>-20&&d<23?
      clamp((4-nearest)/4,0,1)*clamp((open-2)/4,0,1)*clamp(margin+.15,0,1)*.95:0;
    let distributionBias=0;
    if(playingKeeper&&style==='short'&&d<=32&&margin>-.4&&blockedNow===0){
      distributionBias=.9*clamp((open-1)/4,0,1)*clamp((36-d)/12,0,1);
      if(state.lastPass?.to===carrier.key&&state.lastPass.from===receiver.key)distributionBias-=.9;
    }else if(receiver.role==='GK'&&dutyFor(state,receiver)==='ballPlayingGoalkeeper'&&style==='short'
        &&local.x<48&&delta<0&&d<33&&blockedNow===0&&open>4&&margin>0){
      const sinceRelease=state.time-(state.lastKeeperRelease?.[carrier.side]??-Infinity);
      // After recycling, encourage a turn upfield or a switch before asking for the ball again.
      distributionBias=1.7*clamp((6-nearest)/4,0,1)*clamp(margin/.6,0,1)*clamp((sinceRelease-6)/8,0,1);
      if(sinceRelease<10)distributionBias-=1.6*clamp((10-sinceRelease)/6,0,1);
    }
    // A missed reception continues beyond the target. Price the danger for any receiver near our goal.
    let ownGoalRisk=0;
    if(!state.legacyBackpassAndFouls&&delta<-.5&&targetLocal.x<18){
      const goalLineY=targetLocal.y+(targetLocal.y-local.y)*targetLocal.x/-delta;
      ownGoalRisk=4*clamp((7-Math.abs(goalLineY-34))/3,0,1)*clamp((18-targetLocal.x)/12,0,1);
    }
    // Reward an actual reachable outlet beyond the beaten wave; the normal
    // interception, offside and execution rules still resolve the pass.
    const breakaway=brokenPress&&!blockedNow&&!offside.candidates.includes(receiver.key)
      ?brokenPress*clamp((delta-4)/13,0,1)*clamp((open-2)/5,0,1)*clamp((margin+.2)/.8,0,1):0;
    const shortProgress=!state.legacyOpenPlay&&tactics.chanceCreation==='patient'&&!blockedNow&&d<26&&delta>3&&margin>.2
      ?clamp((open-3)/5,0,1)*clamp(delta/10,0,1):0;
    const safeBuildUp=!blockedNow && margin>.25 && d<35 ? buildUp*clamp(delta/10,0,1) : 0;
    const utility=1.15+shortProgress+breakaway+distributionBias-ownGoalRisk+delta*(.018+tactics.directness*.012)+Math.min(open,10)*.115+clamp(margin,-2,2)*1.1+counterBonus+switchBonus+cutbackBonus+recycle+urgency*clamp(delta/10,0,1)+safeBuildUp
      -(offside.candidates.includes(receiver.key)?5:0)
      +tacticalBias+(receiver.task?.type==='overlap'?.25:0)-(d>32?.3:0)-blockedNow*.8-closingRisk;
    const intent=cutbackBonus>0?'cutback':switchBonus>0?'switch':delta< -3?'layoff':Math.abs(delta)<=3?'square':'forward';
    candidates.push({type:'pass',to:receiver.key,target,utility,margin,leadSeconds,intent,tacticalBias,...(closingRisk?{closingRisk}:{}),onside:!offside.candidates.includes(receiver.key),reason:breakaway>0?'越过首道压迫，利用回追队员身后的空当':cutbackBonus?'边路进入前场，寻找中路已有接应点的地面倒三角':switchBonus?'球侧受压且对侧接应更空，比较弱侧转移线路':counterBonus?'夺回球权后的向前出口，仍需比较封线风险':preferred?'按预设侧组织，结合线路与接应空间':intent==='layoff'?'回做给身后接应点，保留重新组织机会':intent==='square'?'横向转移到另一个接球角度':'比较向前收益、线路到达时间和接应空间'});
  }
  const goalDistance=distance(carrier,goal);
  if(local.x>72 && goalDistance<33){
    const shot=shotOpportunity(state,carrier),duty=dutyFor(state,carrier);
    let tacticalBias=shotIntentBonus(tactics,goalDistance,duty);
    if(duty==='advancedForward'&&!shot.evidence.blockers.length){
      const angle=clamp((shot.evidence.angleDegrees-14)/14,0,1);
      tacticalBias+=1.2*angle*clamp((24-goalDistance)/9,0,1)*(1-.5*shot.evidence.keeperCoverage);
    }
    candidates.push({type:'shot',target:shot.target,utility:shot.utility+tacticalBias,tacticalBias,reason:shot.reason,opportunity:shot.evidence});
  }
  if(local.x>60&&(local.y<22||local.y>46))for(const ground of candidates.filter(c=>c.type==='pass'&&!c.trajectory)){
    const receiver=playerByKey(state,ground.to),at=localPoint(receiver,carrier.side),d=distance(carrier,receiver);
    if(at.x<75||Math.abs(at.y-34)>17||d<14||d>46)continue;
    const aerialSpace=Math.min(...opponents.map(p=>distance(p,receiver)));
    let utility=ground.utility-Math.max(0,-ground.margin)*.1-.45+clamp(-ground.margin,0,2)*.9+(receiver.attributes.heading-65)*.008-Math.max(0,4-aerialSpace)*.08+(tactics.crossing==='increase'?.35:tactics.crossing==='reduce'?-.6:0);
    let reason='边路比较高球传中：越过地面封线，接应者仍须实际到达落点并争顶';
    if(!state.legacyTacticalDecisions){
      // Only players close enough to challenge the landing point affect the aerial matchup.
      let contestCost=0;
      for(const rival of opponents){
        const projected={x:rival.x+rival.vx*.6,y:rival.y+rival.vy*.6};
        const gap=Math.min(distance(rival,receiver),distance(projected,ground.target));
        const pressure=clamp(1-gap/7,0,1);
        if(!pressure)continue;
        const keeper=rival.role==='GK'&&inPenaltyArea(ground.target,rival.side,state);
        const heightGap=aerialReach(rival,keeper)-aerialReach(receiver);
        const skillGap=(keeper?rival.attributes.goalkeeping:rival.attributes.heading)-receiver.attributes.heading;
        contestCost=Math.max(contestCost,pressure*clamp(.22+heightGap*2.8+skillGap*.012,0,1.6));
      }
      utility-=Math.max(0,75-carrier.attributes.crossing)*.008+contestCost;
      reason='比较传中脚法、落点附近对手的争顶高度和接应者头球能力，兼顾地面出球';
    }
    if(!state.legacyCrossApproach){
        // A loft can clear a distant screen, but has not gained height at the kicking foot.
        const dx=ground.target.x-carrier.x,dy=ground.target.y-carrier.y,len=Math.hypot(dx,dy)||1;
        let blocked=0;
        for(const defender of opponents){
          const x=defender.x-carrier.x,y=defender.y-carrier.y,along=(x*dx+y*dy)/len;
          if(along<=0||along>3)continue;
          const lateral=Math.abs(x*dy-y*dx)/len;
          blocked=Math.max(blocked,clamp(1-lateral/1.3,0,1)*clamp((3.5-along)/1.5,0,1));
        }
        utility-=blocked*1.5;
      }
      candidates.push({...ground,trajectory:'loft',intent:'cross',utility,reason});
  }
  // Only reward an onside run with a viable ground lane. A lofted cross has its own duel assessment.
  for(const pass of candidates){
    if(pass.type!=='pass'||pass.trajectory||!pass.onside||pass.margin<=0)continue;
    const runner=playerByKey(state,pass.to);
    if(dutyFor(state,runner)!=='advancedForward')continue;
    const at=localPoint(pass.target,carrier.side);
    if(at.x>70&&Math.abs(at.y-34)<17&&at.x>local.x+4){
      pass.utility+=.4*clamp(pass.margin,0,1);
      pass.reason='突前前锋处于可射门的接应位置，地面传球有到达时间优势';
    }
  }
  if(carrier.role!=='GK'&&style==='short'&&local.x<48){
    const back=candidates.find(c=>c.type==='pass'&&playerByKey(state,c.to)?.role==='GK');
    if(back&&dutyFor(state,playerByKey(state,back.to))==='ballPlayingGoalkeeper'){
      const exit=candidates.some(c=>c.type==='pass'&&c.onside&&c.margin>.25&&
        (c.target.x-carrier.x)*direction(carrier.side)>4&&c.utility>=back.utility-1.5);
      if(exit)back.utility-=1.5;
    }
  }
  if(!state.legacyBackpassAndFouls&&carrier.role!=='GK'&&local.x<50){
    const back=candidates.find(c=>c.type==='pass'&&playerByKey(state,c.to)?.role==='GK');
    if(back&&dutyFor(state,playerByKey(state,back.to))!=='ballPlayingGoalkeeper'){
      const outlet=candidates.some(c=>c.type==='pass'&&c!==back&&c.onside&&c.margin>.3
        &&(c.target.x-carrier.x)*direction(carrier.side)>2&&c.utility>=back.utility-.9);
      if(outlet)back.utility-=.9;
    }
  }
  return candidates.sort((a,b)=>b.utility-a.utility||String(a.to??a.type).localeCompare(String(b.to??b.type))||String(a.trajectory??'ground').localeCompare(String(b.trajectory??'ground')));
}
