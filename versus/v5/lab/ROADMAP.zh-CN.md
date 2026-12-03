# V5 储备引擎开发记录

## 路线评估

以 `5145e7d` 的 Patch 35 建立对照。原路线按 Patch 33 编写，Patch 35 又调整了边路封传中、中卫跟跑与门将近柱保护，这些行为也需要覆盖。正式服继续按原有 V4 版本锁运行和更新；V5 首先在独立实验入口中验证。

1. **先建立可复现的对照。** 使用相同合成阵容、种子、主客场与战术预设。90 分钟比赛含半场换边、补时及体能消耗。180 秒片段适合调试，两种样本应分别统计。P95 记录并发度和 Node 版本，配对效果比较只使用相同比赛配置。
2. **空间场先只读，决策再消费。** 以世界坐标保存 21×14 网格，控场从双方到达时间估算，传球遮挡取决于出球点，进攻价值随攻向变化。原路线的 xT 缺少训练样本，首版称作启发式区域威胁值。0.15 ms 是待测目标；缓冲区复用无法单独证明整机零 GC。
3. **检查点要覆盖两次决策之间。** 0.2 秒物理推进，决策以整数 tick 计时。保存已选任务、阶段滞回和剧本分配，空间图按需重建。验收包括传球在途、交替批量推进、JSON 往返、半场换边和关闭录制。
4. **先保护规则，再替换选择。** 用真实行动候选与可达传球比较，在两侧统一使用球队局部坐标。定位球、越位判定、触球碰撞和门将规则应有独立回归；剧本通过参与者标识与生命周期关联到事件和回放。
5. **灰度与校准各有前置条件。** 相同 xG 口径用于比较两代引擎；重拟合须有独立种子留出集和足够射门样本。500 场引擎对局可衡量内部校准，真实比赛拟合另需有明确许可与坐标说明的跟踪数据。正式服切流属于后续发布决策。

## 基准口径

在仓库根目录运行 `node versus/v5/lab/benchmark.js --engine=v4 --matches=500 --workers=5 --out=versus/v5/lab/results/patch35-500.json`。射门诊断、射正、xG 和传球成功率分别沿用 V4 的诊断和报告器。三区占比以带球、传射、接球、拦截、抢断、二点球和扑救事件为样本，按该事件所属球队当时的攻向分区。终场体能统计仍在场的非门将球员。模拟耗时排除赛后指标归并，含比赛初始化。

## 本地开发入口

- `npm run dev:v5` 打开回放服务，默认地址为 `http://127.0.0.1:4315`。可选 V4 或 V5、同一种子和同一局部场景，逐次检查持球队员的选择、备选和球场空间值。
- `npm run test:engine:v5` 运行空间场、战术、两代存档、回放与统计契约测试。V5 在原测试输入上复用 Patch 35 的规则、比赛阶段、加时与点球、被动换人和球员效果用例。
- `npm run check:engine:v5-lock` 核对 V5 内核的完整依赖图。修改内核后用 `node scripts/v5-kernel.mjs --write` 更新本分支的清单。可用 `node scripts/v5-kernel.mjs --pack=outputs/v5/kernel-example` 将当前版本封存到新目录。
- `npm run friendly:engine:v5 -- --seed=demo --out=outputs/v5/friendly-demo` 以项目自带球员库、全新内存联赛和固定种子跑完一场本地友谊赛。指定 `--steps=500` 可保存中途存档，用 `node versus/v5/lab/friendly.js --resume=outputs/v5/friendly-demo/checkpoint.json --out=outputs/v5/friendly-finish` 恢复。存档校验引擎格式、源码 SHA-256 和锁定阵容摘要。
- `npm run benchmark:engine:v5 -- --matches=500 --workers=5 --out=outputs/v5/v5-500.json` 生成可复算的逐场数据。`node versus/v5/lab/compare.js --reference=versus/v5/lab/results/patch35-500.json --candidate=outputs/v5/v5-500.json --out=outputs/v5/comparison` 生成 JSON 与 Markdown。比较要求场数、固定种子、对阵和统计口径相同。

## 追踪数据与阶段阵型

空间跨度使用 SkillCorner 公开数据固定版本 `4340d274572876239c154c90bc507a9b3250a656`。在引擎坐标系 105 × 68 米内，每两秒测量十名外场球员的横向与纵向跨度。样本包含供应商对转播镜头外球员的估算。先按比赛和阶段取中位数，再对六场训练比赛取中位数，另外四场比赛只用于验证。高位防守阶段采用供应商的 high block 标签近似。权重按阶段加载，球员职责、战术板和具体球路继续影响目标位置。[SkillCorner 数据说明](https://github.com/SkillCorner/opendata/tree/4340d274572876239c154c90bc507a9b3250a656)

```powershell
python versus/v5/lab/fetch-skillcorner.py --out outputs/v5/skillcorner --matches 1874553 1886347 1899585 1925299 1927964 1953632 1959846 1986691 1996435 1996436 --tracking
python versus/v5/lab/calibrate-shape.py --input outputs/v5/skillcorner --train 1874553 1886347 1899585 1927964 1953632 1959846 --holdout 1925299 1986691 1996435 1996436 --out outputs/v5/shape-fit.json --weights outputs/v5/phase-shape.json
```

十场逐场观测数、被排除的样本、传球起点分布、无球启动时间和留出误差见 `results/skillcorner-shape.json`。原始数据和许可证随下载保存在本地实验目录。

## 区域价值与配合回放

区域价值使用同一公开版本的十场事件文件。训练标签为供应商在球员开始持球时给出的 `possession_epv_for_start`。按进攻方向对齐两个半场，沿球场宽度镜像，在七场训练比赛内逐场交叉验证平滑带宽。三场独立比赛均比经过线性校准的旧经验公式有更低的绝对误差和均方根误差。引擎读取固定的 294 格表，再根据门将横移和防线位置调整。该指标的单位经归一化用于排序，不能直接解释成进球概率。[逐场留出报告](results/skillcorner-epv.json)

```powershell
python versus/v5/lab/fetch-skillcorner.py --out outputs/v5/skillcorner-events --matches 1874553 1886347 1899585 1925299 1927964 1953632 1959846 1986691 1996435 1996436
python versus/v5/lab/fit-threat.py --input outputs/v5/skillcorner-events --train 1874553 1886347 1899585 1925299 1927964 1953632 1959846 --holdout 1986691 1996435 1996436 --weights outputs/v5/area-epv.json --out outputs/v5/epv-fit.json
```

实验回放中的「定位本场配合」列出选中球队实际触发的剧本。可跳到起点查看参与者号码、跑位和出球选择。批量模拟逐个检查开始、支点接应、结束、占人和冷却时间。第三人前插只有原持球者传给支点，随后支点传给跑动者并由其接稳，才统计为完成。

本地名单友谊赛可用 `node versus/v5/lab/friendly-soak.js --engine=v5 --matches=240 --workers=4 --restore-every=4 --out=outputs/v5/friendlies-240.json` 批量验证。脚本遍历 16 家俱乐部的有序对阵，轮换天气与裁判。抽中的比赛在传球途中、中场休息或下半场死球恢复，并对照完整终场状态和逐条事件的 SHA-256。暴风雨导致的提前结束在报告中单列。


## 本轮实现与验收

分支 `codex/engine-v5` 自 Patch 35 提交 `5145e7d` 分出。封存内核版本为 `5.0.0-prototype.1`，69 个依赖文件的摘要为 `842683e7fd917ca19f807f514f3175a34449ac236f9b274869d038ff18adb78b`。射门模型单独封存，修订号 501，模型标识为 `ee16b12da5214897d75b6d414a2faae22eb0364e356dd4c3da3237d8a67168f2`。执行 `npm run check:engine:v5-ready` 可检查两者的配对。使用新目录封包后，将同一 `--bundle=目录` 传入友谊赛、实验联赛和录制命令，可复用已验证版本。

| 层级 | 当前实现 | 验证方法 |
| --- | --- | --- |
| 球队阶段与空间 | 七个攻防阶段、21 × 14 可达性、球路遮挡、区域价值和相对球的阵型重心 | 十场跟踪数据拟合，训练与留出按比赛切分 |
| 小组配合 | 六类配合带占人、冷却、取消和结束；弱侧保护可由边卫移交给中卫 | 500 场中出现 835 次交接；11,408 次第三人启动，1,834 次支点触球，361 次完整接应 |
| 个体决策 | 比较传球、直塞、推进、射门和直接触球射门；持球者和接球队员共享意图 | 100 场无球审计记录 30,963 次接球前启动和 761 次直接用脚射门。[跑位记录](results/run-audit-100.json) |
| 运动与规则 | 地滚球飞行、接球队员启动、惯性转向；保留 Patch 35 的门将、边卫、中卫、越位与死球回归 | 1,602 次独立留出地滚球，逐场飞行时间平均绝对误差 0.205–0.223 秒。[地滚球记录](results/skillcorner-ground-flight.json) |
| 存档与回放 | 浏览器和 Node 交替批长推进、跨存档恢复；中立、主队、客队分视角回放 | 整场回放 282 段，每个视角 6,270 帧，中立视角私有配合事件为零。[回放验证](results/broadcast-replay.json) |

### 500 场同种子比较

| 全场指标 | Patch 35 | V5 |
| --- | ---: | ---: |
| 场均进球 | 0.85 | 1.97 |
| 场均射门 / 射正 | 9.11 / 2.99 | 16.43 / 6.74 |
| 场均 xG，使用相同 Patch 35 报告公式 | 0.67 | 1.74 |
| 传球成功率 | 76.27% | 72.72% |
| 场均传球 | 1,229.86 | 1,409.57 |
| 活球时间，分钟 | 74.22 | 67.00 |

进球增量的配对 95% 区间为每场 0.95–1.26 个。传球成功率下降约 3.55 个百分点，场均传球增加约 180 次。下一轮先区分回传循环、同伴接应、推进距离和事件计数，再调整传球节奏。跟踪数据的事件定义与引擎存在差异。[500 场逐项比较](results/patch35-v5-500.md)

V5 射门模型使用 500 场、8,215 次射门训练，另用 500 个独立种子的 8,077 次射门验证。相对共用 V4 公式，Brier 分数从 0.08598 降到 0.08524，log loss 从 0.31422 降到 0.30329，校准误差从 0.02682 降到 0.01644。点球和直接任意球的分组表现退步，后者只有 10 个留出样本。此处验证的是引擎生成的进球概率。真实比赛事件主要约束空间、球速和接球倾向。[射门留出数据](results/xg-holdout.json)

### 继续实验

```powershell
npm run check:engine:v5-ready
node scripts/v5-kernel.mjs --pack=outputs/v5/reserve-next-01
npm run league:engine:v5 -- --bundle=outputs/v5/reserve-next-01 --out=outputs/v5/season-next-01
npm run record:engine:v5 -- --bundle=outputs/v5/reserve-next-01 --out=outputs/v5/replay-next-01
```

实验联赛按轮保存 16 队、两个级别的积分榜，重复同一命令可继续已封存的比赛。各轮阵容固定，使引擎对照独立于跨轮伤病、经济和转会。录像写入完成后自动逐段验证三个视角、比分、射门与 xG。正式赛程仍由独立的 V4 版本锁控制。
