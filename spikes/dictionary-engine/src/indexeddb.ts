import { keysForEntry, type Entry } from "./engine.js";

function request<T>(op: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => reject(op.error);
  });
}

export function openDictionary(name: string) {
  const op = indexedDB.open(name, 1);
  op.onupgradeneeded = () => {
    const records = op.result.createObjectStore("entries", { autoIncrement: true });
    records.createIndex("surface", "keys", { multiEntry: true });
    op.result.createObjectStore("metadata");
  };
  return request(op);
}

export function readEntries(db: IDBDatabase, key: string): Promise<Entry[]> {
  const index = db.transaction("entries").objectStore("entries").index("surface");
  return request(index.getAll(key));
}

function committed(tx: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

function append(db: IDBDatabase, batch: Entry[]) {
  const tx = db.transaction("entries", "readwrite");
  const done = committed(tx);
  const store = tx.objectStore("entries");
  for (const row of batch) store.add({ ...row, keys: keysForEntry(row) });
  return done;
}

export function importMarker(db: IDBDatabase): Promise<number | undefined> {
  return request(db.transaction("metadata").objectStore("metadata").get("imported"));
}

// The harness owns the connection and performs at most one import at a time.
export async function importDictionary(db: IDBDatabase, artifacts: string[]) {
  const reset = db.transaction(["entries", "metadata"], "readwrite");
  const resetDone = committed(reset);
  reset.objectStore("entries").clear();
  reset.objectStore("metadata").clear();
  await resetDone;
  let count = 0;
  let batch: Entry[] = [];
  for (const artifact of artifacts) {
    const response = await fetch(artifact, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok || !response.body) throw new Error(`Could not read ${artifact} (${response.status})`);
    const text = response.body.pipeThrough(new DecompressionStream("gzip"))
      .pipeThrough(new TextDecoderStream("utf-8", { fatal: true }));
    const reader = text.getReader();
    let pending = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (pending + value).split("\n");
        pending = lines.pop()!;
        for (const line of lines) {
          batch.push(JSON.parse(line) as Entry);
          count++;
          if (batch.length === 2000) {
            await append(db, batch);
            batch = [];
          }
        }
      }
      if (pending) throw new Error("Unterminated JSONL artifact");
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  if (batch.length) await append(db, batch);
  const tx = db.transaction("metadata", "readwrite");
  const done = committed(tx);
  tx.objectStore("metadata").put(count, "imported");
  await done;
  return count;
}
