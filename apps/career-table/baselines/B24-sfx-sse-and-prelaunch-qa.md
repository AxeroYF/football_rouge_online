# B24 · 纯代码轻音效、SSE 实时推送升级与上线前全流程巡检

`career-table-B24` · 2026-12-06 · 接续 [B23](B23-inviter-profile.md)。本轮在不引入任何外部音频文件的前提下完成竞技手感升级（纯代码 Web Audio API 轻音效 + 房间轮询升级为 SSE 实时推送），并基于临时隔离 YFFM 实例注册 3 个测试账号完成桌面/手机、深浅双主题全流程端到端与逐页视觉巡检，修复 5 项界面与数据一致性问题。

## 1. 竞技手感与实时架构升级

### 纯代码合成轻音效（`sfx.js`）
- 零外部音频资产，纯 Web Audio API 合成克制、清晰的战术播报轻音效，并加入首次交互自动解锁与无环境降级保护。
- 顶栏新增 `#sound-toggle`（`音效 / 静音`），状态持久化于 `localStorage.ctSound`；静音状态经浏览器 `AudioContext` 探针验证零振荡器触发。
- 覆盖关键竞技节点：筛选/复制轻触（`tap`）、邀请提示（`invite`）、对手入房（`join`）、准备锁定（`ready`）、新轮开球（`roundStart`）、错答轻闷声（`wrong`）、对手出招轻提示（`oppGuess`）、跳过（`pass`）、50s/20s 线索解锁（`clue`）、最后 10 秒节拍（`tick`，最后 3 秒提音强调）、单轮猜中/被抢答/超时（`winRound` / `loseRound` / `timeout`）、终场胜/平/负（`matchWin` / `matchDraw` / `matchLoss`）。
- 操作微调：错答后桌面端自动保持 `#answer` 输入焦点并触发 `.is-wrong` 抖动，支持 `Escape` 快速清空草稿。

### 房间轮询升级为 SSE 实时推送（`server.js` / `activity.js` / `client.js`）
- 新增 `GET /events?code=<ROOM_CODE>&session=<SESSION>`（在主服挂载路径下自动对应 `GET /mini-game/events?...`），返回 `text/event-stream; charset=utf-8`、`Cache-Control: no-store, no-cache, no-transform` 与 `X-Accel-Buffering: no`（适配反代与 Cloudflare Tunnel）。
- 权限边界完整：无效会话返回 `401`，房间不存在或过期返回 `404`，非房内成员返回 `403`。
- 服务端在加入、准备、打字、猜词、跳过、发出/接受/拒绝邀请（经 `server.notifyRoom` 与 `activity.js` 联动）以及 50s 主位置线索、20s 国籍线索、80s 超时、6s 揭晓结束与打字态过期节点精确调度推送 `event: state`。
- 15 秒心跳保活（`: keepalive`）同时刷新 YFFM 活动在线态 `seen` 并在会话失效时主动推送 `event: auth` 断流；进程关闭与 `activity.close()` 均统一清理全部定时器与流句柄。
- 前端正常建连后关闭后台轮询（实测完整 5 轮对局 `POST /api { action: 'poll' }` 后台请求数 = **0**），断线或不支持 `EventSource` 时自动降级轮询同步并在切回标签页时自动重连。

## 2. 上线前全流程巡检与修复清单

通过独立临时 YFFM 世界（`activity-fixture.mjs` + 第 3 测试账号 `东看台经理`）使用 Playwright + Edge 实测双人 5 轮完整流程、跨端 `/versus/` 邀请弹窗、`/mini-game/` 内嵌与独立页、桌面 `1280×860` 与手机 `360×780`、深浅双主题并逐张检查 20 张截图，定位并修复以下 5 项问题：

1. **浅色主题 `/mini-game/` 子路径底图失效**：`style.css` 中 `html[data-theme="light"] .stadium-photo` 使用了根路径 `url('/stadium')`，已修正为相对路径 `url('./stadium')` 并加入 `ui.test.js` 防回归断言（禁止 `url('/`）。
2. **首次登录后 `#mini-daily` 延迟显示**：`activity.js` 中 `accounts.login` 返回体缺少 `daily`，导致首次登录大厅时每日战绩空白直至 3 秒后轮询补齐；已在 `accounts.login` 同步返回 `daily`，首帧立显。
3. **360px 手机端顶栏重叠**：加入音效按钮后，窄屏顶栏中 `.mode-pill` 与 `YFFM1 / 猜球员` 重叠；已在 `@media (max-width: 520px)` 隐藏 `.mode-pill`，保留简洁左右布局。
4. **手机端切页未回滚顶部**：在手机端大厅滚动到底部点击加入房间后进入等人页时保留了原滚动位置，导致顶部信息截断；已在 `showLogin` / `showLobby` / `enterRoom` 统一复位 `scrollTo(0, 0)`。
5. **360px 手机端计分板竖排折行与跳过按钮落单**：优化了 640px 以下计分板列宽、单行省略与不折行状态标签，以及单行紧凑的 `[输入框][提交][跳过]` 猜词栏；同时统一了 `.activity-daily` 与主视觉卡片风格，修正 `index.html` 浅色 `theme-color` 为 `#EEF3F8`。
6. **二次细节收口（移动端提示条 / 轨迹入场 / 揭晓文案 / 内嵌弹窗）**：
   - 手机端（`<= 640px`）`.kickoff-banner` 下移至屏幕底部安全区，不再遮挡顶部 80s 倒计时与玩家名；
   - 收紧生涯轨迹卡片 `.step-node` 依次入场节奏（单步 35ms 上限 10 步、时长 0.28s），15 站长轨迹 0.6s 内全显不拖慢抢答；
   - 揭晓阶段计分板胜出方由易误解的 `已锁定` 改为 `本轮猜中 ✓`，跳过方明确展示 `已跳过`；
   - 统一主服 `/versus/` 内嵌弹窗顶栏（`invite-ui.js`）为 `#111827` YFFM 视觉规范，补充 `猜球员 · 限时活动` 标识；在 `style.css` 映射 `--yffm-bg-surface-*` 变量使独立页浅色模式下的邀请浮层同步适配浅色，并接入收到邀请时的轻音效 `sfx.invite()`。

## 3. 验证结果

| 验证项 | 结果 | 关键指标 |
|---|---|---|
| `npm test`（含新增 `sse.test.js`） | **32 / 32 通过**（0 失败，0 跳过） | SSE 权限校验、即时推送、活动模式邀请联动全绿 |
| `node smoke.mjs`（独立试玩 Edge E2E） | **通过** | 卡墙、5 轮、刷新恢复、再战、返房全通过 |
| `node activity-smoke.mjs`（主服集成 Edge E2E） | **通过** | 双入口、右下角邀请弹窗、5 轮结算与双方奖励到账 |
| 全流程深度巡检（3 测试账号 · 20 截图） | **全部通过** | 0 报错 / 0 断图 / 0 横向溢出；SSE 实测延迟：打字 11ms、入房 43ms、揭晓 43ms、开局 62ms；后台轮询 = 0 |

## 4. 本轮文件校验（SHA-256 前 16 位）

| 文件 | SHA-256 前 16 位 |
|---|---|
| `apps/career-table/sfx.js` | `90cc8d25c4508ae5` |
| `apps/career-table/server.js` | `249bacf3f67f0b37` |
| `apps/career-table/activity.js` | `e22c6879ce326794` |
| `apps/career-table/client.js` | `abbba789f4e04320` |
| `apps/career-table/invite-ui.js` | `6c55a43b931d4346` |
| `apps/career-table/index.html` | `31dd17d9d864a850` |
| `apps/career-table/style.css` | `4e711dd4f6eae7d4` |
| `apps/career-table/sse.test.js` | `c44bbae7b8452cee` |
| `apps/career-table/ui.test.js` | `76068253701b2493` |
| `apps/career-table/activity-smoke.mjs` | `b8005f5d8a4c2f3d` |
