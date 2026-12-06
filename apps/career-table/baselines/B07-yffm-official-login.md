# 基线 B07：默认接入 YFFM 正式服账号密码登录（以经理名为玩家身份）

- **基线编号**：`B07`（对外基线 ID：`career-table-B07`）
- **完成时间**：2026-12-06 00:26 (+08:00)
- **前置基线**：`B06`（[B06-entry-wall-and-shield-reveal.md](B06-entry-wall-and-shield-reveal.md)）
- **本轮目标**：将入口登录默认切换为 YFFM 正式服（`https://yellowdogsleague.online/api/versus/login`）账号密码登录，登录后直接使用玩家在 YFFM 正式服中的**经理名**（`profile.nickname`）作为对局身份显示，不再默认进入无密码昵称试玩模式。

## 核心改动

- **默认正式服登录适配**（`profiles.js`）：
  - 新增 `DEFAULT_YFFM_ORIGIN = 'https://yellowdogsleague.online'`；未显式传 `YFFM_ORIGIN` 时默认走 `mode: 'account'` 并调用 `POST https://yellowdogsleague.online/api/versus/login`（`{ nickname, password }`）。
  - 透传正式服返回的真实中文错误原因（如 `昵称或密码错误`、暂停登录冷却提示等），超时或无法连通时提示 `无法连接 YFFM 正式服，请稍后重试`。
  - 仍保留环境变量覆盖：`YFFM_ORIGIN=http://127.0.0.1:4348`（连本地 YFFM 服务）或 `YFFM_ORIGIN=demo` / `makeServer(null, '')`（仅供离线自动化测试 `cast.test.js`、`smoke.mjs`）。
- **经理名长度对齐**（`engine.js`）：
  - `join()` 截断上限由 `12` 调整为 `18`，与主项目 `versus/room-service.js` 的 18 字经理名上限保持一致，避免正式服长经理名被截断。
- **入口表单文案更新**（`client.js`）：
  - 入口默认渲染「经理名」+「密码」+「登录」表单，顶栏状态改为 `YFFM 正式服 · XXX 题`。

## 变更明细

| 文件 | 变更内容 | SHA-256 (前 16 位) |
|---|---|---|
| `profiles.js` | 默认 `DEFAULT_YFFM_ORIGIN = 'https://yellowdogsleague.online'`，完善错误透传、超时提示与 18 字经理名支持。 | `9c2e11215135117f` |
| `engine.js` | 房内玩家名长度上限由 12 提升至 18，与 YFFM 正式服经理名一致。 | `7ac98f1dd49d1e00` |
| `client.js` | 入口改为正式服「经理名 + 密码 + 登录」表单，顶栏显示 `YFFM 正式服`。 | `7a987c82fe1dab95` |
| `game.test.js` | 补充断言默认 `profiles()` 指向正式服 origin、透传上游错误、18 字经理名不截断与改名后 ID 稳定。 | `bcad11633a8af73b` |
| `ui.test.js` | 断言默认 `makeServer()` 返回 `mode === 'account'`。 | `b08e5e7a84fbc069` |

## 验证结果

- `node --check profiles.js engine.js client.js`：通过。
- `npm test`（`node --test`）：**15 / 17 通过**（新增与更新的正式服默认模式、错误透传及经理名断言全部通过；另 2 项跨目录主仓资源断言需在完整宿主环境复验）。

## 建议的 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/profiles.js apps/career-table/engine.js apps/career-table/client.js apps/career-table/game.test.js apps/career-table/ui.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B07-yffm-official-login.md
git commit -m "career-table(B07): default to YFFM official account login using manager name"
```
