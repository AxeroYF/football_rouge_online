import assert from 'node:assert/strict';
import {parentPort,workerData} from 'node:worker_threads';
import {pathToFileURL} from 'node:url';
import {prepareMatch,metrics} from './fixture.mjs';
import {profiles,references} from './schedule.mjs';
import {simulateMatch} from './engine/versus/v4/engine.js';
import {observe} from './events.mjs';
import {applyMatchCoach} from './engine/versus/v4-adapter/head-coach.js';
const candidate=workerData.candidate?await import(pathToFileURL(workerData.candidate)):null;
const refs=new Map(references.map(r=>[r.id,r]));
parentPort.on('message',job=>{
  try {
    const {input,env}=prepareMatch(job,profiles);
    let adjustment;
    if(job.kind==='press') {
      const team=input.teams[job.homeFocus?0:1], rival=input.teams[job.homeFocus?1:0], expected=profiles[job.cell];
      const requested={press:expected.pressing/100,lineHeight:expected.defensiveLine/100};
      for(const mode of ['normal','leading','trailing']) {
        const d=team.sourcePlans[mode].tacticalDimensions;
        assert.deepEqual([d.pressing,d.defensiveLine],[expected.pressing,expected.defensiveLine]);
        assert.equal(rival.sourcePlans[mode].pressureEscape??'hold',job.style==='direct'?'direct':'hold');
      }
      // Compare the locked plans to the official coach transformation of the assigned controls.
      // Applying it to this separate test input keeps the simulated teams untouched.
      const checked=applyMatchCoach({...team,instructions:requested,scorePlans:{leading:requested,trailing:requested}},rival,'league');
      for(const [actual,wanted] of [[team.tactics,checked.instructions],...[ 'leading','trailing' ].map(m=>[team.compiledPlans[m],checked.scorePlans[m]])]) {
        assert.deepEqual([actual.press,actual.lineHeight],[wanted.press,wanted.lineHeight]);
      }
      assert.equal(rival.tactics.pressureEscape,job.style==='direct'?'direct':'hold');
      if(team.tactics.press!==requested.press||team.tactics.lineHeight!==requested.lineHeight)
        adjustment={team:team.name,coach:team.headCoach?.name,requested,actual:{press:team.tactics.press,lineHeight:team.tactics.lineHeight}};
    }
    const m=(job.version==='base'?simulateMatch:candidate.simulateMatch)(input,{recording:false});
    assert.equal(m.state.phase,'finished');
    if(job.version==='base') assert.equal(m.state.version,'4.0.0-prototype.31');
    const stats=metrics(m,input), data=observe(m,input);
    if(job.kind==='replay') {
      const ref=refs.get(job.original);
      assert.deepEqual([env.weather.key,env.referee.key,stats],[ref.weather,ref.referee,ref.metrics],'历史记录未复现');
    }
    const summary={job,...(adjustment?{adjustment}:{}),engine:m.state.version,weather:env.weather.key,referee:env.referee.key,stats,
      starters:input.teams.map(t=>t.players.map(p=>p.id)),press:data.press,abandoned:Boolean(m.state.abandoned),
      shots:data.shots.length,goals:data.goals.length};
    parentPort.postMessage({summary,data});
  } catch(e) {parentPort.postMessage({error:e.stack});}
});
