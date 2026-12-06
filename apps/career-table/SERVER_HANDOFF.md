# YFFM 服务器与正式服存档交接

**B22 更新**　[活动接入与奖励](baselines/B22-yffm-activity.md)采用主服务挂载 `/mini-game/`。主服务负责校验身份并写入世界的 `miniGame`、钱包、流水和礼包背包，内嵌和独立网址共用该实例。无需新增域名或 NAS 端口。本轮只验证了本地候选，未上线。后文有关独立进程、HTTPS 登录适配与不写世界的说明适用于单独运行 `npm start` 的调试模式。

面向在 `D:\YFFM1\apps\career-table\` 接手开发的 AI 和维护者。整理于 2026-12-06，小游戏当时的基线为 [B12](baselines/B12-login-centering-and-wall-fill.md)。后续先查 [基线索引](baselines/INDEX.md)。本文按仓库部署脚本和服主交接记录整理，未连接 NAS 核查当天运行状态。

**主足球游戏的正式世界保存在 NAS。轨迹俱乐部是独立的 Node.js 服务，通过主游戏的 HTTPS 接口验证经理身份，房间与比分只在小游戏进程内存中。开发小游戏不需要挂载、复制或修改正式服存档。**

## 先分清操作对象

| 对象 | 入口与位置 | 数据归属 |
|---|---|---|
| YFFM 主游戏正式服 | 公网 `https://yellowdogsleague.online`，经 Cloudflare Tunnel 到 NAS 的 `127.0.0.1:4348` | NAS 的 `/vol1/yffm1-production/world/`，包含正式账号和联赛进度 |
| NAS 主游戏候选版本 | 发布管理器使用端口 `4349`，容器 `yffm1-release-test` | 独立世界副本。历史迁移演练也使用过 4349，先核对实例标签和挂载。副本可能含真实玩家数据 |
| Windows 主项目 | `D:\YFFM1\`，历史运行目录为 `data/production/worlds/season-01/` 和 `data/production/ops/` | 本机资料有自己的时间点。没有证据表明它与 NAS 实时同步 |
| 轨迹俱乐部 | `apps/career-table/`，默认监听 `127.0.0.1:49397`，用 `PORT` 改端口 | 本地题库和静态素材，运行时房间与会话在内存中。49398、49399 是此前审阅使用的临时端口 |
| 主项目源码交接包 | 根目录 [handoff/LATEST.json](../../handoff/LATEST.json) 指向 ZIP 和版本记录 | 包含源码与资源，明确排除运行存档和凭据。仅靠解压 ZIP 无法续服 |

[第 77 阶段交接](../../handoff/77-NAS-OWNERSHIP-ANCHOR-20261202.md)记录服主于 **2026-12-02** 确认主游戏部署到 NAS，当时提交为 `2c28e22153b852d6f820ea28c536c7afcd127c99`，比赛内核为 `4.0.0-prototype.30`。这条记录只证明当时的部署。小游戏的 B 编号与主游戏发布版本分别管理。仓库内未找到小游戏已部署 NAS 或已启用子域名的确认记录。

## 主游戏怎么开服和关服

按 [systemd 单元](../../deploy/nas/yffm1.service)、[监管脚本](../../deploy/nas/yffm1-supervisor)和[容器创建脚本](../../deploy/nas/create-game)，`yffm1.service` 依赖 Docker 和正式数据卷。时区为 `Asia/Shanghai`。容器镜像承载程序，宿主卷承载可写数据。

1. 先启动 `yffm1-production-game`。监管脚本等待本机 4348 的 `/api/health` 返回正式环境标签 `YFFM1 Production` 且 `publicOnly` 启用。
2. 再启动 `yffm1-production-tunnel`，等待本机 49348 的隧道就绪检查通过。49348 只供隧道检查。排查公网故障时先区分源站健康与隧道连通性。
3. 正常关服先停隧道，随后通过 `ops/stop.request` 请求游戏保存，等待进程退出且请求文件被消费。若未收到保存确认，关服会报错。需要维护时使用既有 NAS 控制流程，避免直接强杀容器或手动删除请求文件。
4. [NAS 控制台](../../deploy/nas/ui/)与[控制程序](../../deploy/nas/yffm1)负责主游戏运维。Windows 的 [旧控制台说明](../../handoff/72-PRODUCTION-RESTORE-20261127.md)只适用于对应的本机环境。`yffm1-recap.timer` 定期检查赛后结算并用于生成战报，其周期不能用于推断整服备份频率。

## 存档在哪里，恢复时要保留什么

下表路径均相对 **NAS 宿主目录 `/vol1/yffm1-production/`**。正式容器内 `/world` 对应宿主的 `world/`，`/ops` 对应 `ops/`。续服以**同一时间点的整个 world 目录**为单位，表中列的是定位线索，实际目录可能有其他配套文件。

| 路径 | 用途与注意事项 |
|---|---|
| `world/versus-accounts.json` | 主游戏账号库。需要与同一世界配套恢复，不要把内容贴进聊天、提交到 Git 或复制到小游戏目录 |
| `world/yellowdogs-league.json` | 联赛状态入口。启用分片后，单独复制此文件不足以恢复完整世界 |
| `world/yellowdogs-league.json.shards/` | `manifest.json` 及其引用的分片共同构成状态，涵盖联赛、球队资产、比赛等。保留完整目录，避免跨时间点拼接 |
| `world/yellowdogs-league.json.live/`、`world/yellowdogs-league.json.v4-schedule/` | 直播检查点与 V4 赛程相关状态。如已生成，随世界一并保留 |
| `world/player_profiles/`、`world/ydl-content-overrides.json`、`world/ydl-player-card-studio.json` | 运营卡画与球员内容配置，使用对应时间点的版本 |
| `ops/` | 运行控制文件。其生命周期独立于世界快照，部署配置与凭据由服主另行保管 |
| `snapshots/releases/<切换编号>/` | 发布切换前生成的 `world/` 副本和逐文件 `checksums.json`，与活动世界位于同一 NAS 根目录 |
| `releases/state.json`、`releases/transaction.json` | 记录当前版、上一版、候选版及切换事务。事务文件按流程生成和清理，交由发布管理器处理 |

## 发布、回滚与灾难恢复

依据 [发布管理器](../../deploy/nas/publish/manager.py) 的 `stage_world`、`backup`、`switch` 和 `restore_copy`。

- **测试候选版本**使用隔离副本。脚本优先从上一次切换留存的备份准备测试世界，首次可取迁移归档。测试中的球队、余额或赛程可能落后于正式服。
- **发布候选版本**先核对候选镜像和健康状态。在线切换前检查正在直播及已排定的直播，并检查卷空间。存档关服后复制完整世界，对比源与副本的逐文件摘要，写入校验表，再用新镜像启动并验证健康。正常发布沿用正式世界，测试期间的改动留在副本里。
- **回滚会同时回退程序和世界。** 管理器先备份切换前的世界，再恢复所选旧版本关联的快照。快照之后的注册、交易、比赛和结算可能从活动世界中消失。遇到“只撤回前端改动”的需求，先确认影响范围，避免触发整服回滚。
- **恢复演练**先确认目标时间、匹配的镜像或源码版本、完整世界和校验表。在隔离目录恢复并校验，核对账号与球队关联、赛季轮次、资产及直播队列后，再由服主决定是否切换。发布快照的校验覆盖 `world/`，不涵盖所有部署配置。异地备份、保留期限、最近一次成功备份及恢复演练日期均需另行核实。

## 小游戏与正式账号的边界

[登录适配器](profiles.js)在正常启动且 `YFFM_ORIGIN` 未设置或为空时，默认连接 `https://yellowdogsleague.online`。玩家从小游戏提交账号与密码，小游戏服务端向主服 `/api/versus/login` 验证身份，再尝试读取球队名称和徽章。小游戏签发自己的会话，主服账号库由主游戏管理。**本机页面也可能连接正式身份服务，做界面测试时显式选择 demo，并只用虚构资料。**

[小游戏服务](server.js)按进程维护会话与房间。会话有效期 24 小时，房间无活动超过 30 分钟后在请求处理中清理。浏览器标签页用 `sessionStorage` 记住小游戏会话与房号。刷新可以找回仍有效的房间，服务重启后邀请码、对局、比分和会话均失效。同一场对局的两人需要连接同一实例。单独调试模式不结算主联赛奖励。

B18 起，主位置按正式内容配置加载后的 YFFM 球员库导出。部署小游戏时将 `research/primary-roles.json` 与 `released.json` 配套交付，仅供服务端读取。主游戏调整主位置后按 [B18 更新流程](baselines/B18-effective-yffm-roles.md) 重新导出并验证，小游戏无需读取正式世界目录。

题目来自 `released.json`，卡面与队徽按 [卡面适配器](card-catalog.js)及服务端静态白名单读取本地资源，包含对主仓 `../../versus/` 和卡画目录的引用。迁移时要保留依赖的相对路径。`private-assets/`、`profiles.sqlite` 是旧原型遗留文件，保留在本地，不经 HTTP 提供。本文、研究记录和备份也无需加入静态白名单。

### 只审阅小游戏时

在单独的 PowerShell 窗口执行以下命令，端口选本机空闲值。环境变量仅作用于该窗口及其子进程。关闭实例前留意是否还有测试对局。

```powershell
Set-Location 'D:\YFFM1\apps\career-table'
$env:YFFM_ORIGIN = 'demo'
$env:PORT = '49400'
npm start
```

浏览器访问 `http://127.0.0.1:49400/`。可在另一窗口用下列只读查询确认模式，预期为 `demo`。本机邀请链接仅在能访问该实例的环境中有效。

```powershell
(Invoke-RestMethod 'http://127.0.0.1:49400/api' -Method Post -ContentType 'application/json' -Body '{"action":"mode"}').mode
```

若未来要在 NAS 上线小游戏，建议使用独立服务、独立端口和单独的 HTTPS 主机名，保留主域名到 4348 的既有路由。公网实例使用正式账号模式，按需只读提供静态资源。无需接入主世界卷、主服运维目录或发布快照。具体子域名、服务单元和转发配置待部署时确定。

## 接手时先确认

1. 确认任务涉及本地演示、NAS 候选、主游戏正式服还是将来的小游戏公网实例。记录环境标签和版本日期，避免从端口号或本机文件时间推断线上版本。
2. 仅改小游戏时，在本目录测试并查阅 [README](README.md) 和 [基线索引](baselines/INDEX.md)。无需操作主游戏隧道、正式世界或发布控制台。
3. 涉及正式存档时，先与服主核对活动版本、备份时间和校验结果，以及是否允许停服或回退进度。向其他 AI 交接时只传脱敏后的状态、版本和校验结论。本文没有收录管理入口凭据、隧道授权、账号记录或存档内容。
