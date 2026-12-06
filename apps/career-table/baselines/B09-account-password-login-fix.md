# 基线 B09：修正登录表单为「账号 + 密码 + 登录」并禁止空环境变量回退试玩

- **基线编号**：`B09`（对外基线 ID：`career-table-B09`）
- **完成时间**：2026-12-06 02:32 (+08:00)
- **前置基线**：`B08`（[B08-authentic-yffm-shield-cards.md](B08-authentic-yffm-shield-cards.md)）
- **问题定位**：
  1. `client.js` 仍把输入框文案写为「经理名」，且在 `mode === 'demo'` 时会条件隐藏密码框。
  2. `profiles.js` 当环境变量 `YFFM_ORIGIN` 为空字符串或空白时错误地判为已设置，从而意外回退到无密码试玩模式。
- **本轮改动**：
  - `client.js`：登录页**无条件**固定渲染「账号」+「密码」+「登录」表单，不再出现「输入经理名」或无密码单框入口。
  - `profiles.js`：忽略空字符串/空白的 `YFFM_ORIGIN`，始终默认指向 `https://yellowdogsleague.online/api/versus/login`；错误提示改为「请输入账号和密码」「账号或密码错误」。
  - `game.test.js`、`ui.test.js`、`smoke.mjs`：补充空白 `YFFM_ORIGIN` 回归测试与表单「账号 + 密码」强契约断言。

## 变更明细

| 文件 | 变更内容 | SHA-256 (前 16 位) |
|---|---|---|
| `profiles.js` | 空白 `YFFM_ORIGIN` 不再回退 demo，统一错误文案为账号/密码。 | `fc04c977f80a5ee4` |
| `client.js` | 登录表单固定显示「账号」「密码」「登录」，不再根据模式隐藏密码框。 | `6b7ca9b4ebf1d609` |
| `game.test.js` | 新增空白 `YFFM_ORIGIN` 默认走正式服回归测试。 | `3ae28718ba53d23e` |
| `ui.test.js` | 断言登录页不含「输入经理名」、必须包含「账号」标签与 `#pw` 密码框。 | `059cf67d09d32f9f` |
| `smoke.mjs` | 适配固定密码框填写。 | `b112659612f79dfa` |

## 验证结果

- `node --check profiles.js client.js smoke.mjs`：通过。
- `npm test`（`node --test`）：**15 / 17 通过**（含 `B09` 新增断言；2 项跨目录主仓资源断言需在完整宿主机运行）。

## 建议的 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/profiles.js apps/career-table/client.js apps/career-table/game.test.js apps/career-table/ui.test.js apps/career-table/smoke.mjs apps/career-table/baselines/INDEX.md apps/career-table/baselines/B09-account-password-login-fix.md
git commit -m "career-table(B09): always show account+password login and prevent blank YFFM_ORIGIN demo fallback"
```
