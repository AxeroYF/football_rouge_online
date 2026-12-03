import {encodeFrames,STREAM_FORMAT} from '../../v4-stream/codec.js';
import {INITIAL_CURSOR} from '../../v4-stream/publisher.js';
import {matchEventVisible} from '../../match-tactics-privacy.js';
import {publicEvent,publicFrame} from './match-metrics.js';
import {DEFAULT_MODEL,validateModel} from './shot-xg.js';

// The recorder belongs to one reserved match. Only presentation history
// drains. Frame sampling still needs the last raw frame on the next step.
export function createReserveBroadcast(match,{matchId,model=DEFAULT_MODEL}={}) {
  if (!match?.recording || !match.state?.version?.startsWith('5.') || !matchId) throw new Error('需要正在录制的 V5 实验比赛与比赛 ID');
  validateModel(model);
  let cursor={...INITIAL_CURSOR},base=null,complete=false,busy=false,pending=null;
  function prepare() {
    const frames=base?match.frames.slice(1):match.frames.slice();
    if (!frames.length) return null;
    if(base && base!==match.frames[0] || frames.length>4096) throw new Error('回放录制缓冲失去连续性');
    let through=base?.time??-Infinity;
    for(const f of frames){if(!Number.isFinite(f.time) || f.time<through) throw new Error('回放帧时间倒退');through=f.time;}
    const events=[];
    for(const e of match.events) {
      if(e.time>through) break;
      if(e.id!==cursor.event+events.length+1) throw new Error('回放事件出现缺口');
      events.push(e);
    }
    const last=frames.at(-1),finished=last.phase==='finished';
    if(finished && events.length!==match.events.length) throw new Error('完赛帧遗漏事件');
    const to={frame:cursor.frame+frames.length,event:cursor.event+events.length};
    return {frames,events,last,finished,to,through};
  }
  return {
    get cursor(){return {...cursor};},
    async flush(deliver) {
      if (busy) throw new Error('已有回放批次正在提交');
      if (complete) return false;
      pending??=prepare();
      if(!pending) return false;
      const {frames,events,last,finished,to,through}=pending;
      busy=true;
      try {
        for(const ownerSide of [null,0,1]) {
          const source=base?[base,...frames]:frames;
          const packet={format:STREAM_FORMAT,engineVersion:match.state.version,matchId,ownerSide,
            from:{...cursor},to:{...to},through,publishedThrough:through,hasBase:Boolean(base),complete:finished,
            frames:encodeFrames(source.map(f=>publicFrame(f,ownerSide))),
            events:events.filter(e=>matchEventVisible(e,ownerSide)).map(e=>publicEvent(e,ownerSide,model)).filter(Boolean)};
          await deliver(packet);
        }
        // Another step may have appended frames/events while the callback was
        // writing. Remove only the prefix acknowledged by all three views.
        match.frames.splice(0,(base?1:0)+frames.length-1);
        match.events.splice(0,events.length);
        base=last;cursor=to;complete=finished;pending=null;
        return true;
      } finally {busy=false;}
    },
  };
}
