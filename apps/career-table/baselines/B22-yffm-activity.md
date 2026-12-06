# B22 · 猜球员限时活动

`career-table-B22` · 2026-12-06 · 接续 [B21](B21-waiting-friends-panel-and-invite-hook.md)。本地候选已验证，未部署 NAS，未修改正式世界。主服务为单实例。此次没有指定活动结束日期，角标持续显示至运营下线活动。

## 两个入口

- 主游戏首页和俱乐部导航显示“猜球员”与“限时活动”。主服务验证当前经理身份，签发小游戏会话，以同源内嵌页打开。主游戏账号凭据不会放进网址或传给内嵌页。返回 YFFM 后刷新联赛资料。嵌入页和独立页分别记住当前标签的房号。
- 上线目标为 `https://yellowdogsleague.online/mini-game/`，由主服务直接处理。独立页使用 YFFM 账号密码登录。无需改 DNS、隧道或增开端口。两端按同一账号 ID 识别玩家，使用同一个房间表、邀请码、邀请和每日统计。现有五题、80 秒、题池、别名与位置线索不变。
- `devtool/server.js` 挂载 `activity.js` 与现有小游戏服务。主页面使用 `POST /api/versus/mini-game` 处理 `open/activity/acceptInvite/declineInvite`。小游戏自身使用 `POST /mini-game/api`。资源按相对路径请求。独立运行 `npm start` 仍是调试服，不共享主服房间，不发正式奖励，也不模拟邀请成功。

## 邀请

从等人页选经理，服务端验证发起方席位、目标身份与房间空位。接收方在可见页面约每 3 秒检查待处理邀请，右下角直接接受或拒绝，不产生站内信。弹窗沿用更新公告的背景、正文与按钮样式，公告打开时依然可操作。多个邀请逐个展示，同房同目标重复发送会合并，邀请两分钟后失效。接受时先占席再打开房间，已满、过期或已处理的邀请不能再接受。两端都可以发出与接收邀请。浏览器关闭期间没有系统级推送。

## 奖励与存档

| 北京时间当日结果 | 金币 | 礼包 |
|---|---:|---|
| 前 10 胜 | 每场 500 | 每场 1 个 `private-mixed` 私有池全位置随机礼包 |
| 前 10 负 | 每场 500 | 无 |
| 平局或对应结果超过上限 | 0 | 无 |

胜负分别计数，每人每天最多 10,000 金币与 10 个礼包。所有完赛记录均计入当日场次。服务端在第五题结果确定时按比分和完成时间结算，归属日按 UTC+8。未完赛不结算。计时在断线后继续，超时照常判定。没有同对手次数限制。大厅显示每日战绩，终场显示本局所得。

- 主世界的 `miniGame.days[day][managerId]` 保存场次、胜负平、应得金币和礼包数。`miniGame.matches` 保存每场回执、双方比分及奖励，按房间实例的随机 ID 和局号去重。`miniGame.pending` 保存尚未建队经理的待到账奖励。建队完成后自动转入钱包和背包，上限按比赛归属日计算。记录暂不自动清理。
- 钱包、流水、礼包背包和活动记录经主游戏同一次保存写入 `core/packs/ledger`。重复轮询或再战不会重复发放同场奖励。写盘报错撤销本次内存变更并重试。回执随正式世界备份恢复。房间、邀请、会话和未落盘对局在进程重启后失效。正常维护先等活动对局结束。该版本未实现多实例共享或进程崩溃后的对局恢复。
- 自动发奖仅由主服务计算。两个入口均无需客户端申领奖励。上线前先在候选世界核对当日统计、钱包变动和背包。切勿把演示存档覆盖正式世界，详见 [服务器交接](../SERVER_HANDOFF.md)。

## 本地验收与候选包

在小游戏目录运行 `node activity-preview.mjs` 启动临时世界，控制台显示随机回环地址。分别打开其 `/versus/` 与 `/mini-game/`，虚构账号为“北看台经理”和“南看台经理”，测试密码均为 `local-fixture-password`。四小时或 Ctrl+C 后关闭并清理。仅用于本地。

- 完整工作区 `npm test` 30/30 通过，零跳过。主仓资源发放专项 3/3 通过。活动专项覆盖真实主服务注册建队与双入口、接受/拒绝、邀请到期与满房、两局连战、重复轮询、分片存档重载、双方各 11 胜 11 负 1 平、跨日、保存失败重试，以及未建队奖励补发。
- 基于 [12 月 2 日交接源码](../../../handoff/LATEST.json)（`2c28e22153b852d6f820ea28c536c7afcd127c99`）在独立目录构建通过，活动专项 3/3 通过。运行 `node activity-smoke.mjs`，Edge 验证手机独立页与桌面主游戏的真实登录表单、导航免登录、双向邀请、五题结算、双方奖励及弹窗位置和字体。测试需要 Playwright，可设置 `PLAYWRIGHT_MODULE`。截图在主仓 `outputs/career-quiz/b22/`。全部账号和世界为测试生成。
- 同目录的 `career-table-B22-candidate.zip` 是活动增量包，含主仓补丁、小游戏运行文件、素材与校验清单。部署前核实 NAS 当前主版本，在对应主仓的独立检出目录校验包和 `main.patch`，运行 `git apply --check` 后应用补丁并复制包内 `apps/career-table/`。不要覆盖主分支其他改动。部署工具按已提交文件打包，需要将补丁和运行文件纳入候选提交。验证 NAS 候选镜像确实包含小游戏及主仓素材，再按既有发布流程切换。当前未执行提交、推送或部署。NAS 镜像构建、公网、真实玩家入账仍待候选验收。

## 工作区文件校验

| 文件 | SHA-256 前 16 位 |
|---|---|
| `devtool/server.js` | `03a1c9cfba99d4a7` |
| `devtool/nas_release_ssh.py` | `3c198c637587370b` |
| `versus/public/index.html` | `4f129c453f64cfba` |
| `versus/public/app.js` | `4dd91be1c1775549` |
| `versus/public/club-navigation.js` | `d7fa55598fe8900c` |
| `apps/career-table/activity.js` | `bea8c2b953312b71` |
| `apps/career-table/rewards.js` | `8af5befebf5e92e4` |
| `apps/career-table/invite-ui.js` | `cd7dbaf511afb653` |
| `apps/career-table/friends.js` | `be3751345426f069` |
| `apps/career-table/server.js` | `eeccac633389cd03` |
| `apps/career-table/index.html` | `06831ad790cbcb89` |
| `apps/career-table/client.js` | `30600ce5e3e72369` |
| `apps/career-table/style.css` | `0d8387df4edb3748` |
| `apps/career-table/activity-fixture.mjs` | `2ec6fb8bd1cc6f7e` |
| `apps/career-table/activity.test.js` | `72e7d4603c3435b2` |
| `apps/career-table/activity-smoke.mjs` | `f6295d770214baa6` |
| `apps/career-table/activity-preview.mjs` | `949b3f4c025a9de6` |
| `apps/career-table/friends.test.js` | `8a13ada5af34eec2` |
| `apps/career-table/ui.test.js` | `1486741e9cc81799` |
| `apps/career-table/README.md` | `6c0c2af951eaeb5c` |
| `apps/career-table/SERVER_HANDOFF.md` | `e2d05c3d7e11bcf8` |
| `apps/career-table/FRONTEND_HANDOFF.md` | `2954d3c8a886611c` |
| `apps/career-table/baselines/INDEX.md` | `433f245b4c9f55c3` |
