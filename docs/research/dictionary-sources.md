# 数据源与处理

所有规模均从实际下载的 gzip 计算。单位 MB 为 1,000,000 字节。下载前检查了 HTTP 文件大小、gzip 格式和磁盘，工作卷约有 211 GiB 可用。原始英文全集逐行解压处理，未写出 26.6 GB 的中间明文。

| 数据 | 实际快照 | 下载 / 解压 MB | 输入英语词条记录 / 义项 | 输入例句 / 词形记录 |
| --- | --- | ---: | ---: | ---: |
| Simple English Wiktionary | dump 2026-10-02，提取 2026-11-02 | 4.73 / 37.95 | 61,751 / 73,212 | 25,641 / 201,194 |
| English Wiktionary | dump 2026-10-01，提取 2026-10-30 | 3,082.48 / 26,613.56 | 1,499,161 / 1,795,048 | 772,117 / 993,231 |
| Open English WordNet | 2025-edition，2025-12-31 发布 | 11.36 / 89.24 | 135,969 / 185,129 | 49,596 / 4,473 |

Simple 全部语言 62,247 行，English 全部语言 11,121,531 行，English 语种的原始行共 2,735.13 MB。WordNet 的 49,596 例句按 107,519 个 synset 计，其中同一 synset 可被多个词义引用。Wiktionary 例句按 sense 的 `examples` 计，包含原始的引文与其他类型。WordNet 的输入词形来自 XML 的 `Form` 节点。Kaikki 两套提取均公布 Wiktextract `19f9a30`、wikitextprocessor `6f96ddf`。选用 raw 抽取而非 English 页面上标记过时的后处理下载。 [Simple raw](https://kaikki.org/simplewiktionary/rawdata.html) · [English raw](https://kaikki.org/dictionary/rawdata.html) · [English 页面](https://kaikki.org/dictionary/English/index.html) · [WordNet 2025](https://github.com/globalwordnet/english-wordnet/releases/tag/2025-edition)

## 实际 Schema

- **Simple English** 是 JSONL，每条通常按词头和词性表示。样本中使用 `word`、`lang_code`、`pos`、`senses[].glosses`、`raw_tags`、`forms[].form`、`sounds[].ipa`。该快照没有产生可直接使用的显式词形目标，屈折义项经常在释义正文中表达。词形表和原始词形释义一致时建立到基本词的有向链接。两者冲突时保留释义并屏蔽该条的反向屈折表，计数 42 个义项。
- **English** 同为 Wiktextract JSONL，但样本含 `senses[].form_of`、`alt_of`、`senseid`、`topics`、多条父子 `glosses` 和 `etymology_number`，并包含大量非英语条目、引文、翻译、词源、衍生词与音频链接。直接用 `form_of` 生成基本词链接。保留 `alt_of` 链接和相关原始释义。通过词条页面、抽取快照、义项序号及来源 ID 追溯。
- **WordNet** 是 WN-LMF XML。词条 `LexicalEntry` 的 `Sense@synset` 引用共享 `Synset` 的 `Definition` 和 `Example`，词性从 `Lemma@partOfSpeech` 读取。两遍解析 XML，暂存 synset 定义表。保留 lexical sense ID，词形来自显式 `Form`，当前对照未接入额外形态规则。 [Wiktextract 字段](https://github.com/tatuylonen/wiktextract) · [WordNet 格式](https://github.com/globalwordnet/english-wordnet/blob/2025-edition/FORMAT.md)

## 清洗效果

| 数据 | gzip / 明文 MB | 保留记录 | 有定义的规范化词头 | 定义义项 | 例句 | IPA 记录 | 多词记录 | 词形行 / 重定向 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Simple English | 2.61 / 12.81 | 61,540 | 25,245 | 40,831 | 24,393 | 25,123 | 2,160 | 44,477 / 32,075 |
| English | 57.59 / 296.42 | 1,444,995 | 826,904 | 1,188,509 | 117,617 | 133,049 | 323,797 | 893,405 / 691,498 |
| WordNet | 7.76 / 37.41 | 135,969 | 127,311 | 185,129 | 104,095 | 0 | 53,060 | 4,473 / 0 |

记录含重定向记录，词头以规范化拼写去重，例句数允许多个义项复用。English 输入的 532,193 个形式义项转为原形链接，另裁掉 65,761 个标为 archaic/obsolete 的义项，排除 POS 或不可查键下的 7,269 个义项和 1,316 个无 gloss 义项。Simple 转换 32,088 个形式义项。保留符合规则的当代义项，不按义项数或短语长度截断，保留词性、标签、领域、IPA 与用法例句。删掉非英语词条、词源正文、翻译、媒体、词间关系等大型字段。例句限原始 usage example，排除带常见引文引用或翻译字段的条目。English 往往带父义项及细义项，两个层级都保留。

在冻结样本的未裁剪探针中，Simple 没有出现裁剪移除的可见释义差异，English 有 40 条样本少了候选。人工核查缺失语境及被裁候选，未发现可用的当代目标义项被恢复。历史标签裁剪和动态变体链接造成了对照差异。探针覆盖测试词和测试原形附近的记录，跨出该范围的重定向与词头无全量结论。

[构建与 SHA-256 数据](../../spikes/dictionary-engine/benchmark/results/simple.stats.json) · [English 统计](../../spikes/dictionary-engine/benchmark/results/english.stats.json) · [WordNet 统计](../../spikes/dictionary-engine/benchmark/results/wordnet.stats.json) · [许可证与署名](../../licenses/README.md)

## R1 数据构建与例句政策

两个 Wiktionary 来源继续使用上表的固定快照及校验值。本轮保留释义、IPA、词形、词性、领域和义项索引，默认去除全部未核实来源的 Wiktionary 例句。English 压缩包从 57,594,314 降到 52,899,411 字节，处理后的例句从 117,617 条变为 0 条。Simple 的原始例句对象只有文本字段或空记录，现有快照未提供可用于分发审核的作者、作品和授权链。重新构建会生成独立的 `*.metadata.json`，包含版本、来源、署名、数据许可、SHA-256、处理说明和例句政策。WordNet 继续保留为上一轮研究对照。 [许可审计与处理策略](../../licenses/README.md) · [R1 English 元数据](../../spikes/dictionary-engine/benchmark/results-r1/english.metadata.json) · [R1 Simple 元数据](../../spikes/dictionary-engine/benchmark/results-r1/simple.metadata.json)
