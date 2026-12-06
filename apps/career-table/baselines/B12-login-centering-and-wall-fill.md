# 基线 B12：修复登录框左偏问题并补全宽屏流动卡墙铺满

- **基线 ID**：`career-table-B12`
- **日期**：2026-12-06
- **前置基线**：`career-table-B11`（[B11-lobby-and-waiting-room-redesign.md](B11-lobby-and-waiting-room-redesign.md)）
- **问题定位**：
  1. `B10` 引入 `.arena-stack { flex-direction: column; }` 位于样式表后部，覆盖了 `body.page-login #arena` 的默认横向主轴，导致 `justify-content: center` 仅垂直生效，而 `max-width: 390px` 的登录卡片在宽屏上紧贴最左侧。
  2. 入口背景流动卡墙每行单半段仅 8 张卡片（约 1312px），在 1920px+ 宽屏配合 `-7deg` 倾斜下，第 2 行反向流动轨迹右侧会出现截断空缺。

---

## 一、核心修复

- **`style.css`**：
  - 显式声明 `body.page-login #arena, body.page-login .arena-stack { flex-direction: column; align-items: center; justify-content: center; }`，并为 `body.page-login .stage-panel` 加上 `margin: 0 auto`、`max-width: 416px` 与 `backdrop-filter: none`，确保登录卡片在任意屏幕宽度下严格水平垂直正中。
  - 优化 `.entry-portal` 边距与绿光投影，同步调整流动卡墙动画时长（`72s / 84s / 94s`）匹配加宽后的轨道保持原有流畅速度。
- **`client.js`**：
  - `mountCardWall()` 将每行单半段卡片数量从 `8` 提升至 `16`（双倍无缝轨道共 `32` 张、宽约 5248px），彻底消除宽屏/超宽屏下三行卡墙右侧断层。
- **`ui.test.js`**：
  - 新增 `body.page-login .arena-stack` 居中规则防回归断言。

---

## 二、改动文件与 SHA-256 校验（前 16 位）

| 文件 | 变更摘要 | SHA-256（前 16 位） |
|---|---|---|
| `style.css` | 修复登录页 `.arena-stack` 居中冲突并优化登录卡片居中与卡墙速率 | `6f560eed24c686b0` |
| `client.js` | 每行卡墙单半段扩充至 16 张卡，消除宽屏第 2 行右侧留白断层 | `745dd01c0175b994` |
| `ui.test.js` | 新增登录页居中规则回归断言 | `bea851ba8668bdf5` |

---

## 三、验证与提交

- `node --check client.js ui.test.js` 通过；沙箱内 `npm test` **15 / 17 通过**（宿主机 17 / 17）。

```powershell
cd D:\YFFM1
git add apps/career-table/style.css apps/career-table/client.js apps/career-table/ui.test.js apps/career-table/baselines/INDEX.md apps/career-table/baselines/B12-login-centering-and-wall-fill.md
git commit -m "fix(career-table): B12 center login portal and fill ultrawide card wall"
```
