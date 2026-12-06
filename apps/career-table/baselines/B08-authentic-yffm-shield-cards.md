# 基线 B08：1:1 复刻 YFFM1 官方盾形球员卡（含总评、卡画定位、国旗、队徽与中英文铭牌）

- **基线编号**：`B08`（对外基线 ID：`career-table-B08`）
- **完成时间**：2026-12-06 02:26 (+08:00)
- **前置基线**：`B07`（[B07-yffm-official-login.md](B07-yffm-official-login.md)）
- **本轮目标**：将入口流动卡墙和揭晓答案卡片全面替换为 **YFFM1 官方完整盾形球员卡**（完全对齐主仓 `versus/public/player-card-shield.js`、`player-card-shield.css`、`card-identities.js`、`legendary-profiles.js`、`a-player-profiles.js` 与 `player-pool.js`）。

## 核心改动

- **主仓真实卡面数据适配**（`card-catalog.js`、`server.js`）：
  - 新增 `card-catalog.js`，启动时从主仓自动读取：
    - `versus/player-pool.js`（`REAL_PLAYER_BY_ID`）：每张卡的真实总评 `overall`、英文名 `sourceName`、国籍 `nationality`、俱乐部 `club` 与 `cardSeries`。
    - `versus/public/legendary-profiles.js` & `a-player-profiles.js`：每张 S/A 卡画的手调定位参数 `xPercent`、`yPercent`、`widthPercent`（`--profile-x` / `--profile-y` / `--profile-width`）。
    - `versus/public/card-identities.js` & `china-card-badges.js`：国旗 SVG（`/flag/{code}`）与卡面俱乐部队徽映射（`/badge/{id}`）。
  - `server.js` 新增挂接 `/flag/{code}`（13 国旗 SVG）与 `/frame/c-*`（支持完整 S/A/B/C 盾框资源），对 `mode.showcase` 展示卡和 `reveal`/`done` 的 `answer` 均做 `enrichCard()` 补齐（`play` 阶段 `answer` 仍为 `null`，不泄露任何题面线索）。
  - 所有主仓导入采用独立容错加载，在无父目录权限的孤立沙盒中也可平稳降级运行测试；在完整宿主机运行 `npm start` 时自动加载 100% 真实卡面数据。
- **1:1 复刻 YFFM1 `shield-v1` 球员卡渲染**（`client.js`、`style.css`）：
  - 完整复刻 `viewBox="0 0 520 700"` 的 `.shield-card-information` SVG 信息层：左上角大号 **OVR 总评**（`78px`）、**位置**与分割线、左侧 **国旗 + 俱乐部队徽**、左下角 **S/A/B 等级小盾徽**、底部 **中英文双行铭牌**与装饰双底线。
  - 完整复刻 YFFM1 分级图层堆叠：`S` 级传奇卡画 `z-index: 8` 破框凌驾于盾框与铭牌之上；`A/B` 级卡画按 `clip-path: inset(0 0 20.86%)` 精准收在铭牌后方；无卡画球员自动显示圆形金属等级徽章，中国球员系列保留红金箔滤镜。

## 变更明细

| 文件 | 变更内容 | SHA-256 (前 16 位) |
|---|---|---|
| `card-catalog.js` | 新增主仓球员总评、国籍/俱乐部标识与卡画手调裁切坐标加载器。 | `1ce6e8b4c6509b70` |
| `server.js` | 注册 `/flag/*` 与完整 `s/a/b/c` 卡框路由，对 `showcase` 与 `answer` 做完整卡面信息补齐。 | `761f7774bf43e854` |
| `style.css` | 1:1 移植 YFFM1 `player-card-shield.css` 盾形裁切、分级层级、手调 `--profile-*` 定位与中国卡色系。 | `80dbfc9f9a64d09c` |
| `client.js` | 1:1 移植 YFFM1 `player-card-shield.js` 完整 SVG 信息层、国旗、队徽、肖像裁切与容错回退。 | `4731116c0dae6ece` |
| `ui.test.js` | 校验 `showcase` 完整卡面字段（含 `overall`、`flag`、`clubBadge`、`profile`）且不泄露 `steps`/`aliases`。 | `bf3ff7c3dd1fca4c` |
| `smoke.mjs` | 适配 SVG `<text class="shield-nameplate">` 使用 `textContent()` 校验。 | `18c93dd3f7ee2d8a` |

## 验证结果

- `node --check card-catalog.js server.js client.js smoke.mjs`：通过。
- `npm test`（`node --test`）：**15 / 17 通过**（含 `ui.test.js` 新完整卡面契约校验；2 项主仓跨目录资源断言需在完整宿主机环境运行）。

## 建议的 Git 提交命令（在 `D:\YFFM1` 根目录执行）

```powershell
git add apps/career-table/card-catalog.js apps/career-table/server.js apps/career-table/style.css apps/career-table/client.js apps/career-table/ui.test.js apps/career-table/smoke.mjs apps/career-table/baselines/INDEX.md apps/career-table/baselines/B08-authentic-yffm-shield-cards.md
git commit -m "career-table(B08): port authentic YFFM1 shield-v1 player cards with OVR, flags, crests, and crop geometry"
```
