# B18 · 按 YFFM 正式内容配置校准主位置

`career-table-B18` · 2026-12-06 · 接续 [B17](B17-primary-role-consistency.md)。有关主位置的数据来源以本轮为准。

## 为何 B17 的全库检查仍有偏差

YFFM 的[主服务入口](../../../devtool/server.js)在启动时加载[内容配置](../../../versus/ydl-content-store.js)，注册已发布卡片，并将运营调整应用到内存球员库。球员详情显示调整后的 `player.role`，副位置使用 `secondaryRole`。B17 的实现和测试都直接读取基础模块 `player-pool.js`，漏掉了启动时的调整。比对同一份基础数据无法发现这个问题。

## 核对结果

| 卡 ID | 球员 | 基础位置与 B17 | 正式内容生效后的主位置 |
|---|---|---|---|
| `s4-fc26-231443` | 登贝莱 | ST | RW 右边锋 |
| `s4-fc26-209331` | 萨拉赫 | RM | RW 右边锋 |
| `s4-retired-paolo-maldini` | 保罗·马尔蒂尼 | LB | CB 中后卫 |

按 ID 匹配研究清单 567 张，全部主位置与研究初始记录一致。559 张发布题中，修正上述 3 张及马尔蒂尼的消歧文本。米兰双人提示分别为“位置 CB · 1968 年生”和“位置 CB · 1960 年生”。轨迹、别名、卡画、抽题范围和 8 张暂缓卡保持原状。完整映射、输入摘要与差异见 [主位置清单](../research/primary-roles.json)。

## 来源与时效

对照 [正式服交接索引](../../../handoff/LATEST.json)所指的 `YFFM1-production-source-20261202-144713.zip`，SHA-256 为 `d053b19056bfd42e429312199d9c047a009576fb679d9a40b7bfd6a896bd001f`，已与随包校验文件比对。包内 `handoff/production-content/` 的两份内容配置与工作区 `data/production/worlds/season-01/` 的对应文件逐字节摘要一致。分别使用包内代码和配置、工作区代码和配置重建，567 个 ID 的结果完全吻合。来源时间为 2026-12-02，未读取 NAS 当日在线内容。导出的主位置表固定在发布时，运营后续调整需要同步。

## 如何更新

从主游戏对应版本取得 `ydl-content-overrides.json` 和 `ydl-player-card-studio.json` 的配套副本，指定其目录。以下示例使用本轮核验过的目录，从小游戏根目录执行。可先加 `--check` 只检查是否一致。内容摘要有变化时也会提示重新核对。

```powershell
$env:YFFM_ROLE_SOURCE_DIR = (Resolve-Path '../../data/production/worlds/season-01').Path
node research/export-primary-roles.mjs $env:YFFM_ROLE_SOURCE_DIR
node research/release.mjs
npm test
```

[导出程序](../research/export-primary-roles.mjs)仅复制两份内容配置到临时目录，用主游戏的加载逻辑应用调整，等待迁移写入结束并清理副本。它不读取账号、球队存档或凭据。检查差异后将 `research/primary-roles.json` 和 `released.json` 配套发布，重启小游戏实例。服务端发现位置表与题库不一致时拒绝启动。测试默认从上述本机目录独立重建，未配置来源且默认目录不存在时仅跳过独立重建一项。完整验收需指定来源，确认跳过数为零。

## 验收

完整工作区 `npm test` 21/21 通过，零跳过。逐题检查主位置、开题消歧、50 秒与 20 秒边界、揭晓与卡面。两次生成发布文件逐字节一致。Edge 双人五题通过。另在临时实例固定三张卡并推进时钟，桌面与 360px 手机均显示正确位置，马尔蒂尼无重复提示，输入草稿保留。未修改主项目内容配置、NAS 或正式世界。原 49399 服务未重启。

## 文件校验

| 文件 | SHA-256 前 16 位 |
|---|---|
| `bank.js` | `5ed12b5260e0edd7` |
| `card-catalog.js` | `90f9a9173e1da106` |
| `research/export-primary-roles.mjs` | `e2a0eaac85fe565b` |
| `research/primary-roles.json` | `9b9c936e609f221e` |
| `research/release.mjs` | `6536c5bbfa1aed4b` |
| `released.json` | `2c7957bc497eb2b8` |
| `game.test.js` | `56d159852e045871` |
| `research/README.md` | `87fd5f4eaf8655db` |
| `FRONTEND_HANDOFF.md` | `38e396f476848a0f` |
| `SERVER_HANDOFF.md` | `fa9257cc3abd7e0e` |
| `baselines/INDEX.md` | `16467b14cbc87b78` |
