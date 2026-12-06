import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tacticalRadarMarkup, radarEvidenceMarkup } from '../versus/public/team-tactical-radar.js';
import { draftLineupBoardMarkup } from '../versus/public/team-draft-ui.js';
import { createFusionWarehouseController } from '../versus/public/enhancement-interface.js';

const root = new URL('../', import.meta.url);
const readPublic = (name) => fs.readFileSync(new URL('versus/public/' + name, root), 'utf8');

test('tactical radar and evidence escape dynamic labels and descriptions', () => {
  const html = tacticalRadarMarkup('<img src=x onerror=1>', [{
    id: 'a"b',
    label: '<script>x</script>',
    value: 75,
    description: '<b>desc</b>',
    maturity: '<i>mat</i>',
    coverage: 6,
    criteria: [{ label: '<svg>', percent: 80, trials: [1, 2] }],
    outcome: { label: '<out>', hits: 1, trials: 2, example: { name: '<img>', time: 12.3 } },
  }], false);
  assert.doesNotMatch(html, /<script>|<img src=x/);
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt;/);
  const evidence = radarEvidenceMarkup({
    id: 'a',
    label: '<label>',
    value: 60,
    description: '<desc>',
    maturity: '<mat>',
    coverage: 4,
    criteria: [{ label: '<crit>', percent: 50, trials: [1, 2] }],
    outcome: { label: '<res>', hits: 1, trials: 2, example: { name: '<player>', time: 5.5 } },
  }, '<plan>');
  assert.doesNotMatch(evidence, /<label>|<desc>|<crit>|<res>|<player>|<plan>/);
  assert.match(evidence, /&lt;player&gt;/);
});

test('draft lineup preview separates DM and attacking midfield rows in 4-2-3-1', () => {
  const mk = (id, draftRole, x, y) => ({ id, name: id, draftRole, overall: 82, grade: 'A', starter: true, position: { x, y } });
  const attempt = {
    formation: '4-2-3-1',
    startingOverall: 82,
    players: [
      mk('gk', 'GK', 50, 90),
      mk('lb', 'LB', 15, 72), mk('cb1', 'CB', 38, 72), mk('cb2', 'CB', 62, 72), mk('rb', 'RB', 85, 72),
      mk('dm1', 'DM', 36, 56), mk('dm2', 'DM', 64, 56),
      mk('lm', 'LM', 18, 36), mk('am', 'AM', 50, 36), mk('rm', 'RM', 82, 36),
      mk('st', 'ST', 50, 15),
    ],
  };
  const html = draftLineupBoardMarkup(attempt);
  const dmTop = html.match(/top:(\d+)%[^>]+title="dm1/)?.[1];
  const amTop = html.match(/top:(\d+)%[^>]+title="am/)?.[1];
  assert.ok(dmTop && amTop, 'expected both DM and AM markers');
  assert.ok(Number(dmTop) > Number(amTop), `DM (${dmTop}%) should sit deeper than AM (${amTop}%)`);
});

test('fusion warehouse controller exposes open state getter', () => {
  const env = Object.assign(new EventTarget(), {
    document: new EventTarget(),
    innerHeight: 900,
    scrollY: 0,
    setTimeout: () => 1,
    clearTimeout: () => {},
  });
  const controller = createFusionWarehouseController(env);
  assert.equal(controller.open, false);
  controller.destroy();
});

test('key frontend JS bug fixes remain wired in app.js and companion modules', () => {
  const app = readPublic('app.js');
  // 1. Team rename form listener attached inside openLeagueTeamNameEditor overlay
  assert.match(app, /function openLeagueTeamNameEditor\(\)[\s\S]*?overlay\.querySelector\("#league-team-name-form"\)\?\.addEventListener\("submit"/);
  // 2. leagueEditorDirty scoped strictly to #league-squad-form
  assert.match(app, /event\.target\.closest\("#league-squad-form"\)\) leagueEditorDirty = true/);
  // 3. Escape handler registered for dismissible league dialogs
  assert.match(app, /let leagueDialogEscapeHandler = null/);
  // 4. Live clock preserves pulsing dot markup
  assert.match(app, /clock\.innerHTML = `<i><\/i>比赛进行中 · \$\{Number\(scoreboard\.minute\)\}′`/);
  // 5. tacticsUndo stores and restores edited planState
  assert.match(app, /tacticsUndo\.set\(context\.key, \{ planState: state, plan: previous \}\)/);
  assert.match(app, /const targetState = saved\.planState \?\? leaguePlanStateForPositionPreset\(\)/);
  // 6. Quick-match bindMagnets binds pointercancel
  assert.match(app, /magnet\.addEventListener\("pointercancel",cancel,\{once:true\}\)/);
  // 7. Acquisition source maps initial-draft to readable Chinese
  assert.match(app, /"initial-draft":"初始选秀"/);
  // 8. pack-opening confirm preserves .inventory-owned-pill
  const packOpening = readPublic('pack-opening.js');
  assert.match(packOpening, /card\?\.querySelector\('\.inventory-owned-pill'\) \?\? card\?\.querySelector\('\.inventory-owned-status'\)/);
  // 9. club-history escapes single quotes and guards IME composition
  const clubHistory = readPublic('club-history.js');
  assert.match(clubHistory, /\.replace\(\/'\/g, "&#39;"\)/);
  assert.match(clubHistory, /if \(event\.isComposing\) return;/);
});

test('key CSS theme, contrast, z-index and responsive fixes stay intact', () => {
  const styles = readPublic('styles.css');
  const club = readPublic('club-interface.css');
  const draft = readPublic('team-draft.css');
  const shield = readPublic('player-card-shield.css');
  const enhancement = readPublic('enhancement-interface.css');
  const clubHistory = readPublic('club-history.css');
  const divisions = readPublic('divisions.css');

  // Dialog overlay sits above club-history modal; tooltips sit below modals
  assert.match(styles, /\.league-dialog-overlay\{[^}]*z-index:950/);
  assert.match(clubHistory, /\.ch-modal-overlay\s*\{[^}]*z-index:\s*540/);
  assert.match(styles, /\.league-magnet-tooltip\{[^}]*z-index:480/);

  // Light pitch uses green turf instead of grey #e7eaee
  assert.doesNotMatch(styles, /#e7eaee/);
  assert.match(styles, /#2e7d57/);

  // Backpack batch button not forced white-on-white in Light Mode
  assert.match(club, /backpack-tier-actions button:not\(\.backpack-batch-btn\)\{color:#ffffff\}/);
  // Unavailable magnets have light-mode contrast override
  assert.match(club, /html\[data-league-theme="light"\] #league-squad-form \.league-bench-magnet\.unavailable/);
  // Loan market uses defined --yffm-* variables
  assert.doesNotMatch(club, /--surface-elevated/);

  // Team draft uses theme variables instead of hardcoded white boxes and mobile invisible #e1edfb heading
  assert.doesNotMatch(draft, /@media\(max-width:760px\)\{html body \.batch-draft \.batch-header h1\{color:#e1edfb\}\}/);
  assert.match(draft, /--yffm-bg-surface-1/);

  // S retains the original artwork layering, X retains its foreground information.
  assert.match(shield, /\.shield-card-flag>img\{object-fit:contain/);
  assert.match(shield, /\.player-card-shield\.grade-x \.shield-card-information\{z-index:10\}/);
  assert.doesNotMatch(shield, /\.player-card-shield:is\(\.grade-s,\.grade-x\) \.shield-card-information\{z-index:10\}/);
  assert.match(shield, /@container \(max-width: 78px\)/);

  // Enhancement light mode has light background (no pitch-black gap) and mobile trigger min-width:0
  assert.match(enhancement, /html\[data-league-theme="light"\] \.league-enhancement\.fusion-workspace\[data-fusion-outcome\][\s\S]*?background:\s*linear-gradient/);
  assert.match(enhancement, /\.enhancement-trigger\{min-width:0;width:100%/);

  // Divisions Swiss toggle has Light Mode white text override
  assert.match(divisions, /#yffm-cup-view-swiss:checked ~ \.ko-hero \.ko-switch-swiss/);
});
