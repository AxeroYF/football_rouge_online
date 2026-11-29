import {boardDistance, laneDistance} from './tactical-outlook.js';

// Board y decreases towards the opposition goal. Scores are equally weighted
// frequencies of observable conditions, never bonuses for a role or slider.
const specs = {
  build:['出球接应', '观察后场出球。短传点须在 22 米内，传球线与对手相距超过 1.6 米。', ['22 米内有畅通短传点', '至少两个接应方向相差 30°', '有横向或斜后方的安全出口']],
  depth:['纵深渗透', '观察阵地进攻。接球点须在 36 米内、能向前推进至少 6 米，并有可用传球线。', ['有畅通的向前传球线路', '线路能越过一名处于传球通道内的防守者', '纵深接应人正前插或已形成身后接球点']],
  wide:['边路配合', '观察两侧进攻中在边路持球的时点，检查同侧接应、套上配合和中路传球出口。', ['边路持球人有同侧短传搭档', '同侧有球员套上并获得配合支援', '中路有可直传的禁区接应点']],
  press:['协同压迫', '观察对手持球时，上抢、封线和身后保护能否同时到位。', ['上抢者距持球人不超过 8 米', '配对队友距对手出球线不超过 4 米', '上抢者身后有配对保护人']],
  protect:['丢球保护', '先看进攻时的留守层次，再看丢球后前 5 秒的中路保护和就近施压。', ['进攻中有至少三名外场球员留在球后', '球后中路有前后两层保护', '丢球初段有中路屏障且有人就近延缓']],
  counter:['夺球反击', '观察夺回球权后前 5 秒。跟进队友须在球前，且距第一接球点不超过 18 米。', ['夺球后有畅通的向前出口', '可接应球员正在向前跑或执行出口任务', '出口附近还有第二名队友跟进']],
};

// Fixed starts in pitch metres keep draft-to-draft comparisons reproducible.
const rehearsals = [
  ['build','左路出球',27,18], ['build','中路出球',27,34], ['build','右路出球',27,50],
  ['left','左路进攻',53,12], ['attack','右路进攻',53,56], ['attack','中路进攻',58,34],
  ['left','左路前场',68,12], ['attack','右路前场',68,56],
  ['defense','左侧压迫',75,12], ['defense','中路压迫',75,34], ['defense','右侧压迫',75,56],
  ['loss','左侧丢球',53,12], ['loss','中路丢球',53,34], ['loss','右侧丢球',53,56],
  ['loss','左侧前场丢球',68,12], ['loss','中路前场丢球',68,34], ['loss','右侧前场丢球',68,56],
  ['gain','左侧夺球',44,18], ['gain','中路夺球',44,34], ['gain','右侧夺球',44,50],
];
const outcomes = {
  build:'后场完成短传', depth:'完成向前至少 6 米的传球', wide:'完成同侧短传或从边路传入禁区',
  press:'对手控球后夺回球权', protect:'丢球后 5 秒内夺回球权', counter:'夺球后 5 秒内完成向前至少 6 米的传球',
};

function observedOutcome(id, events) {
  const passes = new Map();
  const defending = id==='press' || id==='protect';
  for (const e of events) {
    if (e.type==='stoppage' || e.type==='goal' || (id==='counter' || id==='protect') && e.time>5) break;
    if (e.type==='transition') {
      if (defending && e.side===0) return e.time;
      if (!defending && e.side===1) break;
    }
    if (defending || e.side!==0) continue;
    if (e.type==='pass') passes.set(e.id,e);
    const pass = passes.get(e.decisionId);
    if (e.type!=='receive' || !pass || e.from!==pass.actor || e.actor===pass.actor) continue;
    const from=pass.position, to=e.contact.point;
    const short=Math.hypot(to.x-from.x,to.y-from.y)<=22;
    if (id==='build' && from.x<=52.5 && short) return e.time;
    if ((id==='counter' || id==='depth') && to.x-from.x>=6) return e.time;
    if (id==='wide' && Math.abs(from.y-34)>=14.28 &&
        ((from.y-34)*(to.y-34)>0 && short || to.x>=88.5 && Math.abs(to.y-34)<=20.16)) return e.time;
  }
  return null;
}

function context(clip, frame) {
  const own = [], opponents = [];
  for (const p of frame.players) {
    if (!p.active) continue;
    const meta = clip.members.get(p.key);
    if (meta.side === 0) {
      if (meta.role !== 'GK') own.push({...p, task:clip.tasks[p.task]?.type});
    } else opponents.push(p);
  }
  const holder = frame.players.find(p => p.active && p.key === frame.ball.holder);
  const offsideLine = opponents.map(p=>p.y).sort((a,b)=>a-b)[1];
  const routes = holder && frame.owner === 0 ? own.filter(p => p.key !== holder.key && (offsideLine==null || p.y>=Math.min(50,holder.y,offsideLine))).map(p => ({
    p, distance:boardDistance(holder,p), advance:(holder.y-p.y)*1.05,
    open:opponents.every(q => laneDistance(q,holder,p)>1.6),
  })) : [];
  return {own, opponents, holder, routes};
}

export function scoreTeamTactics(run) {
  const axes = Object.fromEntries(Object.entries(specs).map(([id,[label,description,criteria]]) => [id,{
    id,label,description,criteria:criteria.map(label=>({label,hits:0,samples:0,trials:[]})),
    outcome:{label:outcomes[id],hits:0,trials:0,example:null},
  }]));
  for (const [scenario,name,x,y] of rehearsals) {
    const clip = run(scenario,{x,y,seed:`team-radar:${scenario}:${x}:${y}`,
      keepDefensiveShape:scenario==='loss' && x===68});
    const readings = new Map();
    function record(id, conditions) {
      if (!readings.has(id)) readings.set(id,conditions.map(()=>({hits:0,samples:0})));
      const rows = readings.get(id);
      conditions.forEach((met,i)=>{
        if (met==null) return;
        rows[i].samples++;
        if (met) rows[i].hits++;
      });
    }
    const indexed = {...clip, members:new Map(clip.roster.map(p=>[p.key,p]))};
    for (const frame of clip.frames) {
      if (frame.restart) break;
      const {own,opponents,holder,routes} = context(indexed,frame);
      if (!holder) continue;
      const transition = frame.time<=5 && frame.transitionId===clip.frames[0].transitionId;
      if (scenario==='defense' && frame.owner===1) {
        const presser = own.find(p=>p.task==='press'||p.task==='counterPress');
        const paired = type => presser && own.find(p=>p.task===type && p.partners.includes(presser.key));
        const screen = paired('screen'), cover = paired('pressCover');
        const outlet = screen && opponents.find(p=>p.key===screen.opponent);
        record('press',[Boolean(presser && boardDistance(presser,holder)<=8),
          Boolean(outlet && laneDistance(screen,holder,outlet)<=4), Boolean(cover && cover.y>presser.y && boardDistance(cover,presser)<=22)]);
      }
      const behind = own.filter(p=>p.key!==holder.key && p.y>=holder.y+3);
      const central = behind.filter(p=>Math.abs(p.x-50)<=24);
      if (scenario==='loss' && frame.owner===1 && transition) {
        record('protect',[null,null,central.length>=2 && own.some(p=>boardDistance(p,holder)<=12)]);
      }
      if (frame.owner!==0) continue;
      const clear = routes.filter(r=>r.open && r.distance<=36 && r.distance>=2);
      const short = clear.filter(r=>r.distance<=22);
      const forward = clear.filter(r=>r.advance>=6);
      if (scenario==='build') {
        const bearings = short.map(({p})=>Math.atan2((p.y-holder.y)*1.05,(p.x-holder.x)*.68));
        const spread = bearings.some((a,i)=>bearings.slice(i+1).some(b=>Math.cos(a-b)<=Math.cos(Math.PI/6)));
        record('build',[short.length>0, spread, short.some(r=>r.advance<=2 && Math.abs(r.p.x-holder.x)*.68>=4)]);
      }
      if (scenario==='attack'||scenario==='left') {
        const breaking = forward.filter(({p})=>opponents.some(q=>q.y<holder.y && q.y>p.y && laneDistance(q,holder,p)<=10));
        const backLine = opponents.map(q=>q.y).sort((a,b)=>a-b)[1];
        record('depth',[forward.length>0, breaking.length>0, breaking.some(({p})=>p.target.y<p.y-3 || Math.abs(p.y-backLine)<=4)]);
        record('protect',[behind.length>=3,central.some(p=>p.y<78 && central.some(q=>q.key!==p.key && q.y>=p.y+6) && (p.y-holder.y)*1.05<=22),null]);
        if (Math.abs(holder.x-50)>=21) {
          const sameSide = p=>(p.x-50)*(holder.x-50)>0;
          const partner = short.some(r=>sameSide(r.p));
          const overlap = own.some(p=>p.task==='overlap' && sameSide(p) && boardDistance(p,holder)<=26);
          record('wide',[partner, partner && overlap, clear.some(({p})=>p.y<=22 && Math.abs(p.x-50)<=27)]);
        }
      }
      if (scenario==='gain' && transition) {
        record('counter',[forward.length>0,forward.some(({p})=>p.task==='outlet'||p.target.y<p.y-3),
          forward.some(({p})=>own.some(q=>q.key!==p.key && q.key!==holder.key && q.y<holder.y && boardDistance(p,q)<=18))]);
      }
    }
    for (const [id, rows] of readings) {
      const axis=axes[id];
      rows.forEach((row,i)=>{
        if (row.samples<3) return;
        const c=axis.criteria[i];
        c.hits+=row.hits;
        c.samples+=row.samples;
        c.trials.push({name,...row});
      });
      const outcomeEligible = id==='protect' ? scenario==='loss' : true;
      if (outcomeEligible && clip.events) {
        const time=observedOutcome(id,clip.events);
        axis.outcome.trials++;
        if (time!=null) {
          axis.outcome.hits++;
          axis.outcome.example ??= {name,time};
        }
      }
    }
  }
  return Object.values(axes).map(axis=>{
    const coverage=Math.min(...axis.criteria.map(c=>c.trials.length));
    let largestSpread=0;
    const rates=axis.criteria.map(c=>{
      const ratios=c.trials.map(t=>t.hits/t.samples);
      if (!ratios.length) {
        c.percent=null;
        return 0;
      }
      largestSpread=Math.max(largestSpread,Math.max(...ratios)-Math.min(...ratios));
      const mean=ratios.reduce((a,b)=>a+b,0)/ratios.length;
      c.percent=Math.round(mean*100);
      return mean;
    });
    const value=coverage<2 ? null : Math.round(100*rates.reduce((a,b)=>a+b,0)/rates.length);
    const maturity = coverage<2 ? '待观察' : coverage<3 ? '初步观察' : largestSpread>0.35 ? '随场景变化' : '多场景一致';
    return {...axis,coverage,maturity,value};
  });
}
