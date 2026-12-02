const STORAGE_KEY = 'yffm1_game_settings_v1';
const THEME_KEY = 'yellowdogs_league_desktop_theme_v1';
const MOTION_KEY = 'yffm1_pack_opening_motion_v1';

export const DEFAULT_GAME_SETTINGS = Object.freeze({
  theme:'dark', uiMotion:'system', packMotion:'system', compactCards:true, replayFormat:'3d',
  tacticsPieceDisplay:'magnets', broadcastPieceDisplay:'magnets', enhancementInterface:'modern', sidebarPinned:true,
  chemistryLines:true, bondBonuses:false, positionZones:false,
});

export function normalizeGameSettings(value = {}) {
  const result = {...DEFAULT_GAME_SETTINGS};
  if (!value || typeof value !== 'object') return result;
  if (['light','dark'].includes(value.theme)) result.theme = value.theme;
  if (['system','on','off'].includes(value.uiMotion)) result.uiMotion = value.uiMotion;
  if (['2d','3d'].includes(value.replayFormat)) result.replayFormat = value.replayFormat;
  if (['system','on','off'].includes(value.packMotion)) result.packMotion = value.packMotion;
  if (['magnets','cards'].includes(value.tacticsPieceDisplay)) result.tacticsPieceDisplay = value.tacticsPieceDisplay;
  if (['magnets','cards'].includes(value.broadcastPieceDisplay)) result.broadcastPieceDisplay = value.broadcastPieceDisplay;
  if (['modern','classic'].includes(value.enhancementInterface)) result.enhancementInterface = value.enhancementInterface;
  for (const key of ['compactCards','chemistryLines','bondBonuses','positionZones','sidebarPinned']) {
    if (typeof value[key] === 'boolean') result[key] = value[key];
  }
  return result;
}

export function createGameSettings(env = globalThis) {
  function read() {
    try {
      const stored = JSON.parse(env.localStorage?.getItem(STORAGE_KEY) ?? 'null');
      const replayFormat = env.localStorage?.getItem('yffm1-key-play-view');
      if (stored && typeof stored === 'object') return normalizeGameSettings({replayFormat,...stored});
      if (replayFormat) return normalizeGameSettings({replayFormat,theme:env.localStorage.getItem(THEME_KEY),packMotion:env.localStorage.getItem(MOTION_KEY)});
    } catch { /* Fall back to existing preferences. */ }
    let theme, packMotion;
    try { theme = env.localStorage?.getItem(THEME_KEY); packMotion = env.localStorage?.getItem(MOTION_KEY); } catch { /* Storage is optional. */ }
    return normalizeGameSettings({theme, packMotion});
  }
  let value = read();
  const listeners = new Set();
  function publish(next) {
    const previous = value;
    value = next;
    if (JSON.stringify(previous) !== JSON.stringify(value)) {
      for (const listener of listeners) listener({...value}, {...previous});
    }
  }
  function update(patch) {
    const next = normalizeGameSettings({...value, ...patch});
    let saved = true;
    try {
      env.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
      env.localStorage?.setItem(THEME_KEY, next.theme);
      env.localStorage?.setItem(MOTION_KEY, next.packMotion);
      if (!env.localStorage) saved = false;
    } catch { saved = false; }
    publish(next);
    return {value:{...value}, saved};
  }
  function onStorage(event) {
    if (event.key === STORAGE_KEY || event.key === null) publish(read());
  }
  env.addEventListener?.('storage', onStorage);
  return {
    get value() { return {...value}; },
    update, reset:() => update(DEFAULT_GAME_SETTINGS),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    destroy() { listeners.clear(); env.removeEventListener?.('storage', onStorage); },
  };
}

export function gameSettingsMarkup(value, {reducedMotion = false, showAccount = false} = {}) {
  const settings = normalizeGameSettings(value);
  const selected = (key, option) => settings[key] === option ? 'selected' : '';
  const checkbox = (key, title, note) => `<label class="game-setting-row"><span><b>${title}</b><small>${note}</small></span><input type="checkbox" data-game-setting="${key}" ${settings[key] ? 'checked' : ''}></label>`;
  return `<header><div><small>YFFM1 PREFERENCES</small><h2 id="game-settings-title">游戏设置</h2><p>调整显示与操作偏好，即时生效。</p></div><button type="button" class="icon-button" data-close-league-dialog aria-label="关闭游戏设置">×</button></header>
    <div class="game-settings-content">
      <section><h3>关键事件回放</h3><label class="game-setting-row"><span><b>回放格式</b><small>适用于观赛和赛后战报。旧片段缺少空间录像时使用 2D。</small></span><select data-game-setting="replayFormat" aria-label="关键事件回放格式"><option value="2d" ${selected('replayFormat','2d')}>2D 战术视角</option><option value="3d" ${selected('replayFormat','3d')}>3D 转播视角</option></select></label></section>
      <section class="game-settings-home-entry"><b>俱乐部主页</b><button type="button" class="button secondary" data-open-home-layout-studio>自定义主页布局</button></section>
      <section class="game-settings-art" data-card-art-download>
        <h3>本地卡画</h3>
        <p>保存球员肖像、卡框和队徽等图片。下次优先从本机读取，换图时只补下载有变化的图片。</p>
        <progress value="0" max="1" aria-label="卡画下载进度"></progress>
        <small data-art-size></small>
        <div><span role="status">正在检查资源大小…</span><button type="button" class="button secondary" data-toggle-card-art disabled>下载全部卡画</button></div>
      </section>
      <section><h3>显示与主题</h3><label class="game-setting-row"><span><b>界面主题</b><small>切换深色或浅色，选择会保存在当前浏览器。</small></span><select data-game-setting="theme" aria-label="界面主题"><option value="light" ${selected('theme','light')}>浅色</option><option value="dark" ${selected('theme','dark')}>深色</option></select></label>
      ${checkbox('sidebarPinned','固定侧边导航','关闭后，电脑端鼠标移入左侧时展开导航。')}${checkbox('compactCards','紧凑球员卡','背包中同时显示更多球员卡。')}</section>
      <section><h3>比赛直播</h3><label class="game-setting-row"><span><b>直播球员显示</b><small>切换直播球场上的球员样式，独立于战术板设置。</small></span><select data-game-setting="broadcastPieceDisplay" aria-label="直播球员显示"><option value="magnets" ${selected('broadcastPieceDisplay','magnets')}>磁贴</option><option value="cards" ${selected('broadcastPieceDisplay','cards')}>球员卡片</option></select></label></section>
      <section><h3>合卡界面</h3><label class="game-setting-row"><span><b>合卡界面版本</b><small>新版为上方合成舞台、下方仓库；经典保留原有布局。</small></span><select data-game-setting="enhancementInterface" aria-label="合卡界面版本"><option value="modern" ${selected('enhancementInterface','modern')}>新版界面</option><option value="classic" ${selected('enhancementInterface','classic')}>经典界面</option></select></label></section>
      <section><h3>界面动画</h3><label class="game-setting-row"><span><b>操作与比赛反馈</b><small>切页、弹窗、保存、合卡及直播事件动效。</small></span><select data-game-setting="uiMotion" aria-label="界面动画"><option value="system" ${selected('uiMotion','system')}>跟随系统</option><option value="on" ${selected('uiMotion','on')}>开启</option><option value="off" ${selected('uiMotion','off')}>关闭</option></select></label></section>
      <section><h3>开包动画</h3><label class="game-setting-row"><span><b>流星与卡片演出</b><small>控制流星背景、卡片入场和获卡动画。</small></span><select data-game-setting="packMotion" aria-label="开包动画"><option value="system" ${selected('packMotion','system')}>跟随系统</option><option value="on" ${selected('packMotion','on')}>开启</option><option value="off" ${selected('packMotion','off')}>关闭</option></select></label><p class="game-settings-motion-note" data-game-motion-note>${reducedMotion ? '系统当前已减弱动画；选择“开启”可播放完整开包演出。' : '跟随系统会自动使用设备的动画偏好。'}</p></section>
      <section><h3>战术板辅助显示</h3><label class="game-setting-row"><span><b>场上球员显示方式</b><small>选择磁贴或盾形球员卡，同时应用到自己的战术板和俱乐部详情中的阵容。</small></span><select data-game-setting="tacticsPieceDisplay" aria-label="场上球员显示方式"><option value="magnets" ${selected('tacticsPieceDisplay','magnets')}>磁贴</option><option value="cards" ${selected('tacticsPieceDisplay','cards')}>盾形球员卡</option></select></label>${checkbox('chemistryLines','默契连线','显示首发球员之间的默契关系。')}${checkbox('bondBonuses','羁绊增益','在战术板显示当前阵容激活的羁绊加成。')}${checkbox('positionZones','位置阴影','显示各条线与球员的位置区域。')}</section>
      ${showAccount ? '<section class="game-settings-account"><h3>账号与安全</h3><button type="button" class="button secondary" data-game-account-settings>修改登录密码</button></section>' : ''}
    </div><footer class="game-settings-footer"><span role="status" data-game-settings-status>偏好保存在当前浏览器</span><button type="button" class="button secondary" data-game-settings-reset>恢复默认设置</button><button type="button" class="button primary" data-close-league-dialog>完成</button></footer>`;
}
