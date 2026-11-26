import test from 'node:test';
import assert from 'node:assert/strict';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {REAL_PLAYERS,isS4Legend} from '../versus/player-pool.js';
import {createS4Card,ensureS4Assets,transferS4Card} from '../versus/s4-assets.js';
import {s4EffectiveOverall} from '../versus/s4-balance.js';
import {growthCapForPlayer,rollSpecialAttributes} from '../versus/public/s4-special-attributes.js';
import {createMatch,advanceMatch,awardRestart,injurePlayer} from '../versus/v4/engine.js';
import {createPlayerReportLedger} from '../versus/v4-host/player-report.js';
import {inboxStructuredMarkup} from '../versus/public/inbox-content.js';
import {demoInput} from '../versus/v4/fixtures.js';
import {applyKickoffTraits} from '../versus/v4/kickoff-traits.js';

const ordinary=REAL_PLAYERS.find(p=>p.grade==='C');
const attrs={injury:'S',stamina:'S',growth:'S',loyalty:'C'};
test('legacy card rolls survive reload, transfer and ownership, while legend and X are exempt',()=>{
  const state={};
  ensureS4Assets(state);
  const card=createS4Card(state,{playerId:ordinary.id,ownerId:'a',acquiredAt:1,grantOwnership:true});
  delete card.specialAttributes;
  ensureS4Assets(state);
  const expected=rollSpecialAttributes(ordinary,null,'legacy-roll:'+card.id);
  assert.deepEqual(card.specialAttributes,expected);
  card.growthBonus=2;
  const loaded=structuredClone(state);ensureS4Assets(loaded);
  const traded=transferS4Card(loaded,card.id,'b');
  assert.deepEqual(traded.specialAttributes,expected);assert.equal(traded.growthBonus,2);
  assert.equal(loaded.s4Assets.ownerships[ordinary.id],'a');
  assert.equal(s4EffectiveOverall(ordinary,traded),ordinary.overall+2);
  assert.equal(rollSpecialAttributes(REAL_PLAYERS.find(isS4Legend)),null);
  assert.equal(rollSpecialAttributes({grade:'X'}),null);
});

test('growth and settlement target the played card, once per match and within its grade cap',()=>{
  const service=new YellowDogsLeagueService({statePath:null});
  const team={ownerId:'owner'};
  const card=createS4Card(service.state,{playerId:ordinary.id,ownerId:team.ownerId,specialAttributes:attrs,acquiredAt:1});
  const other=createS4Card(service.state,{playerId:ordinary.id,ownerId:team.ownerId,upgradeLevel:4,acquiredAt:1});
  const player={id:ordinary.id,matchCardId:card.id,startedMatch:false,minutesPlayed:29,loyaltyTrigger:{tier:'C',kind:'slump',deltaPercent:-6}};
  const settle=record=>service.settlePlayerSpecialAttributesForMatch(team,record,1,player,20);
  for(let i=0;i<40;i++) assert.deepEqual(settle({id:'short-'+i}),{drainMultiplier:0.7,maxInjuryRounds:1});
  assert.equal(card.growthBonus,0);
  player.minutesPlayed=30;
  for(let i=0;i<200;i++){
    const record={id:'eligible-'+i};
    settle(record);const after=card.growthBonus;settle(record);
    assert.equal(card.growthBonus,after);assert.equal(other.growthBonus,0);
    assert.equal(record.specialAttributeEvents[1].loyalty.length,1);
    assert.equal(record.specialAttributeEvents[1].staminaSaves.length,1);
  }
  assert.equal(card.growthBonus,growthCapForPlayer(ordinary));
});
test('a triggered loyalty grade changes attributes on the match copy and generates a kickoff announcement',()=>{
  const input=structuredClone(createMatch(demoInput({duration:180,format:'full'})).state.input);
  for(const team of input.teams){
    team.sourcePlans={normal:{},leading:{},trailing:{}};team.sourceBondCatalog=[];
    for(const p of team.players){p.baseAttributes={...p.attributes};p.baseHeightCm=p.heightCm;p.traitDefinitions=[];}
  }
  input.playerEffects=true;
  const p=input.teams[0].players[0];
  p.grade='C';p.specialAttributes=attrs;p.matchCardId='match-copy';p.injuryMaxRounds=1;
  for(let i=0;i<500;i++){
    input.seed='loyal-'+i;
    if(!applyKickoffTraits(p,[],input.seed,0,'league',true).loyaltyTrigger)continue;
    const match=createMatch(input),live=match.state.players[0];
    assert.equal(live.loyaltyTrigger.deltaPercent,-6);
    assert.ok(match.events.some(e=>e.actor===live.key&&e.traitOpening));
    assert.equal(p.loyaltyTrigger,undefined);
    assert.ok(live.baseAttributes.finishing < p.baseAttributes.finishing);
    const ledger=createPlayerReportLedger(match.state.input,match.state.version);
    awardRestart(match,'throwIn',0,{x:40,y:0},'test');
    injurePlayer(match,live,{injuryRounds:4});
    assert.equal(live.injury.injuryRounds,1);
    while(match.state.phase!=='finished'){
      ledger.consume(match.events);match.events=[];advanceMatch(match,100);
    }
    ledger.consume(match.events);
    const reported=ledger.finish(match.state).teams[0].players.find(row=>row.id===p.id);
    assert.equal(reported.matchCardId,'match-copy');
    assert.equal(reported.loyaltyTrigger.kind,'slump');
    assert.equal(reported.minutesPlayed,0);
    const mail=inboxStructuredMarkup({type:'matchweek',payload:{settlementVersion:1,specialAttributeEvents:{
      loyalty:[{playerName:p.name,...reported.loyaltyTrigger}],staminaSaves:[],growths:[]
    }}});
    assert.match(mail,/四大属性赛后动态/);assert.match(mail,/-6%/);return;
  }
  assert.fail('missing trigger');
});
