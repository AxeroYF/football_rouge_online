import {
  MENTALITIES, MENTALITY_VALUES, MENTALITY_DESCRIPTIONS, PRINCIPLE_GROUPS, PRINCIPLE_DESCRIPTIONS,
  TACTICAL_DIMENSION_LABELS, TACTICAL_PRINCIPLE_PRESETS, effectivePrinciples, isPrinciplesPlan, matchingPrinciplePreset,
} from "./tactical-principles.js";
import { IN_POSSESSION_DETAIL_OPTIONS, OUT_OF_POSSESSION_DETAIL_OPTIONS } from "./v2-tactical-profiles.js";
import {TACTICAL_FLOW_GROUPS,tacticalFlowFields} from "./tactical-flow.js";
import {EXECUTION_GROUPS,EXECUTION_SECTIONS,tacticalExecutionFields} from "./tactical-execution.js";

const escape = value => String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
const options = (choices, selected) => Object.entries(choices).map(([id, label]) => `<option value="${escape(id)}" ${id === selected ? "selected" : ""}>${escape(label)}</option>`).join("");

// Reuse the original controls and selectors, only arrange their presentation.
export function arrangeTacticalBoardToolbar(board) {
  const controls = board?.querySelector(".league-board-controls");
  const scheme = controls?.querySelector(".league-lineup-scheme-switcher");
  const toolbar = controls?.querySelector(".league-board-toolbar");
  const side = controls?.querySelector(".league-board-side");
  const auxiliaries = controls?.querySelector(".league-relationship-controls");
  if (!controls || !scheme || !toolbar || !side || !auxiliaries) return;
  const schemeRow = document.createElement("div");
  schemeRow.className = "tactics-board-scheme-row";
  schemeRow.append(scheme);
  const planRow = document.createElement("div");
  planRow.className = "tactics-board-plan-row";
  planRow.append(toolbar, side);
  const auxiliaryRow = document.createElement("div");
  auxiliaryRow.className = "league-board-tool-stack tactics-board-auxiliary-row";
  auxiliaryRow.append(auxiliaries);
  controls.replaceChildren(schemeRow, planRow, auxiliaryRow);
}

// Measure the real toolbar/banner instead of assuming a fixed browser chrome height.
export function createTacticalWorkspaceLayoutController() {
  let root = null;
  let observer = null;
  let frame = null;
  function resize() {
    frame = null;
    if (!root?.isConnected) return;
    const workspace = root.querySelector(".league-lineup-workspace");
    if (workspace && window.matchMedia("(min-width: 1051px)").matches) {
      const availableHeight = Math.max(360, window.innerHeight - (workspace.getBoundingClientRect().top + window.scrollY) - 16);
      const height = `${Math.floor(availableHeight)}px`;
      if (root.style.getPropertyValue("--tactics-workspace-height") !== height) root.style.setProperty("--tactics-workspace-height", height);
    } else root.style.removeProperty("--tactics-workspace-height");
    const board = root.querySelector(".league-board-panel");
    const heading = board?.querySelector(".league-board-heading");
    const pitch = board?.querySelector(":scope > .pitch");
    if (!board || !heading || !pitch) return;
    if (!window.matchMedia("(min-width: 1280px)").matches) {
      ["--tactics-fit-board-width", "--tactics-bench-columns", "--tactics-bench-width", "--tactics-bench-card-height"].forEach(name => root.style.removeProperty(name));
      root.classList.remove("tactics-compact-bench");
      return;
    }
    const style = getComputedStyle(board);
    const number = value => Number.parseFloat(value) || 0;
    const horizontal = number(style.paddingLeft) + number(style.paddingRight) + number(style.borderLeftWidth) + number(style.borderRightWidth);
    const vertical = number(style.paddingTop) + number(style.paddingBottom) + number(style.borderTopWidth) + number(style.borderBottomWidth) + number(style.rowGap);
    const available = window.innerHeight - (board.getBoundingClientRect().top + window.scrollY) - 16 - heading.getBoundingClientRect().height - vertical;
    const width = `${Math.floor(available * number(getComputedStyle(pitch).aspectRatio) + horizontal)}px`;
    if (root.style.getPropertyValue("--tactics-fit-board-width") !== width) root.style.setProperty("--tactics-fit-board-width", width);
    if (!window.matchMedia("(min-width: 2000px) and (min-height: 1100px)").matches) {
      ["--tactics-bench-columns", "--tactics-bench-width", "--tactics-bench-card-height"].forEach(name => root.style.removeProperty(name));
      root.classList.remove("tactics-compact-bench");
      return;
    }
    const bench = root.querySelector(".league-bench");
    const list = bench?.querySelector(".bench-magnet-list");
    if (list?.children.length) {
      const listStyle = getComputedStyle(list), benchStyle = getComputedStyle(bench);
      const gap = number(listStyle.rowGap);
      const space = window.innerHeight - board.getBoundingClientRect().top - 16
        - bench.querySelector(":scope > header").getBoundingClientRect().height
        - bench.querySelector(".league-autosave-footer").getBoundingClientRect().height
        - number(listStyle.paddingTop) - number(listStyle.paddingBottom)
        - number(benchStyle.borderTopWidth) - number(benchStyle.borderBottomWidth) - 2 * number(benchStyle.rowGap);
      const heightFor = columns => { const rows = Math.ceil(list.children.length / columns); return Math.floor((space - gap * (rows - 1)) / rows); };
      const columns = heightFor(2) < 58 ? 3 : 2;
      const height = Math.max(58, Math.min(78, heightFor(columns)));
      root.style.setProperty("--tactics-bench-columns", columns);
      root.style.setProperty("--tactics-bench-card-height", `${height}px`);
      if (columns === 3) root.style.setProperty("--tactics-bench-width", "clamp(294px,13vw,332px)");
      else root.style.removeProperty("--tactics-bench-width");
      root.classList.toggle("tactics-compact-bench", height < 72 || columns === 3);
    }
  }
  function schedule() {
    if (frame == null) frame = requestAnimationFrame(resize);
  }
  function detach() {
    observer?.disconnect();
    observer = null;
    window.removeEventListener("resize", schedule);
    if (frame != null) cancelAnimationFrame(frame);
    frame = null;
  }
  return {
    mount(element) {
      if (root !== element) {
        detach();
        root = element;
        if (root) {
          window.addEventListener("resize", schedule);
          if (typeof ResizeObserver !== "undefined") {
            observer = new ResizeObserver(schedule);
            [".league-board-heading", ".league-next-match", ".league-bench>header", ".league-autosave-footer"].map(selector => root.querySelector(selector)).filter(Boolean).forEach(element => observer.observe(element));
          }
        }
      }
      if (root) schedule();
    },
    dispose() { detach(); root = null; },
  };
}

export function principlePlanMarkup(state, label, plan, dimensions) {
  const split = effectivePrinciples(plan);
  const legacy = !isPrinciplesPlan(plan);
  const selectedPreset = matchingPrinciplePreset(plan);
  const low = split.defensiveBlock === "lowBlock";
  const mentality = `<section class="tactics-mentality"><h3>比赛心态 <small>整体冒险程度</small></h3><div class="tactics-mentality-options" aria-label="${label}心态">${Object.entries(MENTALITIES).map(([key, name]) => `<button type="button" title="${escape(MENTALITY_DESCRIPTIONS[key])}${low ? " 低位防守限制为均衡及以下。" : ""}" data-tactical-mentality="${key}" data-plan-state="${state}" aria-label="${name}" aria-pressed="${plan.tactic === key}" ${low && MENTALITY_VALUES[key] > 50 ? "disabled" : ""}>${key === "allOutAttack" ? "全力" : name}</button>`).join("")}</div></section>`;
  const groups = Object.entries(PRINCIPLE_GROUPS).map(([key, group]) => {
    const modified = group.dimensions.some(d => Object.hasOwn(plan.dimensionOverrides ?? {}, d));
    const choices = { ...group.choices };
    if (key === "defensiveBlock" && MENTALITY_VALUES[plan.tactic] > 50) choices.lowBlock = "低位防守（心态调为均衡）";
    return `<section class="tactics-principle"><label for="${state}-principle-${key}"><span>${group.label}${modified ? '<em>已微调</em>' : ""}</span><select title="${escape(key === "transitionStyle" && split[key] === "balanced" ? "有出球条件时再反击。" : key === "duelIntensity" && split[key] === "balanced" ? "平衡争夺与犯规风险。" : PRINCIPLE_DESCRIPTIONS[split[key]])}" id="${state}-principle-${key}" name="${state}Principle_${key}" data-league-principle="${key}" data-plan-state="${state}">${options(choices, split[key])}</select></label></section>`;
  }).join("");
  const detailMarkup = (config, values, labels, side) => Object.entries(config).map(([key, choices]) => `<label class="field"><span>${labels[key]}</span><select name="${state}${side}_${key}">${options(choices, values[key])}</select></label>`).join("");
  const flow=tacticalFlowFields(plan);
  const execution=tacticalExecutionFields(plan);
  const executionMarkup=Object.entries(EXECUTION_SECTIONS).map(([section,title])=>`<details class="tactics-details" data-tactics-section="execution-${section}"><summary>${title}</summary><div class="tactics-principles-grid">${Object.entries(EXECUTION_GROUPS).filter(([,group])=>group.section===section).map(([key,group])=>`<section class="tactics-principle"><label for="${state}-execution-${key}"><span>${group.label}</span><select title="${escape(group.description)}" id="${state}-execution-${key}" data-league-principle="${key}" data-plan-state="${state}">${options(group.choices,execution[key])}</select></label></section>`).join('')}</div></details>`).join('');
  const flowMarkup=`<details class="tactics-details" data-tactics-section="flow"><summary>攻守转换与时间管理</summary><div class="tactics-principles-grid">${Object.entries(TACTICAL_FLOW_GROUPS).map(([key,group])=>`<section class="tactics-principle"><label for="${state}-flow-${key}"><span>${group.label}</span><select title="${escape(group.description)}" id="${state}-flow-${key}" name="${state}Principle_${key}" data-league-principle="${key}" data-plan-state="${state}">${options(group.choices,flow[key])}</select></label></section>`).join("")}</div></details>`;
  const details = `<details class="tactics-details" data-tactics-section="instructions"><summary>有球与无球指令</summary><div class="league-phase-instructions"><section><header><b>有球进攻</b></header><div>${detailMarkup(IN_POSSESSION_DETAIL_OPTIONS, plan.inPossessionDetails, { attackDirection:"主攻方向", chanceCreation:"机会选择", longShots:"远射倾向", crossing:"传中倾向" }, "InDetail")}</div></section><section><header><b>无球防守</b></header><div>${detailMarkup(OUT_OF_POSSESSION_DETAIL_OPTIONS, plan.outOfPossessionDetails, { defensiveWidth:"防守宽度", defenseDirection:"防守方向", marking:"盯人方式", lineStrategy:"防线策略" }, "OutDetail")}</div></section></div></details>`;
  const sliders = Object.entries(TACTICAL_DIMENSION_LABELS).map(([key, name]) => {
    const value = legacy ? plan.tacticalDimensions?.[key] ?? dimensions[key] : dimensions[key];
    return `<label class="league-tactical-dimension"><span>${name}<output data-tactical-dimension-output="${state}Dimension_${key}">${value}</output></span><input type="range" name="${state}Dimension_${key}" min="0" max="100" step="1" value="${value}"></label>`;
  }).join("");
  return `<section class="league-match-plan tactics-principles-plan" data-plan-state="${state}"><header><b>${label}</b><span>${legacy ? "历史方案" : "独立战术原则"}</span></header>${legacy ? `<details class="tactics-legacy-note" data-tactics-section="legacy"><summary>历史参数已保留 · 查看说明</summary><p>保留原有比赛参数（有效心态 ${dimensions.mentality}）。修改原则后启用新规则；首发、站位和职责保留。</p></details>` : ""}<label class="tactics-preset"><span>快捷预设</span><select data-tactical-preset data-plan-state="${state}"><option value="" disabled ${selectedPreset ? "" : "selected"}>${legacy ? "选择原则组合" : "自定义原则组合"}</option>${options(Object.fromEntries(Object.entries(TACTICAL_PRINCIPLE_PRESETS).map(([id, preset]) => [id, preset.label])), selectedPreset)}</select></label>${mentality}<div class="tactics-principles-grid">${groups}</div>${flowMarkup}${executionMarkup}${details}<details class="tactics-details" data-tactics-section="advanced"><summary>高级微调</summary><div class="league-tactical-dimensions">${sliders}</div><p class="tactics-parameter-note">微调覆盖当前建议值；心态切换保留微调。重新选择原则只重置本组参数。</p></details></section>`;
}

export function compareReviewIssue(before,after,issue){
  if(!before?.samples||!after?.samples)return '一侧缺少可评估场景，暂无法判断改善。';
  const a=before.issueCounts?.[issue]??0,b=after.issueCounts?.[issue]??0;
  if(!a&&!b)return '两次预览均未复现实战问题。';
  if(!a)return '调整后的预览出现了这个问题。';
  if(!b)return '预览有改善，本次可评估场景中未再出现。';
  const delta=b*before.samples-a*after.samples;
  return delta<0?'预览有改善，问题出现的比例下降。':delta>0?'预览中问题出现的比例上升。':'两次预览的问题比例相同。';
}
