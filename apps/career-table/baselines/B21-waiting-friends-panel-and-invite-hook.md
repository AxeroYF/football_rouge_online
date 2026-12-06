# B21 · 组队界面 YFFM 好友栏 UI 与直接邀请预留接口

`career-table-B21` · 2026-12-06 · 接续 [B20](B20-alias-enrichment-and-collision-guard.md)

## 改动范围

1. **真实 YFFM 玩家列表与头像接入（`profiles.js`）**：
   - 登录正式服时仅在服务端内存会话中保留 `playerId` 与 `accountToken`（绝不下发给客户端），新增 `accounts.friends(u, { force })`。
   - 正式服模式下请求 `POST /api/versus/league`（60 秒缓存，支持手动刷新），过滤掉 AI 球队与当前本人，提取全部真人 YFFM 经理的 `id`（`ownerId`）、`teamId`、`name`（经理昵称）、`clubName`（俱乐部名）、`division`（`A` 黄超 / `B` 黄冠），并通过统一的 `mapYffmBadgeUrl` 将俱乐部/国家队/LLM 装饰徽章映射至已注册的 `/cosmetic/club/*`、`/cosmetic/country/*`、`/cosmetic/llm/*` 静态路由；同时结合当前小游戏在线会话标记 `online` 状态并置顶排序。
   - 正式服不可达时自动降级为当前在线小游戏玩家会话；本地 `demo` 模式返回内置的 YFFM 风格示例好友（全部使用已注册的真实 `/cosmetic/*` 徽章）与当前在线试玩账号，方便本地预览。
2. **直接邀请预留接口（`friends.js`、`server.js`）**：
   - 新增独立模块 `friends.js`，暴露清晰的 `dispatchFriendInvite({ from, target, room })` 预留钩子（亦支持通过 `makeServer(file, origin, { onInvite })` 注入自定义实现），便于后续直接补齐 YFFM 站内信推送、WebSocket 或房内邀请队列。
   - `server.js` 新增认证动作 `friends` 与 `invite`；`invite` 严格校验房内身份、房间未满（`< 2` 人）与目标 `targetId`，随后转发给 `dispatchFriendInvite`。
3. **组队界面（`phase === 'waiting'`）双栏布局与好友栏 UI（`client.js`、`style.css`）**：
   - 桌面端升级为双栏 `.waiting-layout`（左侧主赛前席位 + 邀请码/链接 + 准备按钮，右侧 336px 玻璃卡片 `.friends-dock`）；宽度 `<= 960px`（含 360px 手机端）自动纵向堆叠，无横向溢出。
   - 好友栏支持实时搜索（经理名/球队名）、手动刷新、YFFM 徽章头像（加载失败自动降级双字盾牌）、在线绿点、黄超/黄冠级别徽标，以及每行独立「邀请 / 已邀请 ✓ / 房内 / 已满」状态按钮；好友列表局部渲染与 450ms 房间轮询解耦，搜索输入不失焦。

## 验证结果

- 完整工作区 `npm test`：**27 / 27 全部通过，0 失败，0 跳过**。
- `friends.test.js` 覆盖正式服模拟（AI 过滤、本人过滤、俱乐部/国家队/LLM 三类头像映射、`accountToken` 零泄露、在线状态置顶、自定义 `onInvite` 钩子校验、满房拒绝）与本地 `demo` 模式默认 stub 校验。
- `ui.test.js` 校验 `friends` / `invite` 动作与 `.waiting-layout` / `.friends-dock` / `.friend-row` / `.friend-avatar` / `.friend-invite-btn` 样式及脚本契约。

## 文件校验

| 文件 | SHA-256 前 16 位 |
|---|---|
| `friends.js` | `73d7c3eb902cbbf2` |
| `profiles.js` | `54e17240b16a6b77` |
| `server.js` | `4c11e800a6868aa3` |
| `client.js` | `4fb8ec7cafe573ad` |
| `style.css` | `dd9cc803b012bf67` |
| `friends.test.js` | `0e8059b73ffd90cf` |
| `ui.test.js` | `de3d4a90fb579f8f` |
| `FRONTEND_HANDOFF.md` | `24708dd1b74b9b72` |
| `baselines/INDEX.md` | `5259f6085279a6bf` |

## 建议 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/friends.js apps/career-table/profiles.js apps/career-table/server.js apps/career-table/client.js apps/career-table/style.css apps/career-table/friends.test.js apps/career-table/ui.test.js apps/career-table/FRONTEND_HANDOFF.md apps/career-table/baselines/INDEX.md apps/career-table/baselines/B21-waiting-friends-panel-and-invite-hook.md
git commit -m "feat(career-table): add waiting-room YFFM friends panel and invite hook (B21)"
```
