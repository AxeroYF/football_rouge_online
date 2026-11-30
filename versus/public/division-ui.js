import {SWISS_CUP_FORMAT,QUARTER_SEEDS} from './swiss-cup.js';
export function divisionStandingsMarkup(league, rows, escape) {
  const format=league.competitionFormat??{};
  const movement=format.movements?.at(-1),names=ids=>(ids??[]).map(id=>escape(league.teams.find(t=>t.id===id)?.name??id)).join('、');
  const board=division=>{
    const teams=league.teams.filter(t=>t.division===division);
    return `<section class="league-panel standings-panel division-panel division-${division}" data-division="${division}"><header><h2>${division==='B'?'黄冠联赛':'黄超联赛'}</h2><span class="division-zone-label ${division==='A'?'relegation':'promotion'}">${division==='A'?'7–8 名降级':'1–2 名升级'}</span></header><div class="league-table-wrap"><table class="league-table"><thead><tr><th>#</th><th>球队</th><th>赛</th><th>胜</th><th>平</th><th>负</th><th>进失</th><th>净胜</th><th>分</th></tr></thead><tbody>${rows(teams)}</tbody></table></div></section>`;
  };
  const tables=format.pendingMigration?`<p class="division-migration">当前比赛结束后切换黄超/黄冠双级联赛</p><section class="league-panel standings-panel"><table class="league-table"><thead><tr><th>#</th><th>球队</th><th>赛</th><th>胜</th><th>平</th><th>负</th><th>进失</th><th>净胜</th><th>分</th></tr></thead><tbody>${rows(league.teams)}</tbody></table></section>`:`<div class="division-boards">${board('A')}${board('B')}</div>`;
  return `<section class="home-panel home-standing"><header><h2>联赛积分榜</h2></header>${tables}${movement?`<details class="division-movement"><summary>上季升降级</summary><p>升级：${names(movement.promoted)}</p><p>降级：${names(movement.relegated)}</p></details>`:''}</section>`;
}

export function knockoutCupMarkup(league,escape,teamName,timeText,view=null) {
  const cup=league.cup??{};
  const knockout=cup.knockout??{};
  const ownTeamId=league.ownTeam?.id??null;
  const swiss=cup.format===SWISS_CUP_FORMAT || cup.status==='waiting';
  if (!view || view==='swiss' && !swiss) view=swiss && ['waiting','swiss'].includes(cup.stage)?'swiss':'tree';
  const stages=[
    ...(!swiss ? [['roundOf16','十六强',8]] : []),
    ['quarterfinals','八强',4],
    ['semifinals','半决赛',2],
    ['final','决赛',1],
  ];
  const stageLabelMap=Object.fromEntries(stages.map(([k,v])=>[k,v]));

  // Normalize a tie into [teamA, teamB] with per-team leg goals & aggregate
  const analyzeTie=(tie,stage)=>{
    if(!tie) return null;
    const legs=Array.isArray(tie.legs)?tie.legs:[];
    const leg1=legs.find(l=>l.number===1)??legs[0]??null;
    const leg2=stage==='final'?null:(legs.find(l=>l.number===2)??legs[1]??null);
    const t0=tie.teams?.[0]??(leg1?{id:leg1.homeId,name:leg1.homeName}:null);
    const t1=tie.teams?.[1]??(leg1?{id:leg1.awayId,name:leg1.awayName}:null);
    if(!t0||!t1) return null;

    const goalsFor=(leg,teamId,fallbackIndex)=>{
      if(!leg?.score) return null;
      if(leg.homeId&&leg.homeId===teamId) return Number(leg.score[0]);
      if(leg.awayId&&leg.awayId===teamId) return Number(leg.score[1]);
      return Number(leg.score[fallbackIndex]);
    };

    const a1=goalsFor(leg1,t0.id,0);
    const b1=goalsFor(leg1,t1.id,1);
    const a2=stage==='final'?null:goalsFor(leg2,t0.id,1);
    const b2=stage==='final'?null:goalsFor(leg2,t1.id,0);
    const played=a1!=null||a2!=null;
    const aggA=played?(Number(a1??0)+Number(a2??0)):null;
    const aggB=played?(Number(b1??0)+Number(b2??0)):null;

    // Extract penalty shootout aligned to [t0, t1]
    const penLeg=[leg2,leg1].find(l=>Array.isArray(l?.penalties)&&l.penalties.length===2)??null;
    let penA=null,penB=null;
    if(penLeg){
      if(penLeg.homeId===t0.id){ penA=penLeg.penalties[0]; penB=penLeg.penalties[1]; }
      else if(penLeg.awayId===t0.id){ penA=penLeg.penalties[1]; penB=penLeg.penalties[0]; }
      else { penA=penLeg.penalties[0]; penB=penLeg.penalties[1]; }
    }

    const winnerId=tie.winnerId??null;
    const winner=winnerId?(t0.id===winnerId?t0:t1.id===winnerId?t1:(tie.teams?.find(t=>t.id===winnerId)??null)):null;
    const isOwn=Boolean(ownTeamId&&(t0.id===ownTeamId||t1.id===ownTeamId));

    return {
      tie, stage, leg1, leg2, t0, t1,
      a1, b1, a2, b2, aggA, aggB,
      penA, penB, hasPen:penA!=null&&penB!=null,
      played, winnerId, winner, isOwn,
    };
  };

  // Detect player's own club status in the cup for the hero summary
  const ownStatusText=()=>{
    if(!ownTeamId) return '';
    if(cup.championId&&cup.championId===ownTeamId) return '我队已夺得冠军杯';
    for(let s=stages.length-1;s>=0;s--){
      const [key,label]=stages[s];
      const list=knockout[key]??[];
      const match=list.find(t=>t?.teams?.some(tm=>tm.id===ownTeamId));
      if(!match) continue;
      if(match.winnerId===ownTeamId){
        return key==='final'?'我队已夺得冠军杯':`我队已晋级${stages[s+1]?.[1]??'下一轮'}`;
      }
      if(match.winnerId&&match.winnerId!==ownTeamId){
        return `我队止步${label}`;
      }
      return `我队正在征战${label}`;
    }
    return '';
  };

  // Compact two-row bracket card for symmetric tree
  const treeCardMarkup=(tie,stage,slotNumber)=>{
    const isFinal=stage==='final';
    const info=analyzeTie(tie,stage);
    if(!info){
      return `<article class="ko-card is-pending ${isFinal?'is-final':''}" data-ko-slot="${slotNumber}">
        <header class="ko-card-head">
          <span class="ko-slot">${isFinal?'决赛 · 单场决胜':`#${slotNumber}`}</span>
          ${isFinal?'<span class="ko-col-lbl">比分</span>':'<span class="ko-col-lbl">首</span><span class="ko-col-lbl">次</span><span class="ko-col-lbl">总</span>'}
        </header>
        <div class="ko-pending-body">
          ${(swiss && stage==='quarterfinals' ? QUARTER_SEEDS[slotNumber-1].slice().reverse() : [null,null]).map(seed=>{
            const locked=seed && cup.standings?.find(row=>row.swissSeed===seed);
            return `<span class="ko-pending-row"><i></i><em>${seed?`#${seed} · `:''}${locked?escape(locked.name):'待定'}</em></span>`;
          }).join('')}
        </div>
      </article>`;
    }

    const {leg1,leg2,t0,t1,a1,b1,a2,b2,aggA,aggB,penA,penB,hasPen,played,winnerId,isOwn}=info;
    const l1Id=leg1?.matchId?escape(leg1.matchId):'';
    const l2Id=leg2?.matchId?escape(leg2.matchId):'';

    const scoreCell=(val,matchId,title)=>{
      const text=val!=null?String(val):'–';
      if(matchId){
        return `<button type="button" class="ko-score-btn" data-league-match-detail="${matchId}" title="${title}">${text}</button>`;
      }
      return `<span class="ko-score-empty">${text}</span>`;
    };

    const rowMarkup=(team,s1,s2,agg,penVal)=>{
      const isWinner=Boolean(winnerId&&winnerId===team.id);
      const isLoser=Boolean(winnerId&&winnerId!==team.id);
      const isOwnRow=Boolean(ownTeamId&&team.id===ownTeamId);
      const rowCls=`ko-team-row${isWinner?' is-winner':''}${isLoser?' is-loser':''}${isOwnRow?' is-own':''}`;
      const aggText=agg!=null?String(agg):'–';
      const penBadge=hasPen&&penVal!=null?`<sup class="ko-pen-sup" title="点球大战">${penVal}</sup>`:'';
      if(isFinal){
        return `<div class="${rowCls}">
          <div class="ko-team-cell">${teamName(team.id,team.name)}${isOwnRow?'<em class="ko-own-tag">我队</em>':''}</div>
          ${l1Id
            ?`<button type="button" class="ko-agg-cell is-clickable" data-league-match-detail="${l1Id}" title="查看决赛详情">${aggText}${penBadge}</button>`
            :`<span class="ko-agg-cell">${aggText}${penBadge}</span>`}
        </div>`;
      }
      return `<div class="${rowCls}">
        <div class="ko-team-cell">${teamName(team.id,team.name)}${isOwnRow?'<em class="ko-own-tag">我队</em>':''}</div>
        ${scoreCell(s1,l1Id,'查看首回合比赛详情')}
        ${scoreCell(s2,l2Id,'查看次回合比赛详情')}
        <span class="ko-agg-cell">${aggText}${penBadge}</span>
      </div>`;
    };

    const headCols=isFinal
      ?`<span class="ko-col-lbl">比分</span>`
      :`${l1Id?`<button type="button" class="ko-col-btn" data-league-match-detail="${l1Id}" title="查看首回合详情">首</button>`:'<span class="ko-col-lbl">首</span>'}
        ${l2Id?`<button type="button" class="ko-col-btn" data-league-match-detail="${l2Id}" title="查看次回合详情">次</button>`:'<span class="ko-col-lbl">次</span>'}
        <span class="ko-col-lbl is-agg">总</span>`;

    const penNote=hasPen?`<em class="ko-pen-pill">点 ${penA}:${penB}</em>`:'';

    return `<article class="ko-card${winnerId?' is-complete':''}${played&&!winnerId?' is-live':''}${isOwn?' is-own-tie':''}${isFinal?' is-final':''}" data-ko-slot="${slotNumber}">
      <header class="ko-card-head">
        <span class="ko-slot">${isFinal?'决赛 · 单场决胜':`#${slotNumber}`}${penNote}</span>
        ${headCols}
      </header>
      <div class="ko-card-body">
        ${rowMarkup(t0,a1,a2,aggA,penA)}
        ${rowMarkup(t1,b1,b2,aggB,penB)}
      </div>
    </article>`;
  };

  // Build symmetric left & right half trees
  const r16=knockout.roundOf16??[];
  const qf=knockout.quarterfinals??[];
  const sf=knockout.semifinals??[];
  const fin=knockout.final?.[0]??null;

  const pairBlock=(cardTop,cardBottom,topDone,botDone)=>`<div class="ko-pair${topDone?' is-top-done':''}${botDone?' is-bot-done':''}">
    <div class="ko-slot-wrap">${cardTop}</div>
    <div class="ko-slot-wrap">${cardBottom}</div>
  </div>`;

  const leftR16=`<div class="ko-col ko-col-r16 is-left">
    <h3 class="ko-col-title"><span>十六强</span><small>两回合</small></h3>
    <div class="ko-col-tracks">
      ${pairBlock(treeCardMarkup(r16[0],'roundOf16',1),treeCardMarkup(r16[1],'roundOf16',2),Boolean(r16[0]?.winnerId),Boolean(r16[1]?.winnerId))}
      ${pairBlock(treeCardMarkup(r16[2],'roundOf16',3),treeCardMarkup(r16[3],'roundOf16',4),Boolean(r16[2]?.winnerId),Boolean(r16[3]?.winnerId))}
    </div>
  </div>`;

  const leftQf=`<div class="ko-col ko-col-qf is-left">
    <h3 class="ko-col-title"><span>八强</span><small>两回合</small></h3>
    <div class="ko-col-tracks">
      ${pairBlock(treeCardMarkup(qf[0],'quarterfinals',1),treeCardMarkup(qf[1],'quarterfinals',2),Boolean(qf[0]?.winnerId),Boolean(qf[1]?.winnerId))}
    </div>
  </div>`;

  const leftSf=`<div class="ko-col ko-col-sf is-left">
    <h3 class="ko-col-title"><span>半决赛</span><small>两回合</small></h3>
    <div class="ko-col-tracks">
      <div class="ko-single${sf[0]?.winnerId?' is-done':''}">${treeCardMarkup(sf[0],'semifinals',1)}</div>
    </div>
  </div>`;

  const rightSf=`<div class="ko-col ko-col-sf is-right">
    <h3 class="ko-col-title"><span>半决赛</span><small>两回合</small></h3>
    <div class="ko-col-tracks">
      <div class="ko-single${sf[1]?.winnerId?' is-done':''}">${treeCardMarkup(sf[1],'semifinals',2)}</div>
    </div>
  </div>`;

  const rightQf=`<div class="ko-col ko-col-qf is-right">
    <h3 class="ko-col-title"><span>八强</span><small>两回合</small></h3>
    <div class="ko-col-tracks">
      ${pairBlock(treeCardMarkup(qf[2],'quarterfinals',3),treeCardMarkup(qf[3],'quarterfinals',4),Boolean(qf[2]?.winnerId),Boolean(qf[3]?.winnerId))}
    </div>
  </div>`;

  const rightR16=`<div class="ko-col ko-col-r16 is-right">
    <h3 class="ko-col-title"><span>十六强</span><small>两回合</small></h3>
    <div class="ko-col-tracks">
      ${pairBlock(treeCardMarkup(r16[4],'roundOf16',5),treeCardMarkup(r16[5],'roundOf16',6),Boolean(r16[4]?.winnerId),Boolean(r16[5]?.winnerId))}
      ${pairBlock(treeCardMarkup(r16[6],'roundOf16',7),treeCardMarkup(r16[7],'roundOf16',8),Boolean(r16[6]?.winnerId),Boolean(r16[7]?.winnerId))}
    </div>
  </div>`;

  const centerFinal=`<div class="ko-col ko-col-final">
    <div class="ko-trophy-stage">
      <div class="ko-trophy-glow" aria-hidden="true"></div>
      <img class="ko-trophy-img" src="/versus/assets/cup-trophy.png" alt="冠军杯奖杯" loading="eager" decoding="async" />
      <span class="ko-trophy-eyebrow">CHAMPIONS CUP FINAL</span>
    </div>
    <div class="ko-final-wrap">${treeCardMarkup(fin,'final',1)}</div>
    ${cup.championName?`<div class="ko-champion-banner"><small>本季冠军</small><b>${escape(cup.championName)}</b></div>`:`<div class="ko-final-hint">${cup.nextRoundAt?`下一轮：${timeText(cup.nextRoundAt)}`:'单场决胜 · 捧起大耳朵杯'}</div>`}
  </div>`;

  // Detailed Round-by-Round Schedule List View (great for mobile & leg-by-leg review)
  const roundListMarkup=stages.map(([stage,title,count])=>{
    const items=Array.from({length:count},(_,i)=>{
      const tie=knockout[stage]?.[i];
      const info=analyzeTie(tie,stage);
      if(!info){
        return `<article class="ko-round-card is-pending"><header><span>${title} #${i+1}</span><small>待定</small></header><p class="ko-round-empty">等待上一轮晋级球队产生</p></article>`;
      }
      const {t0,t1,aggA,aggB,hasPen,penA,penB,winner,isOwn,tie:rawTie}=info;
      const legRows=(rawTie.legs??[]).map(leg=>{
        const scoreText=leg.score?`${leg.score[0]} : ${leg.score[1]}`:'未开赛';
        const penText=leg.penalties?`<em class="ko-pen-pill">点 ${leg.penalties[0]}:${leg.penalties[1]}</em>`:'';
        const inner=`<small class="ko-leg-tag">${stage==='final'?'决赛':(leg.number===1?'首回合':'次回合')}</small>
          <span class="ko-leg-side is-home"><i class="ko-ha">主</i>${teamName(leg.homeId,leg.homeName)}</span>
          <b class="ko-leg-score">${scoreText}${penText}</b>
          <span class="ko-leg-side is-away">${teamName(leg.awayId,leg.awayName)}<i class="ko-ha">客</i></span>`;
        return leg.matchId
          ?`<button type="button" class="ko-round-leg is-clickable" data-league-match-detail="${escape(leg.matchId)}">${inner}</button>`
          :`<div class="ko-round-leg">${inner}</div>`;
      }).join('');
      return `<article class="ko-round-card${winner?' is-complete':''}${isOwn?' is-own-tie':''}">
        <header>
          <span>${title} #${i+1}${isOwn?'<em class="ko-own-tag">我队</em>':''}</span>
          ${stage!=='final'&&info.played?`<strong>总比分 ${escape(t0.name)} ${aggA} : ${aggB} ${escape(t1.name)}${hasPen?`（点 ${penA}:${penB}）`:''}</strong>`:''}
        </header>
        <div class="ko-round-legs">${legRows}</div>
        ${winner?`<footer>${stage==='final'?'冠军':'晋级'}：<b>${escape(winner.name)}</b></footer>`:''}
      </article>`;
    }).join('');
    return `<section class="ko-round-group" data-cup-stage="${stage}">
      <header><h3>${title}</h3><small>${stage==='final'?'单场决胜':'主客场两回合'}</small></header>
      <div class="ko-round-grid">${items}</div>
    </section>`;
  }).join('');

  const currentStageText=cup.stage==="swiss" ? `瑞士轮 · 第 ${cup.swissRounds.length} 轮` : stageLabelMap[cup.stage]??(cup.status==='completed'?'已完赛':'未开赛');
  const ownStatus=ownStatusText();

  const swissTable=swiss ? `<section class="cup-swiss-panel"><h2>瑞士轮小组赛</h2>
    <p>同战绩球队每轮重新抽签。常规时间战平直接点球。三胜晋级，三败淘汰。同档球队在该轮结束时按对手平均胜率、净胜球、进球数和初始签位锁定种子。</p>
    <div class="league-table-wrap"><table class="league-table"><thead><tr><th>排名</th><th>球队</th><th>胜–负</th><th>净胜球</th><th>状态</th></tr></thead><tbody>
    ${(cup.standings??[]).map(t=>`<tr class="${t.id===ownTeamId?'is-own':''}"><td>${t.rank}</td><td>${teamName(t.id,t.name)}</td><td>${t.won}–${t.lost}</td><td>${t.goalsFor-t.goalsAgainst}</td><td>${t.swissSeed?`已晋级 · #${t.swissSeed}`:t.status==='qualified'?'已晋级 · 待定种子':t.status==='eliminated'?'已淘汰':'进行中'}</td></tr>`).join('')}</tbody></table></div>
    ${(cup.swissRounds??[]).slice().reverse().map((r,i)=>`<details ${!i?'open':''}><summary>第 ${r.number} 轮对阵</summary>${r.fixtures.map(f=>`<p>${teamName(f.homeId,f.homeName)} <b>${f.score?f.score.join(' : '):'vs'}</b> ${teamName(f.awayId,f.awayName)} ${f.penalties?`（点球 ${f.penalties.join(' : ')}）`:''}${f.matchId?` <button type="button" class="button secondary" data-league-match-detail="${escape(f.matchId)}">战报</button>`:''}</p>`).join('')}</details>`).join('')}
    </section>` : '';
  return `<section class="knockout-page ko-page">
    ${swiss?`<input class="ko-view-radio" type="radio" name="yffm-cup-view" id="yffm-cup-view-swiss" aria-label="瑞士轮小组赛" ${view==='swiss'?'checked':''}>`:''}
    <input class="ko-view-radio" type="radio" name="yffm-cup-view" id="yffm-cup-view-tree" aria-label="对阵树" ${view==='tree'?'checked':''} />
    <input class="ko-view-radio" type="radio" name="yffm-cup-view" id="yffm-cup-view-rounds" aria-label="轮次赛程" ${view==='rounds'?'checked':''} />
    <header class="ko-hero">
      <div class="ko-hero-title">
        <div class="ko-hero-badges">
          <span class="ko-eyebrow">CHAMPIONS CUP</span>
          <span class="ko-stage-pill">${escape(currentStageText)}</span>
          ${ownStatus?`<span class="ko-own-status">${escape(ownStatus)}</span>`:''}
        </div>
        <h1>${cup.championName?`${escape(cup.championName)} · 冠军杯冠军`:'黄狗冠军杯'}</h1>
      </div>
      <div class="ko-hero-actions">
        ${cup.nextRoundAt?`<span class="ko-next-time"><small>下轮开赛</small><b>${timeText(cup.nextRoundAt)}</b></span>`:''}
        <div class="ko-view-switch" role="group" aria-label="冠军杯视图切换">
          ${swiss?'<label for="yffm-cup-view-swiss" class="ko-switch-btn ko-switch-swiss">瑞士轮小组赛</label>':''}
          <label for="yffm-cup-view-tree" class="ko-switch-btn ko-switch-tree">对阵树</label>
          <label for="yffm-cup-view-rounds" class="ko-switch-btn ko-switch-rounds">轮次赛程</label>
        </div>
      </div>
    </header>
    ${swissTable}
    <div class="ko-arena">
      <div class="ko-arena-bg" aria-hidden="true"></div>
      <div class="ko-arena-scrim" aria-hidden="true"></div>
      <div class="ko-tree-scroll">
        <div class="ko-bracket-symmetric${swiss?' ko-eight':''}">
          ${swiss?'':leftR16}${leftQf}${leftSf}${centerFinal}${rightSf}${rightQf}${swiss?'':rightR16}
        </div>
      </div>
      <div class="ko-rounds-view">
        ${roundListMarkup}
      </div>
    </div>
  </section>`;
}
