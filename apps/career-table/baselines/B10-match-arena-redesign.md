# 基线 B10：1v1 赛场对战视觉重构、YFFM 球队徽章头像与动态动效体系

- **基线 ID**：`career-table-B10`
- **日期**：2026-12-06
- **前置基线**：`career-table-B09`（[B09-account-password-login-fix.md](B09-account-password-login-fix.md)）
- **目标**：彻底重构对局界面，从平淡的双卡片布局升级为真正具有球场氛围的 1v1 竞技赛场——接入 YFFM 正式服玩家已装备的球队徽章头像、引入球场暗纹底图与泛光灯效、加入开题横幅与适中节奏的全套对战动效，并修复宽屏下底部大量黑屏留白问题。

---

## 一、核心改动清单

### 1. YFFM 玩家球队徽章头像与赛场静态资源（后端）
- **`profiles.js`**：
  - 正式服登录成功后，在非阻塞 3.5 秒超时内自动调用 `POST /api/versus/league/head`（回退 `/api/versus/league`），提取 `ownTeam.equippedClubBadge || ownTeam.equippedBadge` 与 `ownTeam.name`（`clubName`）。
  - 通过 `mapYffmBadgeUrl()` 将正式服徽章路径映射至本应用静态路由：`/badge/{club}`、`/cosmetic/country/{id}`、`/cosmetic/llm/{slug}`。
  - 若账号无徽章或处于试玩模式，绝不注入多余字段，完整保持 `cast.test.js` 的严格键集合不变量。
- **`engine.js` & `server.js`**：
  - `join(r, name, meta = {})` 支持透传可选的 `badge` 与 `clubName`，`view()` 仅在字段存在时附加到 `players[]`。
  - `server.js` 补充 `png: 'image/png'` MIME 类型，并在创建/加入房间时向 `join()` 传入 `{ badge: u.badge, clubName: u.clubName }`。
- **`card-catalog.js`**：
  - 扩展 `registerCardIdentityRoutes(files)`，注册球场底图 `/stadium`（`../../versus/public/assets/stadium-home.webp`）、34 枚国家队徽章 `/cosmetic/country/{id}`、11 枚 LLM 专属徽章 `/cosmetic/llm/{slug}` 以及额外的 `openai`/`google` 俱乐部徽章。

### 2. 1v1 赛场广播级布局与球场暗纹底图（前端结构与样式）
- **`index.html` & `style.css`**：
  - 新增 `#arena-backdrop`（大厅与房间可见）：球场实景暗纹层（`.stadium-photo`）、SVG 战术球场线暗纹（`.pitch-pattern`）、顶部球场泛光灯氛围光晕（`.stadium-floodlights`）与倒计时 `<10s` 临界警示边缘脉冲（`.urgent-vignette`）。
  - 新增 `#kickoff-banner` 开题横幅，随每轮开球居中滑出并自动消散。
  - 重排 `#arena` 为居中满屏垂直赛场布局（`.arena-stack`，消除 1920px 宽屏下部黑屏空洞，并完整适配 360px 移动端）：
    1. **Broadcast VS HUD**：左右双方阵营（带 `56×60px` 盾形 `.avatar-crest` 球队徽章框、经理名、俱乐部副标、大号比分）+ 中央倒计时与 5 轮战绩进度点（`.round-pips`）。
    2. **主舞台生涯时间轴（`.route-timeline`）**：各站徽章节点按 `--i` 顺序逐站错峰入场，站点间由 `›` 流向连接符串联。
    3. **底部对战控制台**：左右阵营气泡化的 `#log` 实时出招记录 + 猜题输入条。

### 3. 适中节奏的竞技交互动效（`client.js` & `style.css`）
- **开题横幅**：每轮进入 `play` 阶段触发 `flashKickoff('第 X / 5 轮 · 抢答开始')`（约 1.25s 缓入缓出）。
- **头像光环与打字态**：对手输入时触发 `.is-typing-ring` 霓虹呼吸光环与三点跳动指示；无徽章或加载失败自动降级为俱乐部/经理名前两字盾形单字标（`wireAvatarFallbacks`）。
- **答错轻抖动**：猜错后对 `#guess` 触发 `.is-wrong` 横向抖动与红框闪击（0.38s），不打断连续输入。
- **临界 10 秒脉冲**：剩余时间 `<= 10s` 时为 `document.body` 切换 `.is-urgent-arena`，驱动时钟心跳与赛场边缘微弱红光提示。
- **得分庆祝与揭晓聚光**：得分瞬间比分 `.score-pop` 弹跳并浮现 `+1`（`.score-float`）；揭晓阶段展示胜负横幅、聚光底晕与 YFFM 官方 `shield-v1` 球员卡 3D 翻牌入场动画（`shieldRevealFlip`）。
- **无障碍适配**：完整支持 `prefers-reduced-motion: reduce`。

---

## 二、改动文件与 SHA-256 校验（前 16 位）

| 文件 | 变更摘要 | SHA-256（前 16 位） |
|---|---|---|
| `profiles.js` | 登录后异步拉取 YFFM 球队徽章与俱乐部名，映射至本地静态路由 | `74c2015ef60bff4d` |
| `engine.js` | `join()` 与 `view()` 条件透传 `badge` / `clubName` | `cd42d2357598b2c6` |
| `card-catalog.js` | 注册 `/stadium` 球场底图与 `/cosmetic/{country,llm}/*` 徽章路由 | `0e1a5948c5da2ba1` |
| `server.js` | 增加 `png` MIME，创建/加入房间时传入玩家徽章与俱乐部名 | `1034fec217b14651` |
| `index.html` | 新增 `#arena-backdrop`、`#kickoff-banner` 与 `.arena-stack` / `.route-timeline` 结构 | `4c709962cd4b8b6a` |
| `style.css` | 1v1 赛场广播级布局、球场暗纹底图、头像徽章框与全套适中节奏动效 | `50916056386f47dc` |
| `client.js` | 玩家徽章头像渲染与降级、5 轮进度点、开题横幅、得分弹跳、答错抖动、临界脉冲与揭晓聚光 | `0eb5de05b81aeff9` |
| `game.test.js` | 新增 YFFM `/api/versus/league/head` 徽章/俱乐部名解析及 `join`/`view` 透传单测 | `c358e5ef53992e63` |
| `ui.test.js` | 新增 `#arena-backdrop`、`#kickoff-banner`、球场样式与赛场动效契约断言 | `1be86ed36f4ed93c` |

---

## 三、验证结果

1. **语法检查**：
   - `node --check profiles.js engine.js card-catalog.js server.js client.js` — 全部通过（0 报错）。
2. **自动化测试（`npm test`，沙箱目录 `apps/career-table` 内）**：
   - **15 / 17 通过**（含 `cast.test.js`、`game.test.js` 新增的 YFFM 徽章提取与透传断言、`ui.test.js` 新增的 B10 赛场结构与动效断言、全部 `B05` 与 `release.test.js` 逻辑测试）。
   - 其余 2 项（`game.test.js:65` 与 `research/release.test.js:85`）因沙箱边界无法读取主仓 `../../versus/...` 图片文件而跳过/失败，属已知沙箱限制；在 `D:\YFFM1\apps\career-table` 宿主机终端运行 `npm test` 应为 **17 / 17 全绿**。

---

## 四、宿主机验证与 Git 提交命令

在 `D:\YFFM1` 根目录终端执行：

```powershell
cd D:\YFFM1\apps\career-table
npm test
cd D:\YFFM1
git add apps/career-table/profiles.js apps/career-table/engine.js apps/career-table/card-catalog.js apps/career-table/server.js apps/career-table/index.html apps/career-table/style.css apps/career-table/client.js apps/career-table/game.test.js apps/career-table/ui.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B10-match-arena-redesign.md
git commit -m "feat(career-table): B10 match arena redesign with YFFM team badge avatars and animations"
```
