import {V2_PLAYER_DUTY_OPTIONS} from './v2-player-duty-options.js';

const modes={league:'联赛',cup:'杯赛',both:'双线'};
const styleReasons={possession:'优先通过中场短传接应推进',wingPlay:'拉开两侧宽度，为禁区提供传中',vertical:'优先向前输送，利用前锋无球跑动',counterAttack:'回收防线，夺球后迅速寻找前场接应'};

export function openLineupRecommendation({dialog,close,escape,request,apply,renderPitch}) {
  const overlay=dialog(`<header><h2>推荐阵容战术</h2><button class="icon-button" data-close-league-dialog aria-label="关闭">×</button></header>
    <div class="rec-modes" role="group" aria-label="推荐赛事">${Object.entries(modes).map(([key,name])=>`<button class="button secondary" type="button" data-rec-mode="${key}" aria-pressed="false">${name}推荐</button>`).join('')}</div>
    <div class="rec-content" aria-live="polite">请选择赛事，预览阵型、首发与打法。</div>
    <footer><button class="button secondary" data-close-league-dialog>取消</button><button class="button primary" data-rec-apply disabled>应用</button></footer>`,'lineup-recommend-dialog',{dismissOnBackdrop:false});
  const content=overlay.querySelector('.rec-content'),applyButton=overlay.querySelector('[data-rec-apply]');
  let mode,preview,serial=0,saving=false;
  const locks={league:[],cup:[]};
  function planCard(plan){
    const captain=plan.starters.find(p=>p.id===plan.captainId);
    const warnings=plan.starters.filter(p=>p.fitness<plan.fitnessThreshold).map(p=>escape(p.name));
    return `<article class="rec-card"><h3>${escape(plan.name)}</h3><p>${escape(plan.formation)} · 首发均评 ${plan.meanOverall} · 队长 ${escape(captain.name)}</p>
      <div class="rec-field" role="group" aria-label="${modes[plan.competition]}首发站位">${renderPitch(plan,locks[plan.competition])}</div>
      <p><b>开场</b>　${escape(plan.phaseLabels[0])}，${styleReasons[plan.tacticalPlans.opening.style]}。</p>
      <p><b>领先一球</b>　60 分钟后低位反击。<br><b>落后一球</b>　45 分钟后${escape(plan.phaseLabels[2])}。</p>
      ${plan.bonds.length?`<p>开场羁绊 · ${plan.bonds.map(escape).join('、')}</p>`:''}
      ${warnings.length?`<p>低于体能红线 ${plan.fitnessThreshold} · ${warnings.join('、')}</p>`:''}
      <details><summary>球员职责与体能</summary>${plan.starters.map(p=>`<div class="rec-duty"><span>${escape(p.name)}</span><span>${V2_PLAYER_DUTY_OPTIONS[p.duty]?.label??'门将'} · ${p.fitness}</span></div>`).join('')}</details>
      <p class="rec-target">${plan.previousName?'应用后替换「'+escape(plan.previousName)+'」':'应用后新建方案'}，并绑定${modes[plan.competition]}。</p></article>`;
  }
  async function generate(next, clickedPlayer){
    const id=++serial;mode=next;preview=null;applyButton.disabled=true;
    overlay.querySelectorAll('[data-rec-mode]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.recMode===mode)));
    const scrollTop=clickedPlayer ? content.scrollTop : 0;
    content.setAttribute('aria-busy','true');
    if(!clickedPlayer)content.textContent='正在按球员属性匹配阵型…';
    try {
      const result=await request(mode,locks);
      if(id!==serial||!overlay.isConnected)return;
      preview=result;
      const [a,b]=result.plans;
      const shared=b?a.starters.filter(p=>b.starters.some(q=>q.id===p.id)).map(p=>p.name):[];
      content.innerHTML=`<p>点选球员可锁定或解锁首发并重新推荐。${b?(shared.length?'双线共用 '+shared.map(escape).join('、')+'。':'两套首发共 22 人，无重复。'):''}</p><div class="rec-grid">${result.plans.map(planCard).join('')}</div>`;
      content.scrollTop=scrollTop;
      if(clickedPlayer)content.querySelector(`[data-rec-comp="${clickedPlayer.recComp}"][data-rec-player="${CSS.escape(clickedPlayer.recPlayer)}"]`)?.focus({preventScroll:true});
      applyButton.disabled=false;
    }catch(e){if(id===serial)content.textContent=e.message;}
    finally{if(id===serial)content.removeAttribute('aria-busy');}
  }
  overlay.addEventListener('click',async e=>{
    if(saving)return;
    const modeButton=e.target.closest('[data-rec-mode]');
    if(modeButton)return generate(modeButton.dataset.recMode);
    const player=e.target.closest('[data-rec-player]');
    if(player&&preview){
      const {recComp,recPlayer}=player.dataset;
      locks[recComp]=locks[recComp].includes(recPlayer)?locks[recComp].filter(id=>id!==recPlayer):[...locks[recComp],recPlayer];
      return generate(mode,{recComp,recPlayer});
    }
    if(e.target.closest('[data-rec-apply]')&&preview){
      saving=true;overlay.querySelectorAll('button').forEach(b=>b.disabled=true);
      try{await apply(mode,preview.signature,locks);if(overlay.isConnected)close();}
      catch(error){preview=null;content.textContent=error.message+'。可重新选择赛事生成预览。';}
      finally{saving=false;overlay.querySelectorAll('button').forEach(b=>b.disabled=false);applyButton.disabled=!preview;}
    }
  });
}
