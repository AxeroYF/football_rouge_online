// Keep the eleven club slots and their identities fixed across the four
// factorial cells. Repeated demo roles are matched by nearest formation slot.
export function rosterFactorInputs(demo, club, coachingOnly=false) {
  function teamFor(team, side, {skills, team:teamPlans, positions, duties}) {
    const exemplar = demo.teams[side];
    const players = team.players.map(p => {
      const distances = q => Math.hypot(p.anchor.x - q.anchor.x, p.anchor.y - q.anchor.y);
      const peers = exemplar.players.filter(q => q.role === p.role);
      const donor = skills ? p : peers.toSorted((a, b) => distances(a) - distances(b))[0];
      if (!donor) throw new Error('Missing demo role for ' + p.role);
      return {id:p.id, name:p.name, number:p.number, role:p.role, anchor:p.anchor,
        attributes:donor.attributes, heightCm:donor.heightCm, fitness:donor.fitness,
        ...(positions ? {anchorPlans:p.anchorPlans, rolePlans:p.rolePlans} : {}),
        ...(duties ? {dutyPlans:p.dutyPlans} : {})};
    });
    const settings = teamPlans ? {preset:team.preset, instructions:team.instructions,
      scorePlans:team.scorePlans, scoreTriggers:team.scoreTriggers, sourcePlans:team.sourcePlans} : {preset:exemplar.preset};
    return {id:team.id, name:team.name, players, ...settings};
  }
  const base = {...demo, passiveSubstitutions:false};
  const cell = factors => ({...base, teams:club.teams.map((t,i) => teamFor(t,i,factors))});
  if (coachingOnly) {
    return coachingCells.map(factors => cell({...factors,skills:true}));
  }
  const cells = [[false,false], [true,false], [false,true], [true,true]].map(([skills,coaching]) =>
    cell({skills,team:coaching,positions:coaching,duties:coaching}));
  return [base, ...cells, {...base, teams:club.teams, playerEffects:club.playerEffects}];
}

export const coachingCells = [
  {label:'none',team:false,positions:false,duties:false},
  {label:'team',team:true,positions:false,duties:false},
  {label:'positions',team:false,positions:true,duties:false},
  {label:'duties',team:false,positions:false,duties:true},
  {label:'teamPositions',team:true,positions:true,duties:false},
  {label:'teamDuties',team:true,positions:false,duties:true},
  {label:'positionsDuties',team:false,positions:true,duties:true},
  {label:'all',team:true,positions:true,duties:true},
];

// Only compare ordinary on-ball decisions here. A first-time shot's trace
// exists only when the player shoots, so it cannot supply a decision denominator.
export function shotDecisions(events) {
  const result = {decisions:0, finalThirdDecisions:0, shotConsidered:0, declinedPass:0, declinedCarry:0,
    settledShots:0, firstTimeShots:0, headers:0, restartShots:0, otherShots:0};
  for (const e of events) {
    if (e.type === 'shootoutStart') break;
    if (!['pass','carry','shot'].includes(e.type) || (e.side !== 0 && e.side !== 1)) continue;
    if (e.type === 'shot') {
      if (e.restartType) { result.restartShots++; continue; }
      if (e.bodyPart === 'head') { result.headers++; continue; }
      if (e.firstTime) { result.firstTimeShots++; continue; }
      if (!e.decision?.considered?.shot) { result.otherShots++; continue; }
      result.settledShots++;
    }
    if (e.restartType || !e.decision?.considered) continue;
    result.decisions++;
    const direction = e.clock.attackDirections[e.side];
    if ((direction === 1 ? e.position.x : 105 - e.position.x) >= 70) result.finalThirdDecisions++;
    if (!e.decision.considered.shot) continue;
    result.shotConsidered++;
    if (e.type === 'pass') result.declinedPass++;
    if (e.type === 'carry') result.declinedCarry++;
  }
  return result;
}
