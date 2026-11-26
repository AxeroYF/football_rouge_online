import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {createHash} from 'node:crypto';
import {LeagueShardStore} from '../versus/league-shard-store.js';
import {positionFitScore} from '../shared/football/schema.js';
import {applyPrinciplePreset} from '../versus/public/tactical-principles.js';
import {TEAM_DRAFT_FORMATIONS} from '../versus/public/team-draft-config.js';
import {deriveFormationLines,inferElevenBoardRoles} from '../versus/public/formation-rules.js';
import {v2OptimalLineupAssignment} from '../versus/public/v2-tactical-guidance.js';
import {v2PlayerDutySuitability} from '../versus/public/v2-player-duty-options.js';
import {captainLeadershipRating} from '../versus/public/captain-rules.js';
import {createS4BondCatalog} from '../versus/public/bond-rules.js';
import {createSourceSnapshot} from '../versus/v4-adapter/source-snapshot.js';
import {compileRealMatch} from '../versus/v4-adapter/compile-match.js';
import {simulateMatch} from '../versus/v4/engine.js';
import {createS4Card,assertS4AssetInvariants,representativeCard,recordS4AssetTransaction} from '../versus/s4-assets.js';
import {applyS4Enhancement} from '../versus/s4-balance.js';
import {aiClubBadge} from '../versus/ai-clubs.js';
import {REAL_PLAYER_BY_ID,REAL_PLAYERS,isS4Legend} from '../versus/player-pool.js';
import {YDL_TRAIT_CARDS} from '../versus/trait-pool.js';
import {historyArchiveKey,summarizeClubSeason} from '../versus/club-history.js';

const mode=process.argv[2],owner='P-A7CE481A84',teamId='ydl-team-2',name='ChatGPT测试队';
assert.ok(['--trial','--preview','--apply','--verify'].includes(mode));
const beta=path.resolve('data/s4-test/yffm1-beta'),world=path.join(beta,'worlds/playtest-01');
process.env.YDL_CONTENT_OVERRIDES_PATH=path.join(world,'ydl-content-overrides.json');
process.env.YDL_PLAYER_CARD_STUDIO_PATH=path.join(world,'ydl-player-card-studio.json');
await import('../versus/ydl-content-store.js');
const store=new LeagueShardStore(path.join(world,'yellowdogs-league.json.shards'));
const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const manifest=read(store.manifestPath),state=store.loadManifest(manifest);
store.manifest=manifest;
const team=state.teams.find(t=>t.id===teamId);
const reportFile=path.join(beta,'ops','chatgpt-barcelona-trial.json');
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const snapshot=()=>createSourceSnapshot({league:state,catalog:REAL_PLAYERS,traitCatalog:YDL_TRAIT_CARDS,bondCatalog:createS4BondCatalog(REAL_PLAYERS)});
const clone=structuredClone;
const configs=[
  {id:'lineup-1',name:'4-3-3 控球渗透',shape:'4-3-3',style:'control'},
  {id:'lineup-2',name:'4-3-3 高压抢攻',shape:'4-3-3',style:'press'},
  {id:'lineup-3',name:'4-2-3-1 双后腰反击',shape:'4-2-3-1',style:'counter'},
  {id:'lineup-4',name:'4-2-1-3 双后腰纵攻',shape:'4-2-1-3',style:'vertical'},
];
const statLine=t=>({wins:0,draws:0,losses:0,goals:0,against:0,points:0,name:t});
function makeScheme(config,players){
  const {id,name,shape,style}=config;
  const formation=shape==='4-2-1-3'?[
    ...TEAM_DRAFT_FORMATIONS['4-3-3'].slice(0,5),['DM',39,53],['DM',61,53],['AM',50,37],...TEAM_DRAFT_FORMATIONS['4-3-3'].slice(8),
  ]:TEAM_DRAFT_FORMATIONS[shape];
  const slots=formation.map(([role,x,y],i)=>({id:String(i),role,position:{x,y}}));
  const lines=deriveFormationLines(slots),roles=inferElevenBoardRoles(slots,lines);
  function duty(slot,phase){
    const role=roles[slot.id],left=slot.position.x<50,protect=phase==='leading';
    switch(role){
      case 'GK':return null;
      case 'LB':case 'RB':case 'LWB':case 'RWB':return protect||left?'holdingFullback':'overlappingFullback';
      case 'CB':return left?'coverDefender':'ballPlayingDefender';
      case 'DM':return shape==='4-2-1-3'?(left?'deepLyingPlaymaker':'ballWinningMidfielder'):left||shape==='4-3-3'?'anchor':'deepLyingPlaymaker';
      case 'AM':return !protect&&(phase==='trailing'||!left&&shape==='4-3-3')?'shadowStriker':'advancedPlaymaker';
      case 'LM':case 'RM':return protect?'defensiveWideMidfielder':'wideMidfielder';
      case 'LW':case 'RW':return left&&style==='press'?'bylineWinger':'insideForward';
      case 'ST':return 'advancedForward';
    }
  }
  const assigned=v2OptimalLineupAssignment(slots,players,(p,s)=>{
    const role=roles[s.id];
    if((role==='GK')!==(p.role==='GK'))return -10000;
    const fit=positionFitScore(p,role),job=duty(s,'opening');
    const skill=job?v2PlayerDutySuitability(p,role,job):p.attributes.goalkeeping*.6+p.attributes.reflexes*.4;
    return fit*(p.overall*.70+skill*.30);
  });
  const ids=assigned.map(a=>a.player.id);
  const captain=[...assigned].sort((a,b)=>captainLeadershipRating(b.player)-captainLeadershipRating(a.player))[0].player.id;
  const positionPresets={},formationLinePresets={},tacticalPlans={};
  for(const [i,phase] of ['opening','leading','trailing'].entries()){
    const key='position'+(i+1),shift=[0,4,-3][i],protect=phase==='leading',chase=phase==='trailing';
    const positions=Object.fromEntries(assigned.map(({player,slot})=>[player.id,{x:slot.position.x,y:slot.position.y+(roles[slot.id]==='GK'?0:shift)}]));
    positionPresets[key]=positions;
    formationLinePresets[key]={...lines,attack:lines.attack+shift,midfield:lines.midfield+shift,defense:lines.defense+shift};
    const plan=applyPrinciplePreset({},protect?(style==='vertical'?'control':'protect'):chase?'press':style);
    Object.assign(plan,{positionPreset:key,planAfter:protect?'60':chase?'45':'0',triggerGoalDifference:1,
      buildUpOutlet:'pivot',pressureEscape:style==='counter'?'direct':'switch',pressTrigger:protect?'ownHalf':'backPass',
      pressAssignment:protect?'screen':'closeDown',restDefense:chase?'balanced':'conservative',
      setPieceRoutine:'short',setPieceCommitment:protect?'protect':chase?'attack':'balanced',
      inPossessionDetails:{chanceCreation:protect||style==='control'&&!chase?'patient':'balanced',longShots:chase?'balanced':'reduce'},
      outOfPossessionDetails:{defensiveWidth:'protectCenter',lineStrategy:protect?'drop':'hold'},
      playerDuties:Object.fromEntries(assigned.filter(a=>duty(a.slot,phase)).map(a=>[a.player.id,duty(a.slot,phase)]))});
    tacticalPlans[phase]=plan;
  }
  return {id,name,revision:1,preferredStarterIds:ids,positions:positionPresets.position1,positionPresets,
    positionPresetOverrides:{position2:true,position3:true},formationLinePresets,tacticalPlans,
    tactic:tacticalPlans.opening.tactic,style:({control:'possession',press:'highPress',counter:'counterAttack',vertical:'possession'})[style],
    attackFocus:'balanced',defenseFocus:'balanced',fitnessThreshold:70,captainId:captain,captainStyle:'commanding'};
}
function setScheme(scheme){
  const {id,name:label,revision,competitionScope,...fields}=scheme;
  Object.assign(team,clone(fields),{activeLineupSchemeId:id,lineupSchemeAssignments:{league:id,cup:id,friendly:id}});
}
function convert(){
  assert.equal(team.name,'巴塞罗那');assert.equal(team.aiClub.clubId,'barcelona');assert.ok(!team.ownerId);
  assert.ok(!state.teams.some(t=>t.ownerId===owner||t.name===name));
  assert.ok(!Object.values(state.drafts).some(d=>d.teamId===teamId||d.teamName===name));
  const vault=team.aiDevelopment,badge=aiClubBadge(team),reserved=new Set([
    ...Object.values(state.drafts).flatMap(d=>[...(d.selectedIds??[]),...[d.current,...d.candidates??[]].flatMap(a=>a?.entries?.map(e=>e.id)??[])]),
    ...[...Object.values(state.shopOffers),...Object.values(state.rewardOffers).flat(),...Object.values(state.s4Packs.offers).filter(o=>o.status==='pending')].flatMap(o=>o?.playerIds??[]),
  ]);
  const cards=Object.values(vault.cards).flat(),privateIds=new Set(vault.privateIds);
  const oldRights={...state.s4Assets.ownerships},oldOthers=digest(state.teams.filter(t=>t.id!==teamId));
  const now=Date.now();
  for(const source of cards){
    const id=source.playerId;
    const own=privateIds.has(id)&&!isS4Legend(REAL_PLAYER_BY_ID[id])&&!oldRights[id]&&!reserved.has(id);
    const c=createS4Card(state,{...source,ownerId:owner,grantOwnership:own,externalAcquisition:!own,
      acquisitionSource:'barcelona-test-takeover',acquiredAt:now});
    if(source.permanentOverallPenalty!=null)c.permanentOverallPenalty=source.permanentOverallPenalty;
    for(const k of ['id','playerId','upgradeLevel','traitIds','specialAttributes'])assert.deepEqual(c[k],source[k]);
    for(const k of ['growthBonus','permanentOverallPenalty'])assert.equal(c[k]??0,source[k]??0);
  }
  for(const [id,previous] of Object.entries(oldRights))assert.equal(state.s4Assets.ownerships[id],previous);
  recordS4AssetTransaction(state,{id:'takeover:'+teamId+':'+owner,type:'club-takeover',cardIds:cards.map(c=>c.id),toOwnerId:owner,createdAt:now});
  team.name=name;team.clubManagement.baseTeamName=name;team.ownerId=owner;team.ownerName='ChatGPT';team.joinedAt=now;
  team.rosterIds=[...new Set([...team.rosterIds,...cards.map(c=>c.playerId)])];
  for(const id of team.rosterIds)team.playerState[id]??={fitness:100};
  state.s4Assets.cosmetics.equipped[owner]={clubBadge:badge.id};
  delete team.aiClub;delete team.aiDevelopment;delete team.aiDecision;
  const players=team.rosterIds.map(id=>applyS4Enhancement(REAL_PLAYER_BY_ID[id],representativeCard(state,owner,id)));
  team.lineupSchemes=configs.map(config=>makeScheme(config,players));
  assert.equal(oldOthers,digest(state.teams.filter(t=>t.id!==teamId)));
  assertS4AssetInvariants(state);
}
function verify(){
  assert.equal(team.name,name);assert.equal(team.ownerId,owner);assert.equal(team.division,'A');
  assertS4AssetInvariants(state);
  const receipt=read(reportFile),cards=Object.values(state.s4Assets.cards).filter(c=>c.ownerId===owner);
  assert.deepEqual(cards.map(c=>c.id).sort(),receipt.cardIds);
  assert.deepEqual(team.table,receipt.table);assert.deepEqual(team.form,receipt.form);
  assert.equal(team.activeLineupSchemeId,receipt.chosen);
  const current=team.lineupSchemes.find(s=>s.id===receipt.chosen);
  assert.deepEqual(current.preferredStarterIds,receipt.starters);
  const input=compileRealMatch(snapshot(),{homeId:teamId,awayId:'ydl-team-1',fixtureId:'verify',seed:'verify'}).input;
  console.log(JSON.stringify({team:name,teamId,revision:manifest.revision,table:team.table,families:team.rosterIds.length,cards:cards.length,
    privateRights:Object.values(state.s4Assets.ownerships).filter(v=>v===owner).length,selected:current.name,
    captain:REAL_PLAYER_BY_ID[current.captainId].name,starters:current.preferredStarterIds.map(id=>REAL_PLAYER_BY_ID[id].name),
    matchXI:input.teams[0].players.map(p=>p.name)}));
}
function inheritHistory(){
  team.clubHistorySince=state.season.startedAt;
  for(const archived of state.archives){
    const full=store.readFullArchive(archived);
    const standing=full.standings.find(row=>row.id===teamId);
    if(!standing||standing.team.ownerId||standing.team.name!=='巴塞罗那')continue;
    const prior=full.matches.filter(m=>m.homeId===teamId||m.awayId===teamId);
    assert.ok(prior.length&&prior.every(m=>(m.homeId===teamId?m.homeName:m.awayName)==='巴塞罗那'));
    const start=Math.min(full.season.startedAt,...prior.map(m=>m.playedAt));
    team.clubHistorySince=Math.min(team.clubHistorySince,start);
    const standings=full.standings.map(row=>row!==standing?row:{...row,team:{...row.team,ownerId:owner,joinedAt:team.joinedAt,clubHistorySince:start}});
    const summary=summarizeClubSeason(full,standings,owner)[owner];
    assert.equal(summary.matches.filter(m=>m.competition==='league').length,standing.team.table.played);
    const key=historyArchiveKey(full);
    assert.ok(state.clubHistory[key]&&!state.clubHistory[key][owner]);
    state.clubHistory[key][owner]=summary;
    console.log('继承归档',full.season.id,summary.matches.length);
  }
}
if(mode==='--verify'){verify();process.exit(0);}
const original=snapshot();
const sourceHash=digest([team.id,team.division,team.table,team.form,team.aiDevelopment,team.playerState,team.rosterIds]);
const cardIds=Object.values(team.aiDevelopment.cards).flat().map(c=>c.id).sort();
convert();
if(mode==='--trial'){
  function play(snap,label,opponents,stage){
    const line=statLine(label);
    for(const opponent of opponents)for(const away of [false,true]){
      const seed='barca-trial-'+stage+'-'+opponent+'-'+away;
      const {input}=compileRealMatch(snap,{homeId:away?opponent:teamId,awayId:away?teamId:opponent,fixtureId:seed,seed});
      const {score}=simulateMatch(input,{recording:false}).state;
      const gf=score[Number(away)],ga=score[Number(!away)];
      line.goals+=gf;line.against+=ga;line.wins+=gf>ga;line.losses+=gf<ga;line.draws+=gf===ga;
    }
    line.points=3*line.wins+line.draws;
    console.log(stage,JSON.stringify(line));return line;
  }
  const tuning=['ydl-team-1','ydl-team-11','ydl-team-5'],heldOut=['ydl-team-3','ydl-team-6','ydl-team-10'];
  const previous=fs.existsSync(reportFile)?read(reportFile):null;
  const compared=[];
  for(const scheme of team.lineupSchemes){
    const existing=previous?.sourceHash===sourceHash&&previous.compared.find(row=>row.id===scheme.id&&row.name===scheme.name);
    setScheme(scheme);compared.push(existing||{...play(snapshot(),scheme.name,tuning,'selection'),id:scheme.id});
  }
  compared.sort((a,b)=>b.points-a.points||(b.goals-b.against)-(a.goals-a.against)||b.goals-a.goals);
  const chosen=compared[0].id;
  setScheme(team.lineupSchemes.find(s=>s.id===chosen));
  const baseline=play(original,'接管前 AI',heldOut,'final-holdout');
  const challenge=play(snapshot(),compared[0].name,heldOut,'final-holdout');
  fs.writeFileSync(reportFile,JSON.stringify({sourceHash,chosen,compared,baseline,challenge,table:team.table,form:team.form,
    starters:team.preferredStarterIds,cardIds},null,2));
}else{
  const receipt=read(reportFile);assert.equal(sourceHash,receipt.sourceHash);
  team.lineupSchemes=receipt.compared.slice(0,3).map(row=>team.lineupSchemes.find(s=>s.id===row.id));
  const scheme=team.lineupSchemes.find(s=>s.id===receipt.chosen);setScheme(scheme);
  inheritHistory();
  verify();
  if(mode==='--preview')process.exit(0);
  assert.ok(!state.liveRound&&!state.liveCupRound&&!state.liveSeasonFinalRound&&!state.v4LocalLeagueRounds?.active&&!state.v4LocalCupEvents?.active);
  await new Promise((ok,fail)=>{const socket=net.connect(4338,'127.0.0.1');
    socket.on('connect',()=>{socket.destroy();fail(Error('测试服仍在运行'));});socket.on('error',e=>e.code==='ECONNREFUSED'?ok():fail(e));});
  assert.deepEqual(read(store.manifestPath),manifest);
  const backup=path.join(store.backupDir,'before-barcelona-takeover-r'+manifest.revision+'.manifest.json');
  if(!fs.existsSync(backup))store.backupSnapshot(backup);
  assert.deepEqual(read(backup),manifest);
  const saved=store.save(state,{scopes:['core','assets','clubHistory'],deferCleanup:true});
  for(const [key,ref] of Object.entries(manifest.shards))if(!['core','assets','clubHistory'].includes(key))assert.deepEqual(saved.shards[key],ref);
  for(const [key,ref] of Object.entries(manifest.shards.assets.cards))assert.deepEqual(saved.shards.assets.cards[key],ref);
  console.log(JSON.stringify({backup:path.basename(backup),revision:saved.revision}));
}
