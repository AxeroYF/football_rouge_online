import test from 'node:test';
import assert from 'node:assert/strict';
import {recommendTactics} from '../versus/lineup-recommendation.js';
import {inferElevenBoardRoles,DEFAULT_FORMATION_LINES} from '../versus/public/formation-rules.js';
import {TEAM_DRAFT_FORMATIONS} from '../versus/public/team-draft-config.js';

function rosterFor(formation,attributes={}) {
  return TEAM_DRAFT_FORMATIONS[formation].map(([role],i)=>({
    id:'player-'+i,name:'球员'+i,role,preferredFoot:'both',effectiveOverall:88,effectiveAttributes:attributes,
    traits:[],upgradeLevel:2,state:{fitness:100},effectiveFitness:100,
  }));
}
const context=(roster,competition='league')=>({roster,competition,threshold:75});

test('shape and attack change with specialists even without an existing board or saved tactics',()=>{
  const wing=rosterFor('4-3-3',{pace:99,crossing:99,heading:99,offBall:99,passing:70});
  const narrow=rosterFor('5-3-2',{passing:99,firstTouch:99,vision:99,composure:99,pace:67});
  const [a]=recommendTactics([context(wing)],[]);
  const [b]=recommendTactics([context(narrow)],[]);
  assert.equal(a.formation,'4-3-3');
  assert.equal(b.formation,'5-3-2');
  assert.equal(a.tacticalPlans.opening.possessionStyle,'wingPlay');
  assert.equal(b.tacticalPlans.opening.possessionStyle,'possession');
  for(const p of [a,b]){
    const positions=p.starters.map(s=>({id:s.id,position:{x:s.x,y:s.y}}));
    assert.deepEqual(inferElevenBoardRoles(positions,DEFAULT_FORMATION_LINES),Object.fromEntries(p.starters.map(s=>[s.id,s.role])));
  }
});

test('competition absences are respected and a shallow roster can reuse its only goalkeeper',()=>{
  const roster=rosterFor('4-3-3');
  roster.push({...roster[10],id:'bench',state:{fitness:100,cupSuspension:1}});
  roster[10].state.suspension=1;
  roster.push({...roster[7],id:'injured',effectiveOverall:99,state:{injuryRounds:2}});
  const [a,b]=recommendTactics([context(roster),context(roster,'cup')],[]);
  assert.ok(a.starters.some(p=>p.id==='bench'));assert.ok(b.starters.some(p=>p.id===roster[10].id));
  assert.ok([...a.starters,...b.starters].every(p=>p.id!=='injured'));
  assert.equal(a.starters[0].id,b.starters[0].id);
  assert.throws(()=>recommendTactics([context(roster.filter(p=>p.role!=='GK'))],[]),/门将/);
});
