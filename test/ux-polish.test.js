import test from 'node:test';
import assert from 'node:assert/strict';
import {YellowDogsLeagueService} from '../versus/league-service.js';

test('home recap uses the previous season and the owning team even with a paged inbox', () => {
  const team = {id:'club', ownerId:'manager'};
  const mail = (seasonId, playerName, createdAt) => ({
    type:'matchweek', seasonId, createdAt, payload:{specialAttributeEvents:{growths:[{playerName,beforeOvr:80,afterOvr:81}]}},
  });
  const state = {
    season:{id:'S3'}, archives:[{season:{id:'S2',name:'第二季'}}],
    dailyAutomation:{settlements:[{seasonId:'S2',recipients:[
      {teamId:'other',accountId:'other',coins:50000},
      {teamId:'club',accountId:'manager',rank:3,division:'B',points:24,coins:6000,withheld:true},
    ]}]},
    inbox:{club:[mail('S3','本季球员',2),mail('S2','上季球员',3),
      {id:'sponsor-settlement:S1:club',payload:{totalSettledCoins:999}},
      {id:'sponsor-settlement:S2:club',payload:{totalSettledCoins:700}}]},
  };
  const view = () => YellowDogsLeagueService.prototype.homeHighlights.call({state},team);
  assert.deepEqual(view().growths,[{playerName:'本季球员',beforeOvr:80,afterOvr:81}]);
  assert.equal(view().recap.seasonId,'S2');
  assert.equal(view().recap.totalCoins,700);
  assert.match(view().recap.rankSummary,/第 3 名/);
  state.dailyAutomation.settlements[0].recipients[1].withheld = false;
  assert.equal(view().recap.totalCoins,6700);
  state.archives = [];
  assert.equal(view().recap,null);
});
