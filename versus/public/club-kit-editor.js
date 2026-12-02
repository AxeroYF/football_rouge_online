import {clubKits, KIT_PARTS, KIT_PRESETS, PATTERNS, SWATCHES, numberInk} from './club-kits.js';

let draft = null;
const venues = {home:'主场', away:'客场'};
const copyKits = form => Object.fromEntries(Object.keys(venues).map(side =>
  [side, Object.fromEntries([...Object.keys(KIT_PARTS),'pattern'].map(part => [part, form.elements[side + '-' + part].value]))]));

function previewStyle(kit) {
  return '--shirt:' + kit.shirt + ';--accent-color:' + kit.accent + ';--shorts:' + kit.shorts + ';--socks:' + kit.socks + ';--ink:' + numberInk(kit.shirt);
}
function outfit(side, kit) {
  const title = venues[side];
  const fields = Object.entries(KIT_PARTS).map(([key,label]) =>
    `<label><input type="color" name="${side}-${key}" value="${kit[key]}" aria-label="${title}${label.endsWith('色')?label:label+'颜色'}"><span>${label}</span></label>`).join('');
  const selected = KIT_PRESETS.findIndex(p => p.pattern===kit.pattern && Object.keys(KIT_PARTS).every(key => p[key] === kit[key]));
  const options = [...new Set(KIT_PRESETS.map(p=>p.group))].map(group=>`<optgroup label="${group}">${KIT_PRESETS.map((p,i) => p.group===group ? `<option value="${i}" ${selected===i?'selected':''}>${p.name}</option>` : '').join('')}</optgroup>`).join('');
  const patterns = Object.entries(PATTERNS).map(([id,label])=>`<option value="${id}" ${id===kit.pattern?'selected':''}>${label}</option>`).join('');
  const swatches = SWATCHES.map(([name,color])=>`<label title="${name}" style="--swatch:${color}"><input type="radio" name="${side}-swatch" value="${color}" aria-label="${title}${name}" ${kit.shirt===color?'checked':''} data-kit-swatch></label>`).join('');
  return `<fieldset data-kit-side="${side}"><legend>${title}</legend>
    <div class="club-kit-design" data-pattern="${kit.pattern}" style="${previewStyle(kit)}" role="img" aria-label="${title}球衣预览">
      <span class="kit-shirt"><b>10</b></span><span class="kit-shorts"></span><span class="kit-socks"></span>
    </div><label class="kit-preset">配色方案<select data-kit-preset aria-label="${title}配色方案"><option value="" ${selected===-1?'selected':''}>自定义</option>${options}</select></label>
    <label class="kit-preset">上衣样式<select name="${side}-pattern" aria-label="${title}上衣样式">${patterns}</select></label>
    <div class="kit-parts">${fields}</div>
    <details class="kit-palette"><summary>常用色板 · ${SWATCHES.length} 色</summary>
      <label class="kit-preset">应用到<select aria-label="${title}色板部位" data-kit-part>${Object.entries(KIT_PARTS).map(([key,label])=>`<option value="${key}">${label}</option>`).join('')}</select></label>
      <div class="kit-swatches">${swatches}</div></details></fieldset>`;
}

export function clubKitEditor(teamId, stored) {
  const kits = draft?.teamId === teamId ? draft.kits : clubKits(stored);
  return `<section class="club-kit-manager"><h3>球衣管理</h3><form data-club-kit-form>
    ${outfit('home', kits.home)}${outfit('away', kits.away)}
    <p>两队上衣颜色相近时，客队优先换穿另一套球衣。</p>
    <button type="submit" class="button primary">保存球衣配色</button></form></section>`;
}

export function editClubKit(target, teamId) {
  const panel = target.closest('[data-kit-side]');
  if (!panel) return;
  const form = panel.closest('form'), side = panel.dataset.kitSide;
  const preset = panel.querySelector('[data-kit-preset]');
  const paletteTarget=form.elements[side+'-'+panel.querySelector('[data-kit-part]').value];
  const syncSwatches=()=>panel.querySelectorAll('[data-kit-swatch]').forEach(input=>input.checked=input.value===paletteTarget.value);
  if(target.matches('[data-kit-part]')){
    syncSwatches();
    return;
  }
  if(target.matches('[data-kit-swatch]')){
    paletteTarget.value=target.value;
  }
  if (target === preset && preset.value !== '') {
    const colors = KIT_PRESETS[Number(preset.value)];
    for (const key of [...Object.keys(KIT_PARTS),'pattern']) form.elements[side + '-' + key].value = colors[key];
  } else if (target !== preset) preset.value = '';
  const kits = copyKits(form);
  syncSwatches();
  draft = {teamId, kits};
  const preview=panel.querySelector('.club-kit-design');
  preview.style.cssText = previewStyle(kits[side]);
  preview.dataset.pattern = kits[side].pattern;
}

export function kitSaveRequest(form,teamId) {
  const kits = copyKits(form);
  return {kits, saved(){
    if(draft?.teamId === teamId && JSON.stringify(draft.kits) === JSON.stringify(kits)) draft = null;
  }};
}
