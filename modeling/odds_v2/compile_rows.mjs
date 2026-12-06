import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {Worker, isMainThread, workerData, parentPort} from 'node:worker_threads';
import {createHash} from 'node:crypto';
import {teamFeatures} from './team_features.mjs';

if (isMainThread) {
  const [directory, jobsFile, output, n, replayJournal] = process.argv.slice(2);
  const {rows, profiles} = JSON.parse(fs.readFileSync(jobsFile));
  // Distribute both the expensive replays and all match preparation across workers.
  const workers = Array.from({length:Number(n)}, (_,i) => new Worker(new URL(import.meta.url), {
    workerData:{directory,profiles,jobs:rows.filter((_,k) => k % Number(n) === i)}
  }));
  const out = fs.openSync(output, 'w');
  try {
    await Promise.all(workers.map(w => new Promise((resolve,reject) => {
      w.on('message', row => {
        fs.writeSync(out, JSON.stringify(row)+'\n');
        if (replayJournal && row.verified) fs.appendFileSync(replayJournal, JSON.stringify([row.id,row.ht])+'\n');
      });
      w.on('error',reject);
      w.on('exit',code => code ? reject(Error('Worker exit '+code)) : resolve());
    })));
  } finally { await Promise.all(workers.map(w => w.terminate())); fs.closeSync(out); }
} else {
  const url = file => pathToFileURL(path.join(workerData.directory,file)).href;
  const {prepareMatch} = await import(url('match.mjs'));
  const {simulateMatch} = await import(url('engine/versus/v4/engine.js'));
  const sent = new Set();
  for (const job of workerData.jobs) {
    const {input} = prepareMatch(job,workerData.profiles);
    const teams = input.teams.map(t => {
      const values = teamFeatures(t);
      const key = createHash('sha256').update(JSON.stringify(values)).digest('hex');
      if (!sent.has(key)) { parentPort.postMessage({key,values}); sent.add(key); }
      return key;
    });
    let ht = job.cachedHalf ?? null;
    if (job.replay) {
      const m = simulateMatch(input,{recording:false});
      for (let i=0;i<2;i++) {
        const archived = job.metrics[i], actual = m.state.stats[i];
        if (m.state.score[i] !== archived.gf || actual.redCards !== archived.red || actual.yellowCards !== archived.yellow)
          throw Error('Replay differs from archive: '+job.id);
      }
      const goals = m.events.filter(e => e.type === 'goal' && [0,1].includes(e.scoringSide));
      const count = (i,events) => events.filter(e => e.scoringSide===i).length;
      if (![0,1].every(i => count(i,goals)===m.state.score[i])) throw Error('Unreconciled goals: '+job.id);
      if (m.state.clock.completed.some(c => c.period===1)) ht = [0,1].map(i => count(i,goals.filter(e=>e.clock.period===1)));
    }
    parentPort.postMessage({id:job.id,teams,ht,verified:Boolean(job.replay)});
  }
  // The archived simulator also attaches a worker message listener when imported.
  // Release the port after all messages have been posted so this worker exits.
  parentPort.close();
}
