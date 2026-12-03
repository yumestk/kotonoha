import { DictionaryEngine } from "./dist/engine.js";
import { importMarker, openDictionary, readEntries } from "./dist/indexeddb.js";

const now = () => performance.timeOrigin + performance.now();
const workerEpoch = crypto.randomUUID();
const readyAt = now();
let connection;
let live;

chrome.runtime.onInstalled.addListener(() => {});

function getConnection() {
  if (connection) return connection;
  connection = (async () => {
    const started = now();
    const db = await openDictionary("dictionary-spike");
    const opened = now();
    try {
      if (!await importMarker(db)) throw new Error("Dictionary import is incomplete");
    } catch (error) {
      db.close();
      throw error;
    }
    live = db;
    return { db, databaseOpenMs: opened - started, importMarkerMs: now() - opened };
  })().catch(error => {
    connection = undefined;
    throw error;
  });
  return connection;
}

async function handle(message, receivedAt) {
  if (message.type === "r1-close") {
    // Used only between serialized measurements, once the preceding lookup has settled.
    live?.close();
    live = undefined;
    connection = undefined;
    return { workerEpoch, closed: true };
  }
  const reused = Boolean(connection);
  const { db, databaseOpenMs, importMarkerMs } = await getConnection();
  const spans = [];
  const engine = new DictionaryEngine(async key => {
    const start = now();
    const entries = await readEntries(db, key);
    spans.push([start, now()]);
    return entries;
  }, message.sources);
  const lookupStart = now();
  const result = await engine.lookup(message.query);
  const lookupMs = now() - lookupStart;
  // Roll up transaction intervals without double-counting parallel redirect reads.
  let indexMs = 0;
  let end = -Infinity;
  for (const [start, finish] of spans.sort((a, b) => a[0] - b[0])) {
    indexMs += Math.max(0, finish - Math.max(start, end));
    end = Math.max(end, finish);
  }
  const serializing = now();
  const resultJson = JSON.stringify(result);
  const sentAt = now();
  return {
    workerEpoch, workerTimeOrigin: performance.timeOrigin, readyAt, receivedAt, sentAt,
    reused, databaseOpenMs: reused ? 0 : databaseOpenMs,
    importMarkerMs: reused ? 0 : importMarkerMs, indexMs, lookupMs,
    resultSerializationMs: sentAt - serializing, resultJson,
  };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !["r1-lookup", "r1-close"].includes(message?.type)) return false;
  handle(message, now()).then(respond, error => respond({ error: String(error) }));
  return true;
});
