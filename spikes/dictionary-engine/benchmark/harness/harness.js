import { DictionaryEngine } from "./dist/engine.js";
import { importDictionary, importMarker, openDictionary, readEntries } from "./dist/indexeddb.js";

const heap = () => performance.memory?.usedJSHeapSize ?? null;

globalThis.bench = {
  async load(sources) {
    const started = performance.now();
    const db = await openDictionary("dictionary-spike");
    const jsHeapBefore = heap();
    const count = await importDictionary(db, sources.map(source => `./artifacts/${source}.jsonl.gz`));
    const ms = performance.now() - started;
    db.close();
    return { ms, count, jsHeapBefore, jsHeapAfter: heap(), estimate: await navigator.storage.estimate() };
  },

  async start(sources) {
    const started = performance.now();
    const db = await openDictionary("dictionary-spike");
    this.engine = new DictionaryEngine(key => readEntries(db, key), sources);
    const marker = await importMarker(db);
    if (!marker) throw new Error("Dictionary import is incomplete");
    return { openAndMarkerMs: performance.now() - started, marker };
  },

  async measure(queries, rounds) {
    const jsHeapBefore = heap();
    const timings = [];
    for (let round = 0; round < rounds; round++) {
      for (const { id, surface, kind } of queries) {
        const started = performance.now();
        const result = await this.engine.lookup(surface);
        timings.push({ id, kind, round, ms: performance.now() - started, status: result.status });
      }
    }
    return { jsHeapBefore, jsHeapAfter: heap(), timings };
  },

  async collect(cases) {
    const rows = [];
    for (const { id, surface } of cases) rows.push({ id, ...await this.engine.lookup(surface) });
    return rows;
  },
};

const epochMs = () => performance.timeOrigin + performance.now();

globalThis.r1 = {
  async lookup(query, sources) {
    const dispatchAt = epochMs();
    const response = await chrome.runtime.sendMessage({ type: "r1-lookup", query, sources });
    const deliveredAt = epochMs();
    if (response?.error) throw new Error(response.error);
    const { resultJson, ...worker } = response;
    const result = JSON.parse(resultJson);
    return { dispatchAt, deliveredAt, parsedAt: epochMs(), worker, result };
  },
  async close() {
    return chrome.runtime.sendMessage({ type: "r1-close" });
  },
};
