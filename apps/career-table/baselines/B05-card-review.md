# B05 · 剩余 238 张球员卡复核

2026-12-05 · `career-table-B05` · 接续 [B04](B04-ui-copy-simplification.md)

## 入库结果

| 范围 | 标准轨迹 | 精选轨迹 | 可抽取 | 暂缓 |
|---|---:|---:|---:|---:|
| 本轮 238 张 | 44 | 186 | 230 | 8 |
| 全库 567 张 | 280 | 279 | 559 | 8 |

原 329 题按卡 ID 比较，题目对象全部保持一致。本轮新增 1,376 个可见节点，1,374 个有中文队名。Rustavi、Savona 暂沿用原名。全库现用 517 种队徽，比 B04 增加 139 种。252 张有肖像，最长轨迹仍为 15 步。题面使用俱乐部代表徽章，同一俱乐部的不同年代可能共用现行标志。对外发布前仍需核实素材使用权限。

[离线报告](../research/report.html) 选择“B05 · 238 张”可查看逐卡结果，叠加状态和题面类型可筛选。展开卡片可查看原疑点、移除阶段、按序展示的队徽和资料链接。[暂缓清单](../research/withheld.json) 与抽题集合互斥。

## 复核与重建

- 以 `b05-input.json` 的原始 238 个 ID 为范围，比对姓名、出生日期、英德文履历、转会与出场资料、独立赛季表及补充来源。证据精度因人而异，历史阶段有时只到赛季。报告中的原始年份可能横跨外租，不能直接当作首秀日期。
- 按最后一家出道青训、参加成年比赛的预备队、实际出场的一队和租期排列。有母队出场依据才在外租后重列母队。只适合展示若干阶段的标为精选，可省略有争议的起点、中间阶段或末段，至少保留两个不同队徽。精选相邻节点不代表直接转会。标准题也不列全部童年梯队。
- [凯塞多的切尔西档案](https://www.chelseafc.com/en/news/article/chelsea-complete-moises-caicedo-signing)记载布莱顿联赛杯首秀、外租比尔肖特与回归。[热刺的凯恩档案](https://www.tottenhamhotspur.com/the-club/history/legends/harry-kane)可核对外租期间穿插的一队出场。[匈牙利足协](https://en.mlsz.hu/hir/ferenc-puskas-would-have-been-93-today)与[皇马档案](https://www.realmadrid.com/en-US/the-club/history/football-legends/ferenc-puskas-biro)支持普斯卡什采用 1927 年 4 月 1 日。其他资料按卡列在报告中。
- `b05.py` 仅对本轮 ID 应用别名和修正。`b05-decisions.json` 逐卡固定原始分析的校验值、节点下标、必要的类型或年份修订以及补证链接。输入变化后须重新核对。最终顺序和徽章仍须匹配 `approvals.json`。不得通过批量重签指纹消除差异。
- 在 `research/` 执行 `python batch.py`、`node release.mjs`、`python report.py`。第一步需要完整本地缓存和 Pillow，后两步可用已保存批次重建。原始采集和独立赛季记录保存在 `b05-observations.jsonl`、`b05-nft.json`，详见 [研究说明](../research/README.md)。图片哈希和来源见 [队徽清单](../badges/index.json)。
- 沿用 B04 的界面与对战协议，仅同步浏览器测试中复盘得分的预期文字。研究数据不进入公开静态资源目录，旧 3D 本地文件保留。仅刷新本地演示服务，未部署 NAS，未提交或打 Git 标签。

## 下轮补证

| 卡片 | 当前缺口 |
|---|---|
| 雅辛 | 早期队伍与青训性质，可靠成年阶段仅莫斯科迪纳摩 |
| 里卡多·博奇尼 | 独立队青训与退役后短暂复出记录 |
| 贝拉尔迪 | 共有权期间的租借性质，仅有萨索洛队徽 |
| 奥雅萨瓦尔 | 埃瓦尔青年租期后回归的梯队，皇家社会 B 队与一队同徽 |
| 费尔南多·佩罗特奥 | 罗安达早期阶段与贝伦人记录 |
| 宿茂臻 | 不同来源出生日期冲突，早期球队缺独立佐证 |
| 梅老鼠、HHD | 需要主项目提供实名映射或确认属于自定义卡 |

## 验证

在完整工作区重建两次，发布题库、报告和复核数据校验值一致。`npm test` 17/17 通过，覆盖分区、身份、同轨迹提示、队徽可读性与关键顺序。首次浏览器复验发现 B04 已简化复盘得分文字，同步断言后 `node smoke.mjs` 在 Edge 通过，包含手机 15 步轨迹、主题记忆、五题双人作答、揭晓、刷新、复盘、再战和重新加入。本地 49397 的模式接口返回 demo 和 559 题。验证覆盖数据一致性与游戏流程，未逐场复查所有球员的每场比赛。

## 文件校验

| 文件 | SHA-256 前 16 位 |
|---|---|
| `released.json` | `2c7957bc497eb2b8` |
| `badges/index.json` | `bbc610985ca42b58` |
| `research/approvals.json` | `c13fa576d5312433` |
| `research/alias-extras.json` | `42d76c93ae168a0c` |
| `research/labels.json` | `8ff59f2b5797a993` |
| `research/club-names-zh.json` | `70d414ed16979a2c` |
| `research/batch.py` | `6fa00715c6af8e2e` |
| `research/batch.json` | `5c40c8d48fe8bc2d` |
| `research/batch-audit.json` | `8df1e5c38c8cbec9` |
| `research/queue.json` | `16cfdca0644a22fa` |
| `research/evidence.json` | `d220423e5fe25088` |
| `research/withheld.json` | `d7e0514d5a3e0542` |
| `research/collect.mjs` | `7297958bf7d487f3` |
| `research/release.mjs` | `2c4400154e092ca9` |
| `research/release.test.js` | `f41025dd479258bf` |
| `research/report.py` | `6f3eac8d3df067a2` |
| `research/report.html` | `c2287f766b285487` |
| `research/README.md` | `8e2eefcf6c2cdb8c` |
| `FRONTEND_HANDOFF.md` | `0aaaab330e125193` |
| `baselines/INDEX.md` | `fdc05873ca62f198` |
| `research/b05-decisions.json` | `439706ea30c0a2d5` |
| `research/b05-input.json` | `f64f9f5f3ea31372` |
| `research/b05-nft-links.json` | `1e4c3b60f6b7cfe6` |
| `research/b05-nft.json` | `8144f169fe4eaf74` |
| `research/b05-nft.mjs` | `d0bc4caa96f6927a` |
| `research/b05-observations.jsonl` | `e22c161e2010df4c` |
| `research/b05.py` | `1b182c68de8c7497` |
| `research/b05.test.js` | `477a0dbd08553d60` |
| `smoke.mjs` | `1ea53eda1c9cacb5` |
