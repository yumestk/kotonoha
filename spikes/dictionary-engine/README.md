# Offline dictionary engine

最小 TypeScript 引擎、Python 构建脚本和真实 Chromium MV3 测试页。数据和测试按 2026-12-02 实验固定。

## 复现 Phase 0A 历史结果

在本目录执行。需要 Node.js 22+、Python 3.11+、curl、Chromium，以及约 6 GiB 可用磁盘。实测机器为 macOS 26.4 / Apple M5 / 16 GB，Python 3.14.6、Node 22.22.2、Chrome for Testing 148.0.7778.97。浏览器启动需允许独立的临时配置。下方路径适用于 macOS/Linux shell。

```sh
npm ci
npm test
python3 -m unittest discover -s tests -p 'test_*.py'

export SPIKE_DATA="$(cd ../.. && pwd)/work/dictionary-data"
python3 scripts/download.py "$SPIKE_DATA"
python3 scripts/build.py "$SPIKE_DATA" --research-examples

# 选择 Playwright Chromium，或使用 SPIKE_CHROMIUM 指定 Chrome for Testing 可执行文件。
npx playwright install chromium
export SPIKE_RESULTS="$SPIKE_DATA/reproduced-results"
npm run benchmark -- "$SPIKE_DATA" "$SPIKE_RESULTS" A B C
node benchmark/collect.mjs "$SPIKE_DATA" "$SPIKE_RESULTS"
npm run score -- "$SPIKE_RESULTS"
```

只重算随附结果时运行 `npm run score`，或直接运行 `python3 benchmark/score.py`。浏览器运行器按 A、B、C 顺序分别新建隔离配置，在同一方案内部重开浏览器进行持久化检查。中间数据、浏览器配置及派生结果保存在 `SPIKE_DATA`；体积受配置数量和数据库整理影响。两个 Kaikki 地址滚动更新。如果字节已更换，使用保留原始文件的 HTTPS 镜像，通过 `--mirror https://…` 下载，或把三份原始文件放进 `SPIKE_DATA/raw` 后运行 `python3 scripts/download.py "$SPIKE_DATA" --verify-only`。版本、大小和 SHA-256 由 [snapshots.json](scripts/snapshots.json) 锁定。

## 文件

- [engine.ts](src/engine.ts) 与 [indexeddb.ts](src/indexeddb.ts) 提供查询、来源和 IndexedDB 导入。词形查询保留索引找到的原形与可选义项，歧义由调用侧处理。
- [cases.json](benchmark/fixtures/cases.json) 是冻结的 126 条样本。 [corpus.json](benchmark/fixtures/corpus.json) 保存读者页面、原始文件地址和下载快照的散列。 [review.json](benchmark/fixtures/review.json) 保存语义判定和可读性抽样。
- [summary.json](benchmark/results/summary.json) 由 `score.py` 重新计算。同目录的 `browser-*.json` 是逐次计时与存储记录，`candidates-*.json` 是包含原始释义和来源的查询输出，`*.stats.json` 是构建统计。
- `W` 是 Node.js 中的 WordNet 内容对照。`U-A`、`U-B` 是针对测试词和词形构建的未裁剪探针，保留历史义项、排除 POS 与非词键的差异，仍应用相同的字段投影和词形重定向。

## 复现 Phase 0A-R1

用全新输出目录保留旧评分与实测结果。R1 的默认 Wiktionary 压缩包省略未核实分发权利的例句。命令从本目录执行。

```sh
npm ci
npm test
python3 -m unittest discover -s tests -p 'test_*.py'
shasum -a 256 -c benchmark/results-r1/phase0-frozen.sha256

export SPIKE_DATA="$(cd ../.. && pwd)/work/dictionary-r1"
export SPIKE_RESULTS="$SPIKE_DATA/reproduced-results"
python3 scripts/download.py "$SPIKE_DATA" simple english
python3 scripts/build.py "$SPIKE_DATA" simple english
python3 benchmark/audit-r1.py "$SPIKE_DATA" "$SPIKE_RESULTS"

# SPIKE_CHROMIUM 可设为 Chrome for Testing 可执行文件。
node benchmark/lifecycle-r1.mjs "$SPIKE_DATA" "$SPIKE_RESULTS" chrome B 20
node benchmark/lifecycle-r1.mjs "$SPIKE_DATA" "$SPIKE_RESULTS" chrome C 0
# 默认使用 macOS 安装的 Edge；在其他系统用 SPIKE_CHROMIUM 指向其可执行文件。
env -u SPIKE_CHROMIUM node benchmark/lifecycle-r1.mjs "$SPIKE_DATA" "$SPIKE_RESULTS" edge B 5
python3 benchmark/score-r1.py "$SPIKE_RESULTS"
```

Chromium 可执行文件需支持 CDP 的 `Extensions.loadUnpacked`。使用 Playwright 的 Chromium 时先运行 `npx playwright install chromium`。Harness 以独立 profile 和本地 CDP pipe 运行，保持浏览器扩展管理权限在这份隔离配置内。默认无头，`SPIKE_HEADED=1` 可见运行。Chrome C 的 0 只关闭生命周期计时循环，仍全量导入并断网复跑覆盖；Chrome B 每场景测 20 次；Edge 的 5 次仅服务于兼容性烟测。

Edge CDP 安装可能是进程级。如果重启后安装记录消失，脚本会以原路径和扩展 ID 重新挂载，然后在同一 profile 断网读库。结果显式记录重挂次数。要复查正常开发者模式下的一次安装是否跟随 Edge 重启，可通过 `edge://extensions` 开发人员模式的 **Load unpacked** 载入测试目录并记录 ID。打开 `chrome-extension://<id>/index.html`，第一次在页面 DevTools Console 执行 `await bench.load(["english"])`。关闭并重启 Edge，先确认扩展仍处于启用，再打开同一地址置为离线，执行 `await r1.lookup("figure out", ["english"])` 检查返回 `found`。随后可通过 `edge://serviceworker-internals` 结束对应扩展的 Worker，再查询并比较 `workerEpoch`。这些步骤应在专用测试配置运行。 [Edge 官方侧载步骤](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading)

无需重启浏览器即可用 `python3 benchmark/score-r1.py` 重算已交付证据。默认输出路径为 [results-r1](benchmark/results-r1/summary-r1.json)。
