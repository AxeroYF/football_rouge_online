import test from 'node:test';
import assert from 'node:assert/strict';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {scoutAiOpponent} from '../versus/ai-match-tactics.js';
import {visibleMatch, visibleMirrorReport} from '../versus/match-tactics-privacy.js';
import {agentMatchHistory} from '../versus/agent-match-history.js';

function join(service, id) {
  const user = {id,nickname:id};
  service.beginDraft(user, id);
  service.autoDraft(user);
  service.finishDraft(user);
  return user;
}

test('opponent team overview and pitch expose lineup only, while owner retains full schemes', () => {
  const service = new YellowDogsLeagueService({statePath:null,rng:()=>.37});
  const owner = join(service,'board-owner'), other = join(service,'board-visitor');
  const team = service.accountTeam(owner.id);
  const overview = service.view(other).teams.find(row => row.id === team.id);
  for (const field of ['tacticalPlans','style','fitnessThreshold','tactic','attackFocus','defenseFocus','captainId','captainStyle']) assert.ok(!(field in overview));
  const detail = service.teamDetail(other, team.id);
  assert.deepEqual(detail.starters.map(p=>p.id), team.preferredStarterIds);
  assert.deepEqual(detail.roster.map(p=>p.id), team.rosterIds);
  for (const p of detail.starters) {
    assert.deepEqual(p.position,team.positionPresets.position1[p.id]);
    assert.ok(Object.keys(p).every(k=>['id','name','role','secondaryRole','position'].includes(k)));
  }
  assert.ok(detail.roster.every(p=>Object.keys(p).every(k=>['id','name','role','secondaryRole'].includes(k))));
  assert.ok(service.view(owner).ownTeam.tacticalPlans.leading);
  assert.equal(service.agentTeamSnapshot(owner).teamId,team.id);
  assert.ok(service.agentTeamSnapshot(owner).schemes.every(s=>s.tacticalPlans.opening));
});

test('home, away, and neutral viewers have independent projections of a stored match', () => {
  const service = new YellowDogsLeagueService({statePath:null,rng:()=>.37});
  const accounts = ['home-manager','away-manager'].map(id=>join(service,id));
  const teams = accounts.map((user,side)=>({
    id:service.accountTeam(user.id).id,name:user.id,formation:'4-4-2',positions:{},stats:{},
    players:[],tacticalPlans:{opening:{privateNote:'board-'+side}},
  }));
  const events = teams.map((_,teamIndex)=>({id:'t'+teamIndex,type:'tactical',teamIndex,text:'board-'+teamIndex,minute:1,plan:'board-'+teamIndex}));
  const match = {id:'privacy-match',competition:'league',playedAt:service.now(),homeId:teams[0].id,awayId:teams[1].id,score:[0,0],
    report:{teams,score:[0,0],importantEvents:events,analysisTimeline:[{privateNote:'timeline-private'}]}};
  for (const [side,account] of [...accounts,{id:'observer'}].entries()) {
    const result = service.matchDetail(account,match.id,{match,archived:true});
    for (const i of [0,1]) {
      assert.equal(Boolean(result.teams[i].tacticalPlans),i===side);
      assert.equal(JSON.stringify(result).includes('board-'+i),i===side);
    }
    assert.ok(!JSON.stringify(result).includes('timeline-private'));
  }
  const packed=agentMatchHistory({clubHistoryView:()=>({club:{id:teams[1].id,name:'away'},matches:[{id:match.id,venue:'away',score:[0,0],hasDetail:true}]}),historicalMatchRecord:()=>({match}),matchOwnerSide:service.matchOwnerSide.bind(service)},accounts[1]);
  assert.ok(!JSON.stringify(packed).includes('board-0'));
  assert.equal(match.report.teams[0].tacticalPlans.opening.privateNote,'board-0');
  service.accountTeam(accounts[0].id).joinedAt = match.playedAt + 1;
  assert.ok(!JSON.stringify(service.matchDetail(accounts[0],match.id,{match,archived:true})).includes('board-0'));
});

test('public reports protect cross-side events, nested snapshots and old mirror mail', () => {
  const legacy = {teams:[{name:'H'},{name:'A',playerDuties:{p:'hidden'},players:[{id:'p',tacticalDuty:'hidden'}]}],
    tacticalChanges:[{side:1,style:'hidden'}],importantEvents:[{type:'save',attackingTeamIndex:1,teamIndex:0,cornerRoutine:'hidden',text:'扑救',commitment:'hidden'}]};
  const v=visibleMatch({report:legacy},0);
  assert.equal(v.report.importantEvents[0].text,'扑救');
  assert.ok(!JSON.stringify(v).includes('hidden'));
  const report={opponentName:'对手完整战术镜像 · hidden',mirrorSchemeName:'hidden',tacticalProfiles:{own:{phases:['mine']},opponent:{phases:['hidden']}},results:[{opponent:{xg:.7,tactic:'hidden'}}]};
  assert.ok(!JSON.stringify(visibleMirrorReport(report)).includes('hidden'));
  assert.equal(visibleMirrorReport(report).results[0].opponent.xg,.7);
  assert.equal(report.tacticalProfiles.opponent.phases[0],'hidden');
  const service = new YellowDogsLeagueService({statePath:null,rng:()=>.37});
  const owner = join(service,'mail-owner'), team = service.accountTeam(owner.id);
  service.pushInbox(team,{id:'old-mail',type:'mirror-batch-report',summary:report.opponentName+' · 2胜',report});
  const fromList = service.inbox(team).find(m=>m.id==='old-mail');
  const fromDetail = service.inboxDetail(owner,'old-mail').message;
  for (const mail of [fromList,fromDetail]) {
    assert.ok(!JSON.stringify(mail).includes('hidden'));
    assert.equal(mail.report.tacticalProfiles.opponent,undefined);
    assert.equal(mail.report.tacticalProfiles.own.phases[0],'mine');
    assert.equal(mail.report.results[0].opponent.xg,.7);
  }
});

test('human opposition scouting uses only published starters and player identities',()=>{
  for (const ownership of [{ownerId:'player'},{humanOwned:true}]) {
    const team={...ownership,preferredStarterIds:['p'],roster:[{id:'p',role:'ST'}]};
    const reference=scoutAiOpponent(team,'cup');
    for(const key of ['lineupSchemes','lineupSchemeAssignments','tacticalPlans','style','playerState']) Object.defineProperty(team,key,{get(){throw Error('scout read '+key);}});
    assert.deepEqual(scoutAiOpponent(team,'cup'),reference);
  }
});
