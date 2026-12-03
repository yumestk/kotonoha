# Phase 0B · Browser Text Extraction

This is a local MV3 spike for Chrome and Microsoft Edge. It uses the frozen Phase 0A-R1 English dictionary and IndexedDB. The extension, definitions and setup page are English-only.

## Load the prepared extension

1. Find the generated [install directory](install). Select this folder in the browser, at the level containing [manifest.json](install/manifest.json).
2. Open `chrome://extensions` or `edge://extensions`. Turn on **Developer mode**, choose **Load unpacked**, and select the `install` folder. In the macOS picker, **Command+Shift+G** opens **Go to Folder** if you want to paste the full path.
3. Click the **Local Dictionary · Text Spike** toolbar icon to open setup, or use **Details → Extension options**. Click **Import dictionary** and wait for **Dictionary ready**. The 52.90 MB bundled archive is imported once per extension/browser profile, so keep the setup tab open for around a minute on the measured machine.
4. Reload any target tabs already open when the extension was loaded. Open a [GitHub README](https://github.com/redis/redis), [Go article](https://go.dev/blog/pipelines), [MDN article](https://developer.mozilla.org/en-US/docs/Web/API/Document/caretPositionFromPoint) or your own X timeline.
5. Hold **Option** on macOS or **Alt** on Windows/Linux and hover on a word. To look up a selection, drag across the word or phrase, then press **Option/Alt+Shift+Enter**. Dragging alone preserves normal selection and copying.
6. Release Option/Alt to interact with the open card. Press **Escape**, use **Close**, click outside it, or scroll the page to dismiss it. Choose **Select meaning** to inspect the temporary selection. The card disappears without creating a saved item. The setup page can change the hover delay for tabs you subsequently reload.
7. For an offline smoke test, keep an already loaded page, switch DevTools Network to **Offline**, and repeat lookup. A technical spelling or phrase absent from the dictionary should show **No entry found**.

For Edge native installation persistence, use **Load unpacked** in a test profile, import once, then quit Edge entirely (**Command+Q** on macOS). Reopen that same profile without loading the extension again. First verify that the extension is still listed and enabled at `edge://extensions`, then reopen a supported page and look up a word without importing again. If it is absent, record the extension status separately from the dictionary data. The CDP reattachment test only establishes the latter. [Microsoft sideloading instructions](https://learn.microsoft.com/en-us/microsoft-edge/extensions/getting-started/extension-sideloading)

## Build and reproduce

Requires Node.js 22+, the adjacent Dictionary Engine toolchain, and the exact R1 `english.jsonl.gz`. The build reads the adjacent R1 metadata and verifies the SHA-256 before packaging. The generated folder is Git-ignored. Its archive remains a generated local asset.

```sh
npm --prefix ../dictionary-engine ci
node build.mjs /absolute/path/to/r1/built/english.jsonl.gz
```

If the original local archive is unavailable, see the adjacent [R1 rebuild instructions](../dictionary-engine/README.md#复现-phase-0a-r1). Only the English source is needed for this build. The frozen artifact SHA-256 is `859130de3303af5dc63da52f8e0745b14fb18372617f367e3340263a80a94c4a`.

For automated tests, provide explicit Chrome and Edge executable paths. Create a temporary fixture package and use a fresh profile per browser. Test fault injection applies only to the temporary package and only to the loopback fixture's `?faults` route.

```sh
mkdir -p benchmark/runs
node --input-type=module -e 'import {testPackage} from "./tests/browser.mjs"; await testPackage("install","benchmark/runs/test-extension");'
node tests/prime.mjs "$CHROME_BIN" benchmark/runs/chrome benchmark/runs/test-extension benchmark/runs/prime-chrome.json
node tests/prime.mjs "$EDGE_BIN" benchmark/runs/edge benchmark/runs/test-extension benchmark/runs/prime-edge.json
node tests/run.mjs "$CHROME_BIN" benchmark/runs/chrome benchmark/runs/test-extension benchmark/runs/local-chrome.json
node tests/run.mjs "$EDGE_BIN" benchmark/runs/edge benchmark/runs/test-extension benchmark/runs/local-edge.json
node tests/restart.mjs "$CHROME_BIN" benchmark/runs/chrome benchmark/runs/test-extension benchmark/runs/restart-chrome.json
node tests/restart.mjs "$EDGE_BIN" benchmark/runs/edge benchmark/runs/test-extension benchmark/runs/restart-edge.json
node tests/x-fixture.mjs "$CHROME_BIN" benchmark/runs/chrome benchmark/runs/test-extension benchmark/runs/x-fixture-chrome.json
node tests/caret-fallback.mjs "$CHROME_BIN" benchmark/runs/chrome benchmark/runs/test-extension benchmark/runs/caret-fallback-chrome.json
node tests/live.mjs "$CHROME_BIN" benchmark/runs/chrome benchmark/runs/test-extension benchmark/runs/live-chrome.json
node tests/github-dynamic.mjs "$CHROME_BIN" benchmark/runs/chrome benchmark/runs/test-extension benchmark/runs/github-dynamic-chrome.json
node benchmark/summarize.mjs benchmark/runs
```

The automated runner uses Chrome DevTools Protocol over a locally spawned browser's pipe. It needs a binary with `Extensions.loadUnpacked` support and permission to open a separate profile. The online smoke target visits public sites read-only. The deterministic fixture switches the page offline after it loads. Data for a lookup is transient. [Raw results](benchmark/results) · [Research report](../../docs/research/browser-text-extraction-spike.md)
