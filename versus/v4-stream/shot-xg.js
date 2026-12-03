export function estimateShotXg(event){
  if(event.shotContext?.modelRevision===32 && Number.isFinite(event.shotContext.xg))return event.shotContext.xg;
  if(event.restartType==='penalty')return .76;
  const p=event.position;
  if(!p||![p.x,p.y].every(Number.isFinite))return null;
  const direction=event.clock?.attackDirections?.[event.side]??(event.side===0?1:-1);
  const depth=Math.max(.1,direction===1?105-p.x:p.x),width=p.y-34;
  const distance=Math.hypot(depth,width);
  const angle=Math.abs(Math.atan2(7.32*depth,depth*depth+(width-3.66)*(width+3.66)));
  const header=event.bodyPart==='head'||event.text?.includes('头球');
  if(event.shotContext){
    const context=event.shotContext;
    const coverage=context.coverage??event.opportunity?.keeperCoverage??.5;
    const blockers=context.blockers??event.opportunity?.blockers?.length??0;
    const pressure=context.pressure??event.opportunity?.pressureDistance??event.execution?.pressureDistance??3;
    // Regularized logistic fit on 2026-11-23 non-penalty shots. Inputs are known before contact.
    const logOdds=-.36898 - .50296*Math.min(distance,40)/10 + .20157*Math.min(angle,1.4)
      - 3.53446*coverage + .07622*Math.min(pressure,5)/5
      - 2.16086*Number(context.keeperInReach) - 1.73772*Number(context.defenderInReach)
      - .58075*Number(Boolean(header)) - .44447*Math.min(blockers,3);
    let estimate=logOdds;
    if(context.modelRevision===32){
      // Regularized recalibration on .32 open-play and set-piece shots.
      // Execution skill is selected before the kick; trajectory and outcome are excluded.
      const skill=event.execution?.skill??85;
      estimate=.17315+1.23697*logOdds+.82104*Number(Boolean(header))
        +.27652*Math.max(-2,Math.min(2,(skill-85)/15))+.17437*Number(event.restartType==='directFreeKick');
    }
    const probability=Math.round(10000/(1+Math.exp(-estimate)))/10000;
    if(context.modelRevision===32&&event.restartType==='directFreeKick'){
      // Regularized odds recalibration on 117 direct free kicks. Use the public
      // four-decimal base score so archived attempts can be rescored exactly.
      const oddsBoost=2.60;
      return Math.round(10000*oddsBoost*probability/(1-probability+oddsBoost*probability))/10000;
    }
    return probability;
  }
  return Math.round(Math.max(.005,Math.min(.95,1/(1+Math.exp(1.2+.075*distance-1.6*angle))*(header?.65:1)))*10000)/10000;
}
