import test from 'node:test';
import assert from 'node:assert/strict';
import {YellowDogsLeagueService} from '../versus/league-service.js';
import {clubKits,chooseMatchKits,fixtureKits,KIT_PRESETS,numberInk,validateClubKits} from '../versus/public/club-kits.js';
import {paintKitFabric} from '../versus/public/replay-3d/kit-fabric.js';

const home = {shirt:'#441e73', accent:'#ffffff', pattern:'solid', shorts:'#eeeeee', socks:'#995ccc'};
const away = {shirt:'#dffadd', accent:'#ffffff', pattern:'solid', shorts:'#192526', socks:'#eeeeee'};
const strip = ({keeper,...kit}) => kit;
test('the visitor wears the configured away kit or changes the whole strip when shirts clash',()=>{
  const owner = {home,away};
  assert.deepEqual(chooseMatchKits(owner,owner).map(strip),[home,away]);
  const visitor = {home:away, away:{...away,shirt:'#441e74'}};
  assert.deepEqual(chooseMatchKits(owner,visitor).map(strip),[home,away]);
  const same = {home,away:home};
  const selected=chooseMatchKits(same,same);
  assert.deepEqual(strip(selected[0]),home);
  assert.notEqual(selected[1].shirt,home.shirt);
  assert.equal(new Set(selected.flatMap(s=>[s.shirt,s.keeper.shirt])).size,4);
  assert.deepEqual(selected,chooseMatchKits(same,same));
  assert.deepEqual(same,{home,away:home});
});

test('old clubs receive complete defaults and saved colors accept only six-digit hex',()=>{
  assert.deepEqual(Object.keys(clubKits()),['home','away']);
  assert.equal(numberInk('#ffffff'),'#10131a');
  assert.equal(numberInk('#000000'),'#ffffff');
  assert.throws(()=>validateClubKits({home,away:{...away,socks:'red;background:blue'}}));
  assert.throws(()=>validateClubKits({home}));
  assert.throws(()=>validateClubKits({home:{...home,pattern:'unlisted'},away}));
  assert.throws(()=>validateClubKits({home:{...home,accent:'blue'},away}));
  assert.equal(validateClubKits({home:{...home,shirt:'#ABCDEF'},away}).home.shirt,'#abcdef');
});

test('country and club presets preserve both shirt colors and reversed checks still clash',()=>{
  for(const preset of KIT_PRESETS)assert.equal(validateClubKits({home:preset,away:preset}).home.pattern,preset.pattern);
  const checks=KIT_PRESETS.find(p=>p.name.startsWith('克罗地亚'));
  const swapped={...checks,shirt:checks.accent,accent:checks.shirt};
  const pair=chooseMatchKits({home:checks},{away:swapped,home:away});
  assert.equal(pair[0].pattern,'checks');
  assert.deepEqual(strip(pair[1]),away);
});

test('the atlas paints alternating squares and rotates stripes by ninety degrees',()=>{
  function colors(pattern){
    const pixels=new Set();
    const ctx={save(){},restore(){},beginPath(){},rect(){},clip(){},fillRect(x,y,w,h){
      if(this.fillStyle!==home.accent)return;
      for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++)pixels.add(i+','+j);
    }};
    paintKitFabric(ctx,220,80,{...home,pattern});
    return [[5,5],[15,5],[5,15],[15,15]].map(([x,y])=>pixels.has(x+','+y));
  }
  assert.deepEqual(colors('checks'),[true,false,false,true]);
  assert.deepEqual(colors('vertical'),[true,false,true,false]);
  assert.deepEqual(colors('hoops'),[true,true,false,false]);
});

test('club colors belong to the authenticated owner and are frozen on a V4 fixture',()=>{
  const service=new YellowDogsLeagueService({statePath:null,rng:()=>.37});
  const owner={id:'kit-manager',nickname:'球衣经理'};
  service.beginDraft(owner,'紫藤俱乐部');service.autoDraft(owner);service.finishDraft(owner);
  const team=service.accountTeam(owner.id), opponent=service.state.teams.find(t=>t.id!==team.id);
  const fixture={id:'kit-fixture',homeId:team.id,awayId:opponent.id};
  const response=service.updateClubKits(owner,{teamId:opponent.id,kits:{home,away}});
  assert.deepEqual(response.ownTeam.clubManagement.kits,{home,away});
  assert.notDeepEqual(clubKits(opponent.clubManagement?.kits).home,home);
  assert.throws(()=>service.updateClubKits(owner,{kits:{home}}));
  const locked=fixtureKits(service.state.teams,fixture);
  const {match}=service.createFixtureMatch(fixture,1,service.now(),{matchEngine:'v4'});
  assert.deepEqual(match.matchKits,locked);
  service.updateClubKits(owner,{kits:{home:away,away:home}});
  assert.deepEqual(strip(match.matchKits[0]),home);
  assert.deepEqual(strip(fixtureKits(service.state.teams,fixture)[0]),away);
});
