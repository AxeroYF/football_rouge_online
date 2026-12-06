# 基线 B06：唯一答案揭晓规则、YFFM 盾形球员卡展示与流动卡墙入口重做

- **基线编号**：`B06`（对外基线 ID：`career-table-B06`，顺延接在协作 AI 刚落地的 `B05` 之后）
- **完成时间**：2026-12-05 23:35 (+08:00)
- **前置基线**：`B05`（[B05-card-review.md](B05-card-review.md)）
- **本轮目标**：
  1. 取消双公开模式选择，统一为**唯一揭晓机制**：有玩家猜对、双方跳过或 60 秒时间截止后，系统立即自动揭晓答案。
  2. 揭晓阶段以完整的 **YFFM1 `shield-v1` 盾形球员卡** 作为视觉核心展示（包含底纹、肖像、底部铭牌 `plate`、球员姓名、位置等级与金属盾框）。
  3. 彻底重做进游戏入口页：移除「看队徽，猜球员」与规则介绍，居中悬浮毛玻璃入口卡，背景铺满三行双向无缝流动的真实 YFFM 盾形球员卡墙。

## 核心改动

- **规则与服务端**（`engine.js`、`server.js`）：
  - 取消 `sealed` 开关与双模式选择；任一玩家首次猜对即 `+1` 分并立即进入 6 秒 `reveal` 阶段；双方均跳过或 60 秒到时同样自动进入 `reveal`。
  - `server.js` 新增静态白名单 `/frame/{s|a|b}-plate`（对应主仓 `versus/public/assets/card-frames/shield-v1/{g}-plate.svg`），并在 `POST /api` 的 `action: "mode"` 响应中附带 24 张有肖像的 S/A 展示卡摘要 `showcase`（仅含 `{id, name, grade, role, portrait}`，不泄露任何轨迹步骤或别名）。
- **入口页与大厅重做**（`index.html`、`style.css`、`client.js`）：
  - 登录页隐藏 `#phase-head`，全屏垂直水平居中渲染 `.entry-portal`（YFFM 盾标 + `轨迹俱乐部` + 昵称/密码输入框 + `进入游戏`），无规则文本。
  - 背景层 `#entry-backdrop` 倾斜铺设 3 行双向流动的真实 YFFM 盾形球员卡墙（无外部依赖纯 CSS GPU 动画，支持 `prefers-reduced-motion` 和明暗双主题压暗蒙层）。
  - 大厅居中排布，移除“答案公开方式”下拉框，仅保留「创建房间」与「加入房间」。
- **揭晓盾形球员卡**（`client.js`、`style.css`）：
  - 新增统一组件 `renderShieldCard()`，严格按 YFFM1 `26:35` 盾形裁剪与多图层顺序（`background → emblem → portrait → plate → meta/nameplate → frame → sheen`）渲染真实盾形球员卡，缺肖像自动显示圆形金属位置徽章。

## 变更明细

| 文件 | 变更内容 | SHA-256 (前 16 位) |
|---|---|---|
| `engine.js` | 改为唯一揭晓规则：首次猜对 +1 分立即 `reveal`，双方跳过或超时自动 `reveal`，移除 `sealed` 遮罩逻辑。 | `0fc2c5fb53ba1ba6` |
| `server.js` | 暴露 `/frame/{s|a|b}-plate`；`mode` 返回 24 张 `showcase` 公开卡元数据；移除房间 `sealed` 字段。 | `42008a426107aa4a` |
| `index.html` | 新增 `#entry-backdrop` 流动卡墙背景挂载点。 | `01574bebc05920db` |
| `style.css` | 新增 3 行流动卡墙动画、`yffm-shield-card` 完整盾形卡样式及居中入口/大厅布局。 | `edaac65eedf2159f` |
| `client.js` | 重做登录页流动卡墙与居中入口、移除大厅公开方式下拉、揭晓阶段改为 YFFM 盾形球员卡展示。 | `b8c69dc1dc0d2adf` |
| `game.test.js` | 更新引擎测试以验证首次猜对立即揭晓与双跳过/超时自动揭晓。 | `1b21b5ec47f5b1d5` |
| `research/release.test.js` | 适配首次猜对立即揭晓断言，并补充校验 `/frame/{s|a|b}-plate` 返回 200。 | `c4da3bd615e80d3a` |
| `ui.test.js` | 校验 `mode.showcase` 安全字段、无 `#rules` 下拉、无旧标语、含盾牌 `plate` 与 `#entry-backdrop`。 | `8c7515f9ac96381b` |
| `smoke.mjs` | 适配流动卡墙入口截图、单模式建房、首次猜对/双跳过立即揭晓盾牌卡与 `reveal.png` 截图。 | `59d1eb15358aad6e` |

## 验证结果

- `node --check engine.js server.js client.js smoke.mjs`：全部通过。
- `npm test`（`node --test`）：**15 / 17 通过**（含 `B05` 全部 3 项测试、更新后的 `game.test.js`、`ui.test.js` 与 `release.test.js` 逻辑测试；另 2 项校验主仓 `../../` 资源的用例需在完整宿主环境复验）。
- **注意**：启动测试服务时如已有旧 `node server.js` 在运行，请先 `Ctrl + C` 重启 `npm start`（使 `server.js` 新加的 `/frame/*-plate` 和 `mode.showcase` 生效），再刷新浏览器即可看到最新入口卡墙与盾形球员卡。

## 建议的 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/engine.js apps/career-table/server.js apps/career-table/index.html apps/career-table/style.css apps/career-table/client.js apps/career-table/game.test.js apps/career-table/ui.test.js apps/career-table/smoke.mjs apps/career-table/research/release.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B06-entry-wall-and-shield-reveal.md
git commit -m "career-table(B06): single reveal rule, YFFM shield reveal card, and flowing card-wall entry screen"
```
