# Phase 0A-R1 · Dictionary Engine Targeted Revision

日期 2026-12-02。保留 **B，精简版 English Wiktionary + 原生 IndexedDB** 作为 MVP。Simple English 可留作后续检验的学习增强。本轮保持原始释义和查询候选，修正一条评测标注，并从默认构建剔除来源未核实的例句。

## 技术义项与冻结回归

五条旧失败中，`proxy`、`fragmentation`、`buffering`、`registry` 的目标义项在所查的原词头缺失或原义过于宽泛。D026 `duplex` 的实际形容词义已经通过 IndexedDB 返回。旧 gold 把整个 `Duplex streams` 的名词含义分配给被查询的单词。保留旧评分 20/25，单独按修正标注报告 21/25。 R1 固定集仍为 126 条。 [五样本根因与链路](technical-sense-miss-analysis.md) · [独立校正](../../spikes/dictionary-engine/benchmark/evaluation-r1.json) · [R1 结果](../../spikes/dictionary-engine/benchmark/results-r1/summary-r1.json)

| B 指标 | Phase 0A | R1 | 解释 |
| --- | ---: | ---: | --- |
| 通用词命中 | 27/27 | 27/27 | 冻结集 |
| 技术义项 | 20/25 | 20/25 旧标准，21/25 修订 | D026 修订，沿用分母与其余判断 |
| 总语境义项 | 105/118 | 106/118 | 同一校正 |
| 完整短语 | 25/25 | 25/25 | 多词索引未变 |
| 词形召回 | 32/32 | 32/32 | 同时命中预期原形与词性，精确率未测 |
| 选中义项带例句 | 70/105 | 0/106 | 默认发布数据剔除未核实例句 |
| 压缩词库 | 57.59 MB | 52.90 MB | 相同输入 SHA，例句策略变化 |
| IndexedDB 目录 | 329.60 MB | 318.54 MB | 关闭浏览器后的实测文件字节 |
| 首次导入 | 67.13 s | 73.52 s | 各一次，运行条件和负载存在差异 |
| 预热查询 P95 | 0.5 ms（直调用） | 2.7 ms（消息往返） | R1 量到结果解析，内部查词 P95 1.9 ms |
| 浏览器重启后首次查询 | 388–402 ms，N=3（DB 打开起） | P50 338.5，P95 360.3，最大 362.8 ms，N=20（消息派发起） | 口径及样本不同，耗时差额不单独归因于删例句或复用 |

Chrome B 的 126 条实际 IndexedDB 候选与旧 B 在移除例句后逐项相同。大小以十进制 MB 表示。Phase 0A 使用的文件和结果保留在原路径。

## B 和 C 的产品差异

拿 Phase 0A 中 B 选中的目标义项无例句、C 的 Simple 义项有例句的九条重新复核。沿用原词汇与目标义项，用模型辅助方式判断例句能否单独说明该语境、用法能否迁移到英语复习。结论来自编辑判断，目标用户未参与。Simple 原样保留的例句只用于本地研究证据。

| 样本 | 复习价值和理由 |
| --- | --- |
| D004 `subtle` | 有限。Mona Lisa 的笑容转向视觉语境。B 另一条近义释义带有音调细微差异例句，也能说明差异难察觉 |
| D006 `tedious` | 可用。制作 Flash 动画说明耗时乏味，技术背景较旧，原句有撇号问题 |
| D009 `discouraged` | 可用。政策阻止人们购买汽车符合劝阻用法。B 有带例句的沮丧义，容易选错 |
| D016 `cache` | 可用。清除计算机缓存符合目标名词，用一个简短句子补充 B 的专业解释 |
| D024 `buffer` | 关联不足。实际例句用的是 `buffering`，Simple 将其挂在名词 `buffer` 的义项下 |
| D040 `chunk` | 技术语境迁移有限。雕像碎成几块是实体义，B 的实体义已经有同句。B 的数据块释义更具体 |
| D085 `sensible` | 可用。选择停下来休息体现合适的决定。B 带例句的一条偏向实际舒适的用品 |
| D088 `occasionally` | 可用。记录日常频率，Simple 表述更直接 |
| D092 `simultaneously` | 可用。吃糖的时间重合。两版释义都简短，例句贡献高于措辞差别 |

三组原始对照片段如下。短引文和例句只用于复核，具体原文、词性和来源可在旧候选与 review 的散列中查到。

- `cache`。Simple “A cache is a temporary storage in a computer where recent information is stored.”，例句 “The computer periodically clears its cache.”。B 的核心原文 “A fast temporary storage where recently or frequently used information is stored”，接着解释避免从慢介质重复加载。
- `buffer`。Simple 的原释义片段 “a zone that can be read and written to”，例句 “Let's try to turn off the buffering setting in the game's video settings.”。B “A portion of memory set aside to temporarily store data”，明确了这里的内存含义。
- `chunk`。Simple “A chunk is a part of something that has been separated.”，例句 “The statue broke into chunks.”。B 的技术原义是 “A discrete segment of a file, stream, etc.”，另一个实体义也用雕像句。

九条中六条适合原语境或可迁移的 English-only 复习，一条价值有限且 B 有替代，两条不能强化目标技术义。旧 14 条配对可读性抽样中，直接可读 A 13/14，B 7/14。优势在一般词和入门措辞。覆盖相同的情况下，C 向冻结用例额外返回 274 条候选。两库在旧 50 条语境都有可接受释义，包含 `chunk`、`simultaneously` 等近义重复。文本完全相同的释义计数为零，不能用来证明语义独立。更多候选增加潜在选择负担，用户行为未测量。R1 C 压缩包为 54.86 MB，较 B 增加 1.96 MB。两次构建的 DB 目录分别为 C 318.47 MB、B 318.54 MB，单实例整理和布局会影响文件，不能由这点差异计算增加源的精确物理成本。C 同时扩大了词典处理、快照跟踪及署名维护面。R1 默认例句均被移除，C 的研究例句优势尚不能随 MVP 分发。 [旧 A 候选](../../spikes/dictionary-engine/benchmark/results/candidates-A.json) · [旧 B 候选](../../spikes/dictionary-engine/benchmark/results/candidates-B.json) · [旧编辑记录](../../spikes/dictionary-engine/benchmark/fixtures/review.json)

## Chrome MV3 首查与耗时组成

Apple M5 / 16 GB / macOS 26.4，Chrome for Testing 148.0.7778.97，无头，实际未打包扩展、独立配置，原生 IndexedDB。首次导入与 80 次消息查词分开。计时从扩展页发出消息至解析结果，百分位用 nearest rank，每场景各 20 条。

| 场景 | P50 / P95 / 最大 ms | DB open P95 | Worker 启动 P95 | 说明 |
| --- | ---: | ---: | ---: | --- |
| A · 连接已建立 | 0.9 / 2.7 / 4.4 | 0 | 0 | 同一 Worker 和已有连接 |
| B · 关闭后重开数据库 | 1.7 / 2.4 / 3.1 | 1.4 | 0 | Worker 活动，浏览器内部缓存保留 |
| C · Worker 真实终止后唤醒 | 3.8 / 5.5 / 5.8 | 1.4 | 1.5 | 原目标消失，消息触发新 Worker epoch |
| D · 浏览器进程重启 | 338.5 / 360.3 / 362.8 | 352.6 | 4.5 | 每次不同 PID 和 Worker epoch，沿用已导入的 profile |

D 的 P95 还包括消息派发约 1.3 ms、Worker 监听器调度 0.7 ms、导入标记 0.3 ms、索引请求区间 2.7 ms、显式结果 JSON 序列化 0.1 ms、响应传递 0.5 ms、页面解析 0.1 ms。组成阶段的独立 P95 不可相加。Chrome 内部消息封装无法单独拆表，计入响应传递残差。浏览器启动至 Harness 页面可用 P95 约 1.88 秒，单独计时。重启后未清除操作系统磁盘缓存。打开浏览器内的数据库主要花在 `indexedDB.open` 请求，未进一步归因到 LevelDB 内部阶段。

Worker 冷启动通过 CDP 控制隔离浏览器，验证停止前未附着调试器，目标消失后发送查询，验证新目标和时间原点。Harness 使用普通运行时消息和 Worker 生命周期内的连接复用，成功打开连接时查一次导入标记。页面在测量前被置为离线，配置阻止外部 DNS，扩展 CSP 限制连接，断网后页面记录零请求。Worker 查询路径只有消息和本地 IndexedDB 操作。没有轮询维持 Worker 生命周期。接受 D 在此设备超过 150 ms 的取舍，继续保留原生 IndexedDB。首次导入依然适合单独展示进度。 [Chrome 原始数据](../../spikes/dictionary-engine/benchmark/results-r1/lifecycle-chrome-B.json) · [MV3 生命周期](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle) · [消息 API](https://developer.chrome.com/docs/extensions/develop/concepts/messaging)

## 许可与分发

本轮在固定公开抽取中核对了释义、IPA、词形和例句字段，并区分了 Wiktextract 的 MIT 代码许可和 Wiktionary 社区文本的 CC BY-SA 数据条款。候选和产物 sidecar 保留页面 URL、版本、署名和数据许可。旧过滤器可能保留以纯文本嵌入的报道和书籍引文。默认构建省略全部尚无例句级分发依据的 Wiki 例句，历史和可选研究构建保留供核验。出版前仍须随数据提供 NOTICE、来源和适用条款，并核对单独标识的导入或例外内容。 [许可审计](../../licenses/README.md) · [NOTICE](../../licenses/NOTICE.md) · [数据许可](../../licenses/LICENSE-dictionary-data.md)

## Edge 与复现

真实 Microsoft Edge 158.0.4370.45 在专用配置中通过未打包加载、Worker 消息启动、1,444,995 条全量导入、精确词、词形、短语、多义项、8 个负例、离线查询和 Worker 重启。Edge 与 Chrome B 的 126 条候选结果逐字节一致。浏览器完整重启 5 次，每次重新挂载同一路径、同 ID 的未打包扩展后，直接使用已有数据库成功断网查询，导入只发生在首次。测试期间记录零页面或 Worker 未处理错误，断网后零页面请求。Edge CDP 安装共重挂 6 次，其中一次是导入后的第一次会话。尝试打开开发者模式后，CDP 安装仍在重启时消失。正常 **Load unpacked** 安装是否跨重启保留启用状态仍待人工验收。Edge 每项 5 次仅作为功能烟测使用。 [Edge 原始证据](../../spikes/dictionary-engine/benchmark/results-r1/lifecycle-edge-B.json) · [Edge 手工验收](../../spikes/dictionary-engine/README.md#复现-phase-0a-r1)

4 项 TypeScript 和 4 项 Python 测试通过。两份 Wiktionary 原始压缩文件重新校验 SHA-256，两个 R1 压缩产物在独立目录重建后逐字节一致，sidecar 元数据也一致。17 个 Phase 0A 固定文件的散列通过，覆盖样本、旧编辑标注及全部旧 JSON 结果。候选和计时原始值仍可重算评分。 [旧数据散列](../../spikes/dictionary-engine/benchmark/results-r1/phase0-frozen.sha256) · [R1 重建校验](../../spikes/dictionary-engine/benchmark/results-r1/rebuild-r1.json)

[命令](../../spikes/dictionary-engine/README.md) · [ADR](../adr/0001-dictionary-strategy.md)

## 独立验收

独立 Verifier 核对五条原始义项、历史散列、B/C 候选、Chrome 逐次生命周期、Edge 重挂证据和数据许可范围，并重跑 8 项自动化测试。最终判定 **CONTINUE**。当前引擎可支撑日常离线查词。接受四个义项的源数据边界、重启后约 0.36 秒的低频首查和默认分发包暂缺例句。Edge 正常开发者模式安装的跨重启启用状态、较慢设备上的耗时和真实悬浮界面体验仍待验证。本次交付截至 Phase 0A-R1。
