# 基线 B13：修复 YFFM 账号球队徽章拉取、替换官方 YFFM1 Logo 并更名为「猜球员」

- **基线 ID**：`career-table-B13`
- **日期**：2026-12-06
- **前置基线**：`career-table-B12`（[B12-login-centering-and-wall-fill.md](B12-login-centering-and-wall-fill.md)）
- **背景与同步阅读**：已通读 [SERVER_HANDOFF.md](../SERVER_HANDOFF.md)，确认主游戏正式服运行于 NAS（`https://yellowdogsleague.online` → `127.0.0.1:4348`），小游戏为独立 Node.js 进程，通过 HTTPS 接口鉴权且不接触 NAS 世界存档。

---

## 一、核心修复与改动

### 1. 彻底修复 YFFM 玩家对应账号的球队徽章拉取
- **根因排查**（对照主仓 `versus/league-service.js` 与 `versus/cosmetic-items.js`）：
  1. B10 优先调用的 `POST /api/versus/league/head` 仅返回同步时间戳与余额等轻量头信息，**不包含 `ownTeam` 与徽章**；回退的 `POST /api/versus/league` 体积过大（全联赛视图），在 3.5 秒超时下容易失败。
  2. `card-catalog.js` 未显式注册 `cosmetic-items.js` 中的全部 51 枚俱乐部装饰徽章，部分俱乐部徽章访问 `/badge/{id}` 会 404 并被前端降级为单字标。
- **修复方案**：
  - **`profiles.js`**：主路径改为调用 YFFM1 轻量积分榜接口 **`POST /api/versus/league/standings`**（约 3 KB，直接返回 `standings.ownTeamId` 与所有球队的 `name`、`equippedClubBadge`、`equippedBadge`），超时放宽至 5s，保留 `/api/versus/league` 作为兜底；若正式服未来新增本地未收录的 `/versus/assets/...` 徽章，自动回落至正式服源站 URL 加载。
  - **`card-catalog.js`**：完整注册全部 **53 枚俱乐部装饰徽章**（51 枚常规 + `openai` / `google`）至 `/cosmetic/club/{id}`（同时补充 `/badge/{id}`），并与 34 枚国家队徽章 `/cosmetic/country/{id}`、11 枚 LLM 徽章 `/cosmetic/llm/{slug}` 完整对齐。

### 2. 替换左上角与登录页为 YFFM1 官方 Logo
- **`card-catalog.js`**：新增静态白名单 `/logo`（指向 `../../versus/public/assets/yffm1-logo-mark.png`）与 `/favicon.png`（指向 `../../versus/public/favicon.png`）。
- **`index.html`、`client.js`、`style.css`**：移除手写绿色 `YF` 盾牌占位块，左上角顶栏 `.brand-mark` 与登录卡片 `.entry-logo-mark` 统一渲染官方 `yffm1-logo-mark.png`，并补充网页标签页 favicon。

### 3. 游戏更名为「猜球员」
- 将 `index.html`（页面标题 `<title>猜球员 · YFFM1</title>`、顶栏 `YFFM1 / 猜球员`）及 `client.js`（登录页主标题 `猜球员`）全部从「轨迹俱乐部」更新为「猜球员」。

---

## 二、改动文件与 SHA-256 校验（前 16 位）

| 文件 | 变更摘要 | SHA-256（前 16 位） |
|---|---|---|
| `profiles.js` | 切换至 `/api/versus/league/standings` 拉取玩家俱乐部与徽章，增加完整映射与回退 | `662c37fc95571e89` |
| `card-catalog.js` | 注册 `/logo`、`/favicon.png` 及全部 53 枚 YFFM 俱乐部装饰徽章路由 | `3a768c1532f97ac6` |
| `index.html` | 替换左上角官方 YFFM1 Logo、接入 favicon、更名为「猜球员」 | `539c4d6ae9e8ff26` |
| `style.css` | 新增 `.brand-mark` 与 `.entry-logo-mark` 样式并适配移动端 | `19dfad2587f8d64c` |
| `client.js` | 登录页替换官方 YFFM1 Logo 并更名为「猜球员」 | `31fe2e348bc9471f` |
| `game.test.js` | 更新正式服模拟测试为真实 `/api/versus/league/standings` 契约，覆盖俱乐部与国家队徽章 | `7a729fce20771e1c` |
| `ui.test.js` | 新增 `/logo`、`/favicon.png` 与「猜球员」命名断言 | `890946edc648f82c` |

---

## 三、验证与提交

- `node --check profiles.js card-catalog.js client.js game.test.js ui.test.js` 通过；沙箱内 `npm test` **15 / 17 通过**（其余 2 项为沙箱跨目录限制，宿主机 17 / 17）。

```powershell
cd D:\YFFM1\apps\career-table
npm test
cd D:\YFFM1
git add apps/career-table/profiles.js apps/career-table/card-catalog.js apps/career-table/index.html apps/career-table/style.css apps/career-table/client.js apps/career-table/game.test.js apps/career-table/ui.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B13-yffm-logo-badge-and-rename.md
git commit -m "fix(career-table): B13 fetch YFFM team badge via standings, use official logo, rename to 猜球员"
```
