const point = (index, radius) => {
  const angle = index * Math.PI / 3 - Math.PI / 2;
  return [150 + radius*Math.cos(angle), 88 + radius*Math.sin(angle)].map(n=>Number(n.toFixed(2)));
};
const polygon = values => values.map((value,i)=>point(i,52*value/100).join(',')).join(' ');

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));

export function tacticalRadarMarkup(planLabel, axes, error) {
  const title = `<figcaption>球队战术特征 <small>${escapeHtml(planLabel)}</small></figcaption>`;
  if (!axes) return `<figure class="squad-tactical-radar">${title}<div class="team-radar-plot"><div class="radar-update" role="status">${error ? '暂时无法评估当前阵容。 <button type="button" data-radar-retry>重试</button>' : '正在观察战术配合…'}</div></div></figure>`;
  const rings = [25,50,75,100].map(n=>`<polygon points="${polygon(axes.map(()=>n))}"/>`).join('');
  const spokes = axes.map((a,i)=>`<path d="M150 88 L${point(i,52).join(' ')}"/>`).join('');
  const values = axes.map(a=>a.value);
  const dots = axes.map((a,i)=>{
    if (a.value==null) return '';
    const [x,y]=point(i,52*a.value/100);
    const j=(i+1)%axes.length;
    const line=values[j]==null?'':`<path d="M${x} ${y} L${point(j,52*values[j]/100).join(' ')}" fill="none" stroke="currentColor"/>`;
    return line+`<g data-radar-point="${a.id}" class="radar-point"><circle cx="${x}" cy="${y}" r="7" fill="transparent"/><circle cx="${x}" cy="${y}" r="2.5" fill="currentColor"/></g>`;
  }).join('');
  const buttons=axes.map((a,i)=>{
    const [x,y]=point(i,72);
    return `<button type="button" class="radar-axis axis-${i}" style="left:${x/3}%;top:${y/1.76}%" data-radar-axis="${escapeHtml(a.id)}">${escapeHtml(a.label)} <b>${escapeHtml(a.value??'—')}</b></button>`;
  }).join('');
  return `<figure class="squad-tactical-radar">${title}<div class="team-radar-plot"><svg viewBox="0 0 300 176" aria-hidden="true"><g class="radar-grid">${rings}${spokes}</g>${values.every(v=>v!=null)?`<polygon class="radar-values" points="${polygon(values)}"/>`:''}${dots}</svg>${buttons}</div>
  </figure>`;
}

export function radarEvidenceMarkup(axis, planLabel) {
  const rows = axis.criteria.map(c => `<div class="lmt-stat"><span>${escapeHtml(c.label)}</span><b>${c.percent==null?'—':c.percent+'%'} · ${c.trials.length} 组</b></div>`).join('');
  const result = axis.outcome;
  const example = result.example ? `（如${escapeHtml(result.example.name)}，第 ${Number(result.example.time.toFixed(1))} 秒）` : '';
  const corroboration = result.trials ? `<div class="lmt-id"><small>回合结果 · 另行观察</small><div>${escapeHtml(result.label)}：${result.hits} / ${result.trials} 组${example}</div></div>` : '';
  return `<div class="lmt-card"><div class="lmt-id"><div class="lmt-name-row"><b>${escapeHtml(axis.label)}</b><span class="lmt-status">${axis.value==null?'待观察':axis.value+' / 100'}</span></div>
    <small>${escapeHtml(planLabel)} · ${escapeHtml(axis.description)}</small></div>
    <div class="lmt-id"><small>评分依据 · 各场景平均符合率</small><div class="radar-evidence-rows">${rows}</div></div>
    <div class="lmt-id"><b>证据成熟度 · ${escapeHtml(axis.maturity)}</b><small>每项至少覆盖 ${axis.coverage} 组标准陪练场景。${axis.maturity==='随场景变化'?'同一指标在不同场景的符合率相差超过 35 个百分点。':''}</small></div>
    ${corroboration}<div class="lmt-traits"><div class="lmt-trait"><span>每组至少观察 3 个时点，每项满 2 组才评分。各组等权，三项取平均。</span></div></div></div>`;
}
