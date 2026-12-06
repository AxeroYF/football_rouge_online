# 基线 B11：大厅开房页与 1v1 赛前等人席位重做（含邀请链接直达）

- **基线 ID**：`career-table-B11`
- **日期**：2026-12-06
- **前置基线**：`career-table-B10`（[B10-match-arena-redesign.md](B10-match-arena-redesign.md)）
- **目标**：统一赛前界面与 B10 球场对战的视觉品质——重做大厅开房页（居中更衣室经理名片条 + 主次分明的创建/加入卡）与房间等人准备页（1v1 赛前对阵席位、空席雷达脉冲、对手入场滑入动画、6 格独立邀请码与 `?room=XXXXXX` 一键邀请链接直达）。

---

## 一、核心改动清单

### 1. 大厅开房页重做（`showLobby`）
- **居中更衣室名片条（`.lobby-profile-bar`）**：展示玩家 YFFM 球队徽章头像、经理名、俱乐部名（自动降级盾形单字标），右侧集成对战规格标识（`1V1 · 5 轮 · 60s`）与「切换账号」按钮。
- **均衡双入口卡片（`.lobby-grid`）**：
  - 左侧「创建对战房间」卡：翡翠绿顶部光带 + `VS` 图标 + 轻量特性标签 + 大号主按钮 `#create`。
  - 右侧「加入好友房间」卡：青色顶部光带 + `#` 图标 + 自动过滤并转大写的 6 位邀请码输入框 `#invite`（输满 6 位自动点亮绿色聚焦框 `.is-complete`）。

### 2. 1v1 赛前等人席位重做（`phase === 'waiting'`）
- **隐藏未开赛记分牌，聚焦赛前对峙**：`waiting` 阶段隐藏顶部 `0 : 0` 记分牌，在主舞台呈现完整的 **1v1 赛前对阵席（`.waiting-stage`）**，进入 `play` 后再无缝切换为 B10 战报 HUD。
- **主队 vs 客队席位卡（`.faceoff-grid` / `.faceoff-seat`）**：
  - 展示大号 `76×82px` YFFM 球队徽章盾框（`.seat-avatar-crest`）、经理名、俱乐部名与就绪状态灯；点击准备后整张席位卡亮起翡翠绿边框。
  - 客队未加入时呈现 **虚位盾牌 + 双环雷达扫描脉冲（`.radar-crest`）**；对手入房瞬间触发滑入点亮动画（`.is-just-joined` / `seatEnter`）并激活中央金属质感 `VS` 徽章充能呼吸光（`.faceoff-vs.is-full`）。
- **6 格分段邀请码与一键链接复制（`.invite-dock`）**：
  - 将 6 位房间码拆分为 6 枚独立等宽字符格（`.code-tile`），点击字符格或「复制邀请码」即可复制并反馈绿色 `已复制 ✓`（2 秒恢复）。
  - 新增「复制邀请链接」（`#copy-link`），复制带 `?room=XXXXXX` 参数的直达链接；双方就位后邀请码栏自动收敛为紧凑态（`.is-compact`）。

### 3. `?room=XXXXXX` 邀请链接自动直达流程
- 好友点开 `?room=XXXXXX` 链接：
  - 若未登录，登录页卡片顶部自动展示受邀徽标 `受邀加入房间 · XXXXXX`，登录成功后直接自动加入该房间。
  - 若已登录，启动时自动加入目标房间并清理 URL 查询参数；若房间已过期或满员，则平滑回落大厅并提示错误。

---

## 二、改动文件与 SHA-256 校验（前 16 位）

| 文件 | 变更摘要 | SHA-256（前 16 位） |
|---|---|---|
| `client.js` | 大厅经理名片与双卡重构、1v1 赛前席位渲染、6 格邀请码与 `?room=` 链接直达逻辑 | `858401113e9143a9` |
| `style.css` | 更衣室大厅样式、1v1 对阵席位与雷达脉冲/入场动画、6 格码槽及 360px 移动端适配 | `156ba3b7e419e378` |
| `ui.test.js` | 新增 B11 大厅名片栏、赛前对阵席、雷达脉冲、6 格码槽与邀请链接契约断言 | `7087048452c2ce08` |

---

## 三、验证结果

1. **语法检查**：
   - `node --check client.js ui.test.js` — 全部通过（0 报错）。
2. **自动化测试（`npm test`，沙箱目录 `apps/career-table` 内）**：
   - **15 / 17 通过**（含 `ui.test.js` 全部新增 B11 断言、`game.test.js`、`cast.test.js` 及全部 `B05`/逻辑测试）。
   - 其余 2 项（`game.test.js:65` 与 `research/release.test.js:85`）为沙箱边界无法读取主仓 `../../versus/` 静态图片的已知限制；宿主机执行 `npm test` 应为 **17 / 17 全绿**。

---

## 四、宿主机验证与 Git 提交命令

在 `D:\YFFM1` 根目录终端执行：

```powershell
cd D:\YFFM1\apps\career-table
npm test
cd D:\YFFM1
git add apps/career-table/client.js apps/career-table/style.css apps/career-table/ui.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B11-lobby-and-waiting-room-redesign.md
git commit -m "feat(career-table): B11 redesign lobby hub, 1v1 waiting room seats, and invite link flow"
```
