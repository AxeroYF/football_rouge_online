const SWISS_ROUNDS = 5;
const groupNames = {'2-0':'晋级战', '2-1':'晋级战', '1-1':'胶着组', '0-2':'生死战', '1-2':'生死战', '2-2':'决胜战'};

// Build the draw groups from results available before each round, even when viewing an old draw.
function roundHistory(cup) {
  const history = new Map((cup.standings ?? []).map(team => [team.id, []]));
  const drawWins = new Map();
  const groups = new Map();
  for (const round of (cup.swissRounds ?? [])) {
    const buckets = new Map();
    for (const f of round.fixtures) {
      const homeHistory = history.get(f.homeId);
      const wins = drawWins.get(f.homeId) ?? 0;
      const record = wins + '-' + (homeHistory.length - wins);
      if (!buckets.has(record)) buckets.set(record, []);
      buckets.get(record).push(f);
      if (!f.score || f.status !== 'complete') continue;
      for (const [id, opponent] of [[f.homeId,f.awayName],[f.awayId,f.homeName]]) {
        const won = f.winnerId === id;
        history.get(id).push({won, opponent, round:round.number});
        // In a double forfeit both records show a loss. The home draw slot advances administratively.
        if (won || (!f.winnerId && id === f.homeId)) drawWins.set(id,(drawWins.get(id) ?? 0) + 1);
      }
    }
    groups.set(round.number, [...buckets].sort(([a],[b]) => Number(b[0]) - Number(a[0])));
  }
  return {history, groups};
}

function fixtureCard(f, teamName, escape) {
  const score = f.score ? f.score.join('–') : 'VS';
  const canOpen = f.status === 'complete' && Boolean(f.matchId);
  const center = `<span class="swiss-score"><b>${score}</b>${f.penalties ? `<small>点球 ${f.penalties.join('-')}</small>` : ''}${canOpen ? '<small class="cup-report-link">查看战报</small>' : ''}</span>`;
  const body = `<span class="swiss-home">${teamName(f.homeId,f.homeName)}</span>${center}<span class="swiss-away">${teamName(f.awayId,f.awayName)}</span>`;
  if (!canOpen) return `<div class="swiss-match">${body}</div>`;
  return `<button type="button" class="swiss-match" data-league-match-detail="${escape(f.matchId)}" title="查看战报" aria-label="${escape(f.homeName)} 对 ${escape(f.awayName)}，${score}${f.penalties ? '，点球 '+f.penalties.join('-') : ''}，查看战报">${body}</button>`;
}

export function swissGroupMarkup(cup, ownTeamId, teamName, escape, timeText, selectedRound) {
  const {history, groups} = roundHistory(cup);
  const current = cup.swissRounds?.at(-1)?.number ?? 1;
  const active = selectedRound ?? current;
  const tabs = [], panels = [];
  for (let index = 0; index < SWISS_ROUNDS; index++) {
    const number = index + 1, round = cup.swissRounds?.find(r => r.number === number);
    const clock = cup.swissSchedule?.[index];
    const status = ({complete:'已结束', running:'进行中', pending:'已抽签'})[clock?.status ?? round?.status] ?? '待抽签';
    const kickoff = clock?.kickoff ? (clock.estimated ? '预计 ' : '') + timeText(clock.kickoff,false) : '时间待定';
    tabs.push(`<button type="button" role="tab" id="swiss-tab-${number}" aria-controls="swiss-panel-${number}" title="${status}" aria-selected="${active===number}" tabindex="${active===number?0:-1}" data-swiss-round="${number}"><b>第 ${number} 轮</b><small>${kickoff}</small></button>`);
    const contents = (groups.get(number) ?? []).map(([record, fixtures]) =>
      `<section class="swiss-group">${number===1?'':`<h4>${record} ${groupNames[record] ?? '战绩组'}</h4>`}<div class="swiss-fixtures">${fixtures.map(f=>fixtureCard(f,teamName,escape)).join('')}</div></section>`
    ).join('');
    panels.push(`<div role="tabpanel" id="swiss-panel-${number}" aria-labelledby="swiss-tab-${number}" ${active===number?'':'hidden'}>${contents || `<p class="swiss-empty">${number===1?'等待首轮抽签。':'第 '+(number-1)+' 轮全部结束后，按战绩重新抽签。'}</p>`}</div>`);
  }
  const records = new Map();
  const rows = (cup.standings ?? []).map(t=>{
    const record = t.won+'-'+t.lost;
    records.set(record,(records.get(record) ?? 0)+1);
    const own = t.id===ownTeamId;
    const status = t.status==='eliminated'?'已淘汰':t.swissSeed?`已晋级 · #${t.swissSeed}`:t.status==='qualified'?'已晋级 · 待定种子':'进行中';
    const games = history.get(t.id);
    const form = games.map(g=>{
      const label = escape(`第 ${g.round} 轮 · ${g.won?'胜':'负'} · ${g.opponent}`);
      return `<span class="swiss-result ${g.won?'win':'loss'}" title="${label}" aria-label="${label}">${g.won?'W':'L'}</span>`;
    }).join('');
    const difference=t.goalsFor-t.goalsAgainst;
    const line = t.rank===9 ? '<tr class="swiss-cut"><td colspan="6"><span>8 强晋级线</span></td></tr>' : '';
    return line+`<tr data-status="${escape(t.status)}" aria-label="${own?'我的球队，':''}${escape(t.name)}，${status}" class="swiss-standing${own?' is-own':''}"><td>${t.rank}</td><td><button type="button" class="swiss-club league-team-link" data-league-team-detail="${escape(t.id)}" aria-label="查看${escape(t.name)}的球队主页">${teamName(t.id,t.name)}</button></td><td><b>${record}</b></td><td>${t.goalsFor}/${t.goalsAgainst}</td><td>${difference>0?'+':''}${difference}</td><td><span class="swiss-form">${form || '—'}</span></td></tr>`;
  }).join('');
  const buckets = [...records].sort(([a],[b])=>Number(b[0])-Number(a[0]) || Number(a[2])-Number(b[2])).map(([record,n])=>`<span><b>${record}</b> · ${n} 队</span>`).join('');
  return `<section class="cup-swiss-panel"><header class="swiss-heading"><h2>球队积分榜</h2><div class="swiss-key"><span>已晋级</span><span>已淘汰</span></div>
    <details class="swiss-rules"><summary>排名规则</summary><p>三胜晋级，三败淘汰。种子依次按 3-0、3-1、3-2 分档。同档按当轮结束时的对手平均胜率、净胜球、进球数和初始签位排序。</p></details></header>
    <div class="swiss-table-scroll" tabindex="0" role="region" aria-label="瑞士轮积分表，可横向滚动"><table class="league-table swiss-table"><thead><tr>${['排名','球队','胜-负','进/失球','净胜球','交手记录'].map(x=>`<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
    <header class="swiss-heading swiss-fixtures-heading"><h3>轮次对阵</h3>${records.size>1?`<div class="swiss-buckets" aria-label="当前战绩分布">${buckets}</div>`:''}</header>
    <div class="swiss-tabs" role="tablist" aria-label="瑞士轮对阵">${tabs.join('')}</div>${panels.join('')}</section>`;
}
