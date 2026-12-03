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

空间跨度使用 SkillCorner 公开数据固定版本 `4340d274572876239c154c90bc507a9b3250a656`。在引擎坐标系 105 × 68 米内，每两秒测量十名外场球员的横向与纵向跨度。样本包含供应商对转播镜头外球员的估算。先按比赛和阶段取中位数，再对三场训练比赛取中位数，两场留出比赛只用于验证。高位防守阶段采用供应商的 high block 标签近似。权重按阶段加载，球员职责、战术板和具体球路继续影响目标位置。[SkillCorner 数据说明](https://github.com/SkillCorner/opendata/tree/4340d274572876239c154c90bc507a9b3250a656)

```powershell
python versus/v5/lab/fetch-skillcorner.py --out outputs/v5/skillcorner --matches 1874553 1886347 1899585 1925299 1996435 --tracking
python versus/v5/lab/calibrate-shape.py --input outputs/v5/skillcorner --train 1874553 1886347 1899585 --holdout 1925299 1996435 --out outputs/v5/shape-fit.json --weights outputs/v5/phase-shape.json
```

五场逐场观测数、被排除的样本、传球起点分布、无球启动时间和留出误差见 `results/skillcorner-shape.json`。原始数据和许可证随下载保存在本地实验目录。

## 区域价值与配合回放

区域价值使用同一公开版本的十场事件文件。训练标签为供应商在球员开始持球时给出的 `possession_epv_for_start`。按进攻方向对齐两个半场，沿球场宽度镜像，在七场训练比赛内逐场交叉验证平滑带宽。三场独立比赛均比经过线性校准的旧经验公式有更低的绝对误差和均方根误差。引擎读取固定的 294 格表，再根据门将横移和防线位置调整。该指标的单位经归一化用于排序，不能直接解释成进球概率。[逐场留出报告](results/skillcorner-epv.json)

```powershell
python versus/v5/lab/fetch-skillcorner.py --out outputs/v5/skillcorner-events --matches 1874553 1886347 1899585 1925299 1927964 1953632 1959846 1986691 1996435 1996436
python versus/v5/lab/fit-threat.py --input outputs/v5/skillcorner-events --train 1874553 1886347 1899585 1925299 1927964 1953632 1959846 --holdout 1986691 1996435 1996436 --weights outputs/v5/area-epv.json --out outputs/v5/epv-fit.json
```

实验回放中的「定位本场配合」列出选中球队实际触发的剧本。可跳到起点查看参与者号码、跑位和出球选择。批量模拟逐个检查开始、支点接应、结束、占人和冷却时间。第三人前插只有原持球者传给支点，随后支点传给跑动者并由其接稳，才统计为完成。

本地名单友谊赛可用 `node versus/v5/lab/friendly-soak.js --engine=v5 --matches=240 --workers=4 --restore-every=4 --out=outputs/v5/friendlies-240.json` 批量验证。脚本遍历 16 家俱乐部的有序对阵，轮换天气与裁判。抽中的比赛在传球途中、中场休息或下半场死球恢复，并对照完整终场状态和逐条事件的 SHA-256。暴风雨导致的提前结束在报告中单列。
