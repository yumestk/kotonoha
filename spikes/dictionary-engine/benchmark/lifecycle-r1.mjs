import assert from "node:assert/strict";
import { cp, copyFile, mkdir, mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { arch, cpus, release, totalmem } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";
import { launch } from "./cdp-pipe.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const [data, results, browser = "chrome", scheme = "B", count = "20"] = process.argv.slice(2);
const sources = { B: ["english"], C: ["simple", "english"] }[scheme];
if (!data || !results || !sources || !["chrome", "edge"].includes(browser)
    || !/^(0|[1-9]\d*)$/.test(count)) {
  throw new Error("Usage: node benchmark/lifecycle-r1.mjs DATA RESULTS [chrome|edge] [B|C] [trials]");
}
const trials = Number(count);
const executable = process.env.SPIKE_CHROMIUM || (browser === "edge"
  ? "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" : chromium.executablePath());
const cases = JSON.parse(await readFile(join(here, "fixtures/cases.json"), "utf8"));
const words = ["buffer", "sent", "figure out", "overhead", "piped", "in practice", "thread", "written", "from scratch",
  "cache", "thrown", "deal with", "address", "running", "race condition", "branch", "caught", "at least", "chunk", "set up"];
const output = resolve(results);
await mkdir(output, { recursive: true });
const working = resolve(data, "browser-r1");
await mkdir(working, { recursive: true });
const run = await mkdtemp(join(working, `${browser}-${scheme}-`));
const extension = join(run, "extension");
const profile = join(run, "profile");
const installedArtifacts = [];
const diagnostics = { requestsAfterOffline: [], workerErrors: [], pageErrors: [] };
await cp(join(here, "harness"), extension, { recursive: true });
await cp(join(here, "../dist"), join(extension, "dist"), { recursive: true });
await mkdir(join(extension, "artifacts"));
for (const source of sources) {
  const file = `${source}.jsonl.gz`;
  const original = resolve(data, "built", file);
  await copyFile(original, join(extension, "artifacts", file));
  const metadata = JSON.parse(await readFile(resolve(data, "built", source + ".metadata.json"), "utf8"));
  await cp(resolve(data, "built", source + ".metadata.json"), join(extension, "artifacts", source + ".metadata.json"));
  installedArtifacts.push({ ...metadata, bytes: (await stat(original)).size });
}

async function treeBytes(directory) {
  let sum = 0;
  for (const item of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    sum += item.isDirectory() ? await treeBytes(path) : (await stat(path)).size;
  }
  return sum;
}

let extensionId;
let version;
let edgeReattachments = 0;
const headless = process.env.SPIKE_HEADED !== "1";

async function session(fn) {
  const started = performance.now();
  const controller = launch(executable, [
    `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--disable-component-update", "--disable-default-apps",
    "--disable-sync", "--use-mock-keychain", "--password-store=basic", "--enable-unsafe-extension-debugging",
    "--host-resolver-rules=MAP * ~NOTFOUND", ...(headless ? ["--headless"] : []),
  ]);
  try {
    version ??= await controller.send("Browser.getVersion");
    let reattached = false;
    if (!extensionId) {
      ({ id: extensionId } = await controller.send("Extensions.loadUnpacked", { path: extension }));
      console.log(`[${browser}/${scheme}] ${version.product} installed unpacked extension ${extensionId}`);
    } else if (browser === "edge") {
      // Edge's CDP-side unpacked install can be session-scoped. Reattach the
      // same path and ID to check that the origin data survived the restart.
      const { extensions } = await controller.send("Extensions.getExtensions");
      if (!extensions.some(item => item.id === extensionId)) {
        const { id } = await controller.send("Extensions.loadUnpacked", { path: extension });
        assert.equal(id, extensionId, "Edge changed the origin after reattaching");
        reattached = true;
        edgeReattachments++;
      }
    }
    const origin = `chrome-extension://${extensionId}`;
    const target = await controller.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await controller.send("Target.attachToTarget", { ...target, flatten: true });
    const send = (method, params, timeout) => controller.send(method, params, sessionId, timeout);
    const evaluate = async (expression, timeout) => {
      const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeout);
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
      }
      return result.result.value;
    };
    controller.events.on("Runtime.exceptionThrown", (event, id) => {
      if (id === sessionId) diagnostics.pageErrors.push(event.exceptionDetails);
    });
    controller.events.on("ServiceWorker.workerErrorReported", (event, id) => {
      if (id === sessionId && event.errorMessage.sourceURL.startsWith(origin)) diagnostics.workerErrors.push(event.errorMessage);
    });
    let offline = false;
    controller.events.on("Network.requestWillBeSent", (event, id) => {
      if (offline && id === sessionId) diagnostics.requestsAfterOffline.push(event.request.url);
    });
    await send("Runtime.enable");
    await send("Page.enable");
    await send("Network.enable");
    const navigation = await send("Page.navigate", { url: origin + "/index.html" });
    assert(!navigation.errorText, navigation.errorText);
    for (let i = 0; !await evaluate("Boolean(globalThis.r1)"); i++) {
      if (i > 100) throw new Error("Installed extension page did not initialize");
      await delay(50);
    }
    await send("ServiceWorker.enable");
    const bootToPageMs = performance.now() - started;
    const targets = () => controller.send("Target.getTargets");
    const worker = async () => (await targets()).targetInfos.find(
      t => t.type === "service_worker" && t.url === origin + "/worker.js") ?? null;
    async function stopWorker() {
      const before = await worker();
      assert(before, "Expected an active worker before stopping");
      assert(!before.attached, "A debugger is attached to the worker");
      await send("ServiceWorker.stopAllWorkers");
      for (let i = 0; i < 100; i++) {
        if (!await worker()) return { stoppedTargetId: before.targetId, debuggerAttached: before.attached };
        await delay(10);
      }
      throw new Error("The worker target remained active after termination");
    }
    async function goOffline() {
      await send("Network.emulateNetworkConditions", {
        offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0,
      });
      offline = true;
      assert.equal(await evaluate("navigator.onLine"), false);
    }
    await fn({ evaluate, stopWorker, worker, goOffline, bootToPageMs, pid: controller.pid, reattached });
  } finally {
    await controller.close();
  }
}

function timing(query, observation, before, context = {}) {
  const { dispatchAt, deliveredAt, parsedAt, worker, result } = observation;
  assert.equal(result.status, "found", query);
  const woke = worker.workerTimeOrigin >= dispatchAt;
  const workerStartupMs = woke ? worker.readyAt - worker.workerTimeOrigin : 0;
  const messageDispatchMs = woke ? worker.workerTimeOrigin - dispatchAt : worker.receivedAt - dispatchAt;
  const startupToListenerMs = woke ? worker.receivedAt - worker.readyAt : 0;
  return { query, ...context, workerEpoch: worker.workerEpoch,
    workerTargetBefore: before?.targetId ?? null, workerAttachedBefore: before?.attached ?? null, woke,
    reused: worker.reused, dispatchAt, deliveredAt, parsedAt, worker,
    messageDispatchMs, workerStartupMs, startupToListenerMs,
    databaseOpenMs: worker.databaseOpenMs, importMarkerMs: worker.importMarkerMs,
    indexLookupMs: worker.indexMs, engineLookupMs: worker.lookupMs, resultSerializationMs: worker.resultSerializationMs,
    responseDeliveryMs: deliveredAt - worker.sentAt, pageParseMs: parsedAt - deliveredAt,
    endToEndMs: parsedAt - dispatchAt, candidates: result.candidates.length };
}

const query = (page, word) => page.evaluate(`r1.lookup(${JSON.stringify(word)}, ${JSON.stringify(sources)})`);
let imported;
await session(async page => {
  imported = await page.evaluate(`bench.load(${JSON.stringify(sources)})`, 240_000);
});
const diskBytesAfterImport = await treeBytes(join(profile, "Default", "IndexedDB"));
console.log(`[${browser}/${scheme}] imported ${imported.count} entries in ${imported.ms.toFixed(0)} ms`);
const records = { warm: [], databaseReopen: [], workerCold: [], browserRestart: [] };
const acceptance = {};
let coverage;
await session(async page => {
  await page.goOffline();
  const warmup = await query(page, "buffer");
  const warmEpoch = warmup.worker.workerEpoch;
  for (let i = 0; i < trials; i++) {
    const word = words[i % words.length];
    const before = await page.worker();
    const value = await query(page, word);
    assert.equal(value.worker.workerEpoch, warmEpoch);
    assert.equal(value.worker.reused, true);
    records.warm.push(timing(word, value, before));
  }
  for (let i = 0; i < trials; i++) {
    const word = words[i % words.length];
    const closed = await page.evaluate("r1.close()");
    const before = await page.worker();
    const value = await query(page, word);
    assert.equal(closed.workerEpoch, warmEpoch);
    assert.equal(value.worker.workerEpoch, warmEpoch);
    assert.equal(value.worker.reused, false);
    records.databaseReopen.push(timing(word, value, before));
  }
  let priorEpoch = warmEpoch;
  for (let i = 0; i < trials; i++) {
    const word = words[i % words.length];
    const stopped = await page.stopWorker();
    const before = await page.worker();
    assert.equal(before, null);
    const value = await query(page, word);
    const after = await page.worker();
    assert.notEqual(stopped.stoppedTargetId, after?.targetId);
    assert.notEqual(value.worker.workerEpoch, priorEpoch);
    assert.equal(value.worker.reused, false);
    const result = timing(word, value, before, { ...stopped, newTargetId: after?.targetId });
    assert(result.woke);
    records.workerCold.push(result);
    priorEpoch = value.worker.workerEpoch;
  }
  coverage = await page.evaluate(`(async () => {
    const rows = [];
    for (const [id, surface] of ${JSON.stringify(cases.map(c => [c.id, c.surface]))}) {
      rows.push({ id, ...(await r1.lookup(surface, ${JSON.stringify(sources)})).result });
    }
    return rows;
  })()`);
  const values = Object.fromEntries(coverage.map(row => [row.id, row]));
  assert(values.D024.candidates.some(c => c.lemma === "buffer" && c.match === "exact"));
  assert(values.D056.candidates.some(c => c.lemma === "send" && c.pos === "verb"));
  assert(values.D078.candidates.some(c => c.lemma === "figure out" && c.match === "exact"));
  assert(values.D020.candidates.length > 1);
  for (const row of values.D020.candidates) assert(row.sourceUrl && row.license);
  assert(coverage.slice(-8).every(r => r.status === "not-found"));
  Object.assign(acceptance, { unpacked: true, serviceWorkerMessaging: true, import: true, exact: true,
    inflection: true, phrase: true, multipleSenses: true, negatives: true, offline: true,
    workerRestart: records.workerCold.length > 0 });
});
console.log(`[${browser}/${scheme}] warm / reopened / worker-cold measured`);
const pids = new Set();
const epochs = new Set();
for (let i = 0; i < trials; i++) {
  await session(async page => {
    await page.goOffline();
    const word = words[i % words.length];
    const before = await page.worker();
    const value = await query(page, word);
    assert(!pids.has(page.pid) && !epochs.has(value.worker.workerEpoch));
    pids.add(page.pid);
    epochs.add(value.worker.workerEpoch);
    assert.equal(value.worker.reused, false);
    records.browserRestart.push(timing(word, value, before, {
      pid: page.pid, browserLaunchToPageReadyMs: page.bootToPageMs, extensionReattached: page.reattached,
    }));
  });
}
assert.deepEqual(diagnostics, { requestsAfterOffline: [], workerErrors: [], pageErrors: [] });
acceptance.browserRestartPersistence = records.browserRestart.length > 0;
acceptance.noUnhandledErrorsObserved = true;
if (browser === "edge") {
  acceptance.cdpSessionReattachments = edgeReattachments;
  acceptance.extensionInstallationPersisted = trials > 0 && edgeReattachments === 0;
}
const prefix = `${browser}-${scheme}`;
const result = { browser, scheme, version, headless, architecture: arch(), osRelease: release(), cpu: cpus()[0]?.model,
  ramBytes: totalmem(), extensionId, imported, installedArtifacts, diskBytesAfterImport, records, acceptance, diagnostics };
await writeFile(join(output, `lifecycle-${prefix}.json`), JSON.stringify(result, null, 2) + "\n");
await writeFile(join(output, `candidates-${prefix}.json`), JSON.stringify(coverage, null, 2) + "\n");
console.log(`[${browser}/${scheme}] browser restarts and offline coverage verified`);
