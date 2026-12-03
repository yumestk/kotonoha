import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, link, mkdir, mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { arch, cpus, release, totalmem } from "node:os";
import { resolve, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const [dataArg, outputArg, ...chosen] = process.argv.slice(2);
if (!dataArg || !outputArg) throw new Error("Usage: node benchmark/browser.mjs DATA_DIR RESULTS_DIR [A B C]");
const artifacts = resolve(dataArg, "built");
const output = resolve(outputArg);
const schemes = { A: ["simple"], B: ["english"], C: ["simple", "english"] };
const cases = JSON.parse(await readFile(join(here, "fixtures/cases.json"), "utf8"));
const executablePath = process.env.SPIKE_CHROMIUM || undefined;
const browserVersion = execFileSync(executablePath ?? chromium.executablePath(), ["--version"], { encoding: "utf8" }).trim();
const kind = c => /\s/.test(c.surface) ? "phrase" : c.surface.toLowerCase() !== c.lemma ? "inflected" : "exact";
const unique = new Map();
for (const c of cases) if (c.lemma) unique.set(c.surface.toLowerCase(), { ...c, kind: kind(c) });
const queries = [...unique.values()].slice().sort((a, b) => a.id.localeCompare(b.id));
const coldQueries = offset => ["exact", "inflected", "phrase"]
  .map(k => queries.filter(c => c.kind === k))
  .map(q => [...q.slice(offset), ...q.slice(0, offset)].slice(0, 15))
  .reduce((all, group, kindIndex) => {
    group.forEach((q, i) => { (all[i] ??= [])[kindIndex] = q; });
    return all;
  }, []).flat();
await mkdir(output, { recursive: true });
const scratch = resolve(dataArg, "browser");
await mkdir(scratch, { recursive: true });

async function bytes(directory) {
  let sum = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    sum += entry.isDirectory() ? await bytes(path) : (await stat(path)).size;
  }
  return sum;
}

for (const scheme of chosen.length ? chosen : Object.keys(schemes)) {
  const sources = schemes[scheme];
  assert(sources, `Unknown scheme ${scheme}`);
  const run = await mkdtemp(join(scratch, `${scheme}-`));
  const extension = join(run, "extension");
  const profile = join(run, "profile");
  await cp(join(here, "harness"), extension, { recursive: true });
  await cp(join(here, "../dist"), join(extension, "dist"), { recursive: true });
  await mkdir(join(extension, "artifacts"));
  let payloadBytes = 0;
  for (const source of sources) {
    const file = `${source}.jsonl.gz`;
    await link(join(artifacts, file), join(extension, "artifacts", file));
    payloadBytes += (await stat(join(artifacts, file))).size;
  }
  const unpackedHarnessBytes = await bytes(extension);
  const applicationRequests = [];
  const externalRequests = [];
  let origin;

  async function session(offline, fn) {
    const context = await chromium.launchPersistentContext(profile, {
      executablePath, channel: executablePath ? undefined : "chromium", headless: true,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`,
        "--enable-precise-memory-info"],
    });
    try {
      if (!origin) {
        const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", {
          predicate: w => w.url().startsWith("chrome-extension://"), timeout: 20_000,
        });
        origin = new URL(worker.url()).origin;
        if (origin === "null") origin = worker.url().replace(/\/worker\.js$/, "");
        assert(origin.startsWith("chrome-extension://"));
      }
      const page = context.pages()[0] ?? await context.newPage();
      const requests = [];
      page.on("request", request => requests.push(request.url()));
      await page.goto(origin + "/index.html");
      await page.waitForFunction(() => globalThis.bench);
      if (offline) await context.setOffline(true);
      const afterLoad = requests.length;
      const result = await fn(page);
      applicationRequests.push(...requests.slice(afterLoad));
      externalRequests.push(...requests.filter(url => !url.startsWith(origin + "/")));
      if (offline) assert.equal(requests.length, afterLoad, "An offline operation requested a resource");
      return result;
    } finally {
      await context.close();
    }
  }

  console.log(`[${scheme}] Importing ${payloadBytes} bytes using ${browserVersion}`);
  const imported = await session(false, page => page.evaluate(s => globalThis.bench.load(s), sources));
  const diskBytesAfterClose = await bytes(join(profile, "Default/IndexedDB"));
  console.log(`[${scheme}] Imported ${imported.count} rows in ${imported.ms.toFixed(0)} ms`);
  const cold = [];
  for (let boot = 0; boot < 3; boot++) {
    cold.push(await session(true, async page => {
      const opened = await page.evaluate(s => globalThis.bench.start(s), sources);
      assert.equal(opened.marker, imported.count);
      const order = coldQueries(boot * 5);
      const rotated = [...order.slice(boot), ...order.slice(0, boot)];
      const result = await page.evaluate(q => globalThis.bench.measure(q, 1), rotated);
      return { ...opened, ...result };
    }));
  }
  const { warm, coverage } = await session(true, async page => {
    const opened = await page.evaluate(s => globalThis.bench.start(s), sources);
    assert.equal(opened.marker, imported.count);
    await page.evaluate(q => globalThis.bench.measure(q, 1), queries);
    const warm = await page.evaluate(q => globalThis.bench.measure(q, 10), queries);
    const coverage = await page.evaluate(q => globalThis.bench.collect(q), cases);
    const expected = coverage.filter(r => r.status === "found").map(r => r.id);
    assert(expected.length > 0, "No persisted dictionary definitions were found");
    return { warm, coverage };
  });
  assert.deepEqual(externalRequests, []);
  const environment = { browserVersion, arch: arch(), osRelease: release(),
    cpu: cpus()[0]?.model, ramBytes: totalmem(), headless: true, origin: "unpacked MV3 extension" };
  const results = { scheme, sources, environment, imported, payloadBytes, unpackedHarnessBytes,
    diskBytesAfterClose, applicationRequests: applicationRequests.map(url => url.replace(origin, "<extension>")),
    externalRequests, offlinePostLoadRequests: 0, cold, warm };
  await writeFile(join(output, `browser-${scheme}.json`), JSON.stringify(results, null, 2) + "\n");
  await writeFile(join(output, `candidates-${scheme}.json`), JSON.stringify(coverage, null, 2) + "\n");
  console.log(`[${scheme}] Offline lookup, persistence and evidence complete`);
}
