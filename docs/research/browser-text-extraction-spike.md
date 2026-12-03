# Phase 0B · Browser Text Extraction Spike

**独立判定 CONTINUE。** Chromium 扩展可以从实际指针坐标取词，保存有位置的原始语境，查本地 IndexedDB，再显示 English-only 浮窗。真实 X 页面和 Edge 正常开发者模式一次安装后的启用状态仍待单独验收。 [决策 ADR](../adr/0002-browser-text-extraction-strategy.md)

## 取词与语境

优先用 `document.caretPositionFromPoint`，回退至 `caretRangeFromPoint`。caret 返回文字间隙，代码还用单字符 `Range.getClientRects()` 验证指针确实落在文字上。若 caret 只吸附到近旁但指针位于空白，查询为空。两套浏览器真实坐标测试包含不同字体、行高、换行、滚动、右缘、底部、CSS zoom 和 CDP visual viewport 缩放。回退在 Chrome 和 Edge 均用真实坐标验证。 [Chrome 回退](../../spikes/browser-text-extraction/benchmark/results/caret-fallback-chrome.json) · [Edge 回退](../../spikes/browser-text-extraction/benchmark/results/caret-fallback-edge.json) · [MDN DOM API](https://developer.mozilla.org/en-US/docs/Web/API/Document/caretPositionFromPoint)

只遍历命中所属段落、列表项、表格单元格、引用或就近可读块内的节点。可见内联文字按 DOM 顺序映射到 UTF-16 偏移。折叠 HTML 可折叠空白，保留 `<br>` 和预格式化行界。嵌套块、隐藏文本、工具栏和表单不进入上下文。上限为 500 个节点和 12,000 个 UTF-16 单元，超过后可能返回片段或没有命中。跨节点词拼写和边界保留浏览器显示的空格及标点。词边界只允许词中撇号、连字符、点和斜线，保留 `don’t`、`fault-tolerant`、`Node.js`、`HTTP/2`、`OAuth` 等表层形式。捕获记录分别保存真实命中的字符、表层词或原始选区，以及发给词典的查询串。原形和词性继续由冻结引擎处理，技术拼写可能返回明确的 **No entry found**。

语境用 `Intl.Segmenter('en', {granularity: 'sentence'})` 分句，保护常见缩写、版本、小数、技术词内部的点和 URL 内部标点。带标点的完整句优先，无标点回退到行或块，超长时记为片段。用等长的内部字符替换保护分句，输出始终用原文字串。单一块内划选可以跨强调、链接或代码的内联边界，不接受跨段、空选区或超过 180 个 UTF-16 单元的查询。每条捕获含 `surfaceForm`、`sentence`、`targetStart`、`targetEnd`、`sourceUrl`、`pageTitle`、Unix 毫秒时间及语境类型。重复词通过 DOM 位置确定，测试断言 `sentence.slice(targetStart, targetEnd) === surfaceForm`。 [分句 API](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Segmenter)

X 适配只允许正文容器内取词，正文、引用和回复各自有边界。唯一可归属时间戳链接时保存帖子 URL，无法可靠归属时保存当前页面 URL。X 结构回放断言主帖和引用帖分别取到各自永久链接，回复无可靠链接时回退页面地址。还验证了复用正文节点时原浮窗失效并取得新的帖子链接、同页导航关闭浮窗、插入帖子后可以取词。用户名和互动按钮未混入语境。该回放通过 CDP 用本地 HTML 满足指定测试 URL，真实 X 未加载成功。 [回放原始记录](../../spikes/browser-text-extraction/benchmark/results/x-fixture-chrome.json)

## 触发、浮窗和隐私

按住 macOS Option 或 Windows/Linux Alt 悬浮。默认延迟 110 ms，可在扩展 Options 中修改，刷新阅读页生效。释放 Alt 取消未执行的定时器，已打开的浮窗继续可交互。划选后按 Option/Alt+Shift+Enter 才查询，单纯拖选仍可复制。支持 Esc、外部点击、页面滚动、代码可观察的 SPA 导航、失焦和目标复用后的关闭。浮窗可以内部滚动，合适时翻到目标上方，并避免覆盖目标。浮窗用封闭 Shadow DOM 和原生 manual popover，页面 CSS 隔离，浮窗可点击义项，保留加载、未命中、未导入和错误状态。按键未与两个系统上所有原生快捷键组合实测，Windows 原生 Alt 菜单焦点仍是人工验收项。 [Chrome 键盘快捷键](https://support.google.com/chrome/answer/157179) · [Edge 键盘快捷键](https://support.microsoft.com/en-us/edge/keyboard-shortcuts-in-microsoft-edge)

只有可信指针或键盘事件启动取词，页面脚本伪造事件的负例两边均通过。旧请求通过递增代次丢弃，关窗或导航会使未完成结果失效。常规移动只更新指针坐标，在无修饰键时不读取 DOM 或查词。需要查询时才执行有界遍历。Observer 仅在浮窗存活期间观察相关正文块和直接父元素，关闭就释放。单一浮窗骨架反复复用。除追加扩展自己的隔离宿主外，页面原文和布局未改动。独立浏览器卸载测试表明，扩展上下文失效后下次输入会移除宿主，原文和浏览器交互保留。

Content Script 只将查询字符串发给扩展 Worker。页面语境和选中的候选停留在隔离世界内存中，关闭清空。词典来源标识是无网络行为的文本和提示。读取页面表单和密码、历史收集、遥测、远程字典均无对应路径。Manifest 仅申请设置所需的 `storage` API 权限，并通过声明式 Content Script 匹配 GitHub、X、Go Docs、MDN、Kubernetes 和本地 fixture；这些匹配本身授予对应站点脚本访问。Worker 和 Options 使用 `connect-src 'self'`，导入读取本地扩展包。正式版本可考虑可选站点授权。单靠 `activeTab` 需要用户先用工具栏或命令激活当前页。 [Chrome 内容脚本权限](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts) · [Chrome activeTab](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab)

## 真实网页与浏览器

| 场景 | 观察 |
| --- | --- |
| GitHub | Chrome 实际读取了 Redis README、TypeScript Issue 正文和评论、PR 作者正文和评论，并在同一浏览器标签导航到 Go 仓库后查词。公开样本都返回词典结果并可关闭。已加载评论有实测。另外三个公开 Issue 的滚动探测未出现更多评论或加载入口，延迟加载仍待独立验收。插入、删换、复用和 SPA 路径由本地 fixture 覆盖。 |
| Go Docs、MDN | Chrome 实际取到了术语和完整语境。独立 Verifier 用真实 Edge 复测了 MDN 正文坐标和偏移。 |
| X | Chrome 访问公开时间线和公开帖子两次均遇到 `net::ERR_HTTP_RESPONSE_CODE_FAILURE`。真实时间线、回复、引用和懒加载仍待验收。使用本地回放单独验证隔离、永久链接选择和 URL 回退。 |

[GitHub 评论扩展探测](../../spikes/browser-text-extraction/benchmark/results/github-dynamic-chrome.json) · [独立 Edge 网页探测](../../spikes/browser-text-extraction/benchmark/results/independent-edge-live.json) · [Chrome 公开网页记录](../../spikes/browser-text-extraction/benchmark/results/live-chrome.json) · [Redis](https://github.com/redis/redis) · [Issue](https://github.com/microsoft/TypeScript/issues/1213) · [PR 正文](https://github.com/microsoft/TypeScript/pull/51865) · [PR 评论](https://github.com/microsoft/TypeScript/pull/50813) · [Go](https://go.dev/blog/pipelines) · [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Document/caretPositionFromPoint)

Chrome for Testing 148.0.7778.97 与真实 Microsoft Edge 158.0.4370.45 各通过 **51/51** 项浏览器测试，包括 32 个逐词匹配预期捕获文本和偏移的坐标用例、跨节点划选、找不到短语、Worker 查询失败、真实停止 Worker 后重新唤醒、过期结果、滚动和缩放。断网阶段两者记录均为零请求和零未捕获错误。浏览器重启后 Chrome 原安装及已导入字典仍可用。Edge CDP 的安装在关闭进程后不再列出，重挂同一 ID 后，无需导入即可断网查词。尝试找到隔离的有界面 Edge 窗口做正常 `Load unpacked` 验收时，原生自动化只绑定了已有个人窗口，未更改该窗口。专用配置等待人工选目录直到超时，未取得普通开发者模式安装持久性的证据。 [Chrome 重启](../../spikes/browser-text-extraction/benchmark/results/restart-chrome.json) · [Edge 重启](../../spikes/browser-text-extraction/benchmark/results/restart-edge.json) · [Edge 操作步骤](../../spikes/browser-text-extraction/README.md#load-the-prepared-extension)

## 性能

运行环境为 macOS 26.4，Apple M5 / 16 GB，两浏览器均无头。每个浏览器采用 80 条连续预热查词，五个相同定义负载轮换，保留全部样本。语境阶段包括命中块的遍历和句子截取。触发到可见从 Hover Delay 结束后开始，到渲染后第二次 `requestAnimationFrame` 为止，是包含浏览器调度的可见近似值。均为 nearest-rank。消息往返包含 Worker。消息及调度残差逐次用往返耗时减 Worker 自报执行耗时，包含 Worker 入口前调度和响应交付。字典包首次导入和 Worker/浏览器初始化冷查不在预热统计内。

| 阶段 | Chrome P50 / P95 / 最大（ms） | Edge P50 / P95 / 最大（ms） |
| --- | ---: | ---: |
| 坐标命中 | 0.3 / 0.4 / 0.6 | 0.3 / 0.5 / 0.6 |
| 词边界 | 0.0 / 0.1 / 0.1 | 0.0 / 0.1 / 0.1 |
| 语境提取 | 0.2 / 0.3 / 0.4 | 0.2 / 0.3 / 0.3 |
| 取词合计 | 0.4 / 0.6 / 0.8 | 0.5 / 0.7 / 0.8 |
| 消息往返 | 2.5 / 5.4 / 9.4 | 2.4 / 4.4 / 5.3 |
| 消息及调度残差 | 1.4 / 2.3 / 2.8 | 1.4 / 2.1 / 4.7 |
| 本地词典 | 1.1 / 3.5 / 7.0 | 1.0 / 2.3 / 3.0 |
| 浮窗 DOM 与布局 | 2.3 / 7.7 / 8.5 | 2.3 / 8.7 / 10.2 |
| 触发至可见（排除等候） | 22.5 / 37.9 / 44.0 | 22.7 / 38.3 / 38.9 |
| Hover 等候 | 110.8 / 111.8 / 112.1 | 110.6 / 111.4 / 111.8 |

普通移动和伪造事件发起查询为零；同一可见词内重复移动保持一次查询。慢查询晚回及关窗/导航后的回包均未覆盖最新浮窗。正常交互期间可见浮窗最多一个。每浏览器前后各 40 条没有明显延迟积累。这是一组短时连续阅读测试，多小时驻留尚未测试。强制停止 Worker 后，单次首查至可见结果为 Chrome 105.3 ms、Edge 88.6 ms，仅为两条冷查观测。开发用导入在全新 Chrome 配置实测 75.47 秒、1,444,995 条。 [性能汇总](../../spikes/browser-text-extraction/benchmark/results/summary.json) · [Chrome 原始时序](../../spikes/browser-text-extraction/benchmark/results/local-chrome.json) · [Edge 原始时序](../../spikes/browser-text-extraction/benchmark/results/local-edge.json) · [交付包首次加载](../../spikes/browser-text-extraction/benchmark/results/installed-bundle-chrome.json)

## 范围与复现

代码块、可编辑区域、SVG、Canvas、PDF、iframe、网站 Shadow DOM 和极长文本允许安全降级。没有站点通用 PDF/代码适配、复习或个人语境存储。真实 X、Edge 原生安装状态和 Windows 物理键盘保留为人工项。构建产物使用 R1 匹配的词典 SHA-256，历史样本与结果保持不变。Verifier 核对了旧散列、当前代码、51 项结果和 80 条时序，用真实 Edge 验证了 caret 回退和 MDN 命中，最终给出 **CONTINUE**。 [本地加载和复现](../../spikes/browser-text-extraction/README.md)
