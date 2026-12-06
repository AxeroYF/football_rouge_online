import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {positionFitScore} from '../shared/football/schema.js';
import {pathToFileURL} from 'node:url';
import {formationSlots} from '../versus/matchday-coach.js';
import {TACTICAL_PRINCIPLE_PRESETS} from '../versus/public/tactical-principles.js';

const object = properties => ({type:'object',properties,required:Object.keys(properties),additionalProperties:false});
const integer = (minimum,maximum) => ({type:'integer',minimum,maximum});
const style = {type:'string',enum:Object.keys(TACTICAL_PRINCIPLE_PRESETS)};
const phase = object({style,goal_diff:integer(1,5)});
const schema = object({formation:{type:'string',enum:Object.keys(formationSlots)},
  starting_xi:{type:'array',minItems:11,maxItems:11,items:{type:'integer'}},
  captain:{type:'integer'},stamina_threshold:integer(45,100),tactics:object({opening:style,leading:phase,trailing:phase})});

// Supply a playable XI per formation to cut the assignment work inside the model's turn.
// Shirt numbers remain stable even when unavailable players are omitted from the briefing.
export function coachBrief(state) {
  const available=state.squad.map((p,i)=>({...p,number:i+1})).filter(p=>p.available);
  const choices={};
  for(const [formation,slots] of Object.entries(formationSlots)){
    const used=new Set(), numbers=[];
    for(const slot of slots){
      const role=slot.split('-')[0];
      const candidates=available.filter(p=>!used.has(p.number) && (role==='GK')===(p.role==='GK'||p.secondaryRole==='GK'));
      const score=p=>positionFitScore(p,role)*(0.68*p.overall+0.32*p.fitness);
      const pick=candidates.sort((a,b)=>score(b)-score(a))[0];
      if(!pick)break;
      used.add(pick.number);numbers.push(pick.number);
    }
    if(numbers.length===11)choices[formation]={roles:slots.map(s=>s.split('-')[0]).join(' '),xi:numbers};
  }
  const {meta,club,opponent,standings}=state;
  const recent=matches=>matches.map(({home,away,score,formation,shots})=>({home,away,score,formation,shots}));
  const shirt=id=>available.find(p=>p.id===id)?.number;
  return {competition:meta.competition,round:meta.round,venue:meta.venue,
    nextGameInMinutes:meta.followingKickoff==null?null:(meta.followingKickoff-meta.kickoffAt)/60000,
    club:{name:club.name,balance:club.balance,defaultWage:club.estimatedWage,formation:club.formation,
      xi:club.defaultXI.map(shirt),captain:shirt(club.captain),threshold:club.threshold,recent:recent(club.recent)},
    opponent:{name:opponent.name,recent:recent(opponent.recent)},
    table:standings.filter(t=>[club.name,opponent.name].includes(t.name)).map(({name,rank,points})=>({name,rank,points})),
    columns:'number,role,secondary,overall,fitness,leadership,wage',
    players:available.map(p=>[p.number,p.role,p.secondaryRole,p.overall,p.fitness,p.leadership,p.wage]),choices};
}

export async function codexDecision(state, feedback, timeoutMs, trace={}) {
  const started=Date.now();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'yffm-coach-'));
  try {
    await fs.writeFile(path.join(dir,'schema.json'),JSON.stringify(schema));
    const args = ['exec','--json','--model','gpt-6.2-sol','--ignore-user-config','--ephemeral','--skip-git-repo-check','--sandbox','read-only',
      '--disable','shell_tool','--disable','unified_exec','--disable','plugins','-c','web_search="disabled"',
      '-c','model_reasoning_effort="low"','--output-schema','schema.json','--output-last-message','answer.json','-'];
    const prompt = 'Select the match lineup, captain, threshold and tactics. Each formation in choices has a suggested XI in slot order. Copy it or change players for fitness, wage or opponent. Use 11 unique available numbers with GK first and a starting captain. Return only the decision.\n'+JSON.stringify(coachBrief(state))+'\nPrevious attempt: '+feedback;
    Object.assign(trace,{model:'gpt-6.2-sol',budgetMs:Math.round(timeoutMs),promptBytes:Buffer.byteLength(prompt)});
    // Pass OS paths needed by Codex and its subscription login, never the game environment.
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(PATH|SYSTEMROOT|WINDIR|USERPROFILE|HOME|LOCALAPPDATA|APPDATA|TEMP|TMP|CODEX_HOME|PROGRAMFILES|PROGRAMFILES\(X86\)|HTTPS?_PROXY|NO_PROXY)$/i.test(key)));
    await new Promise((resolve,reject) => {
      const child = spawn(process.env.YFFM_COACH_CLI_PATH || 'codex',args,{cwd:dir,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
      const events=createInterface({input:child.stdout});
      events.on('line',line=>{
        let event;
        try {event=JSON.parse(line);} catch {return;}
        const ms=Date.now()-started;
        if(event.type==='thread.started')trace.threadMs=ms;
        if(event.type==='turn.started')trace.turnMs=ms;
        if(event.type==='item.completed' && event.item?.type==='agent_message')trace.messageMs=ms;
        if(event.type==='turn.completed')trace.turnDoneMs=ms;
        if(event.type==='error'){
          trace.streamErrors=(trace.streamErrors??0)+1;
          // Keep transport markers, never server payloads or credentials, in the game audit.
          const detail=String(event.message??event.error?.message??'');
          if(/reconnect|retry|stream disconnect/i.test(detail))trace.lastReconnectMs=ms;
          if(/websocket/i.test(detail))trace.websocketError=true;
          if(/429|usage limit|quota|rate.limit/i.test(detail))trace.rateLimited=true;
        }
      });
      let diagnostic = '', expired = false;
      const timer = setTimeout(() => {expired=true;child.kill();},timeoutMs);
      child.stderr.setEncoding('utf8');
      child.stderr.on('data',chunk => {diagnostic=(diagnostic+chunk).slice(-3000);});
      child.stdin.on('error',()=>{});
      child.on('error',cause => {clearTimeout(timer);reject(cause);});
      child.on('close',code => {
        clearTimeout(timer);
        trace.exitMs=Date.now()-started;
        if (code === 0 && !expired) return resolve();
        const reason = expired ? 'timeout' : /quota|usage limit|rate.limit|429/i.test(diagnostic) ? 'quota' :
          /unauthorized|not logged|401/i.test(diagnostic) ? 'authentication' : 'model unavailable';
        reject(new Error(reason));
      });
      child.stdin.end(prompt);
    });
    const {formation,starting_xi,captain,stamina_threshold,tactics}=JSON.parse(await fs.readFile(path.join(dir,'answer.json'),'utf8'));
    return {formation,starting_xi:starting_xi.map((n,i)=>({slot:formationSlots[formation]?.[i],player_id:state.squad[n-1]?.id})),
      captain_id:state.squad[captain-1]?.id,stamina_threshold,tactics};
  } finally {await fs.rm(dir,{recursive:true,force:true});}
}

export async function runCoachOnce({url,token,decide=codexDecision,timeoutMs,previousMatch=null}) {
  const base = new URL(url);
  if (base.protocol !== 'http:' || !['localhost','127.0.0.1','[::1]'].includes(base.hostname)) throw new Error('教练只连接本机测试服');
  async function request(endpoint, body) {
    const res = await fetch(new URL('/api/bot/v1/'+endpoint,base),{method:body?'POST':'GET',redirect:'error',
      headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body&&JSON.stringify(body),signal:AbortSignal.timeout(10000)});
    const result = await res.json();
    if (!res.ok) throw Object.assign(new Error(result.error ?? 'HTTP '+res.status),{status:res.status});
    return result;
  }
  return runCoachTurn({request,decide,timeoutMs,previousMatch});
}

export async function runCoachTurn({request,decide=codexDecision,timeoutMs,previousMatch=null}) {
  const start=Date.now();
  const {state} = await request('matchday-intervention',{});
  const nextCheckAt=state?.nextCheckInMs ? Date.now()+state.nextCheckInMs : undefined;
  if (state?.status !== 'open') return {status:state?.status ?? 'idle',attempts:[],nextCheckAt};
  const {meta} = state, attempts = [];
  const key = meta.binding;
  if (key === previousMatch) return {key,status:'already-attempted',attempts:[],nextCheckAt};
  for (let i=0;i<2;i++) {
    // Reserve time for both the POST and an identical retry if its receipt is lost.
    const remaining = meta.lockAt-meta.serverNow-(Date.now()-start)-21000;
    if (remaining < 1000) break;
    const at = Date.now();
    const trace={};
    try {
      const budget=Math.min(remaining,timeoutMs ?? (i===0 ? Math.ceil(remaining*2/3) : remaining));
      const decision = await decide(state,attempts.at(-1)?.reason ?? '',budget,trace);
      trace.decisionMs=Date.now()-at;
      const payload={teamId:meta.teamId,seasonId:meta.seasonId,matchId:meta.matchId,binding:meta.binding,decision};
      let reply;
      try {reply=await request('lineup',payload);}
      catch (cause) {
        if (cause.status && cause.status < 500) throw cause;
        // The first POST may already have committed. Recover its receipt with identical bytes.
        try {reply=await request('lineup',payload);}
        catch (retryError) {
          if (retryError.status && retryError.status < 500) throw retryError;
          attempts.push({ms:Date.now()-at,ok:false,reason:'回执未确认',trace});
          return {key,status:'unconfirmed',matchId:meta.matchId,decision,attempts,nextCheckAt};
        }
      }
      const {receipt}=reply;
      attempts.push({ms:Date.now()-at,ok:true,trace});
      return {key,status:'accepted',matchId:meta.matchId,receipt,decision,attempts,nextCheckAt};
    } catch (cause) {attempts.push({ms:Date.now()-at,ok:false,reason:cause.message,trace});}
  }
  return {key,status:'fallback',matchId:meta.matchId,attempts,nextCheckAt};
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let previousMatch;
  do {
    let nextCheckAt;
    try {
      const result=await runCoachOnce({url:process.env.YFFM_COACH_URL,token:process.env.YFFM_COACH_TOKEN,previousMatch});
      if (result.key) previousMatch=result.key;
      nextCheckAt=result.nextCheckAt;
      if (result.attempts.length || !process.argv.includes('--watch')) console.log(JSON.stringify(result));
    }
    catch(cause) {console.error(cause.message); if (!process.argv.includes('--watch')) process.exitCode=1;}
    if (!process.argv.includes('--watch')) break;
    await new Promise(resolve=>setTimeout(resolve,nextCheckAt ? Math.max(0,nextCheckAt-Date.now()) : 60000));
  } while (true);
}

