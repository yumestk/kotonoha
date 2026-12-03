import { DictionaryEngine } from './engine/engine.js';
import { openDictionary, readEntries, importMarker } from './engine/indexeddb.js';

const workerEpoch = crypto.randomUUID();
let pending;
chrome.action.onClicked.addListener(() => void chrome.runtime.openOptionsPage());

function dictionary() {
  return pending ??= (async () => {
    const db = await openDictionary('dictionary-spike');
    try {
      if (!await importMarker(db)) { db.close(); pending = undefined; return null; }
      db.onclose = () => { pending = undefined; };
      db.onversionchange = () => { db.close(); pending = undefined; };
      return new DictionaryEngine(key => readEntries(db, key), ['english']);
    } catch (error) {
      db.close();
      throw error;
    }
  })().catch(error => { pending = undefined; throw error; });
}

async function lookup(query) {
  const received = performance.now();
  const engine = await dictionary();
  if (!engine) return { status: 'not-ready', workerEpoch };
  const start = performance.now();
  const result = await engine.lookup(query);
  const ready = performance.now();
  return { ...result, lookupMs: ready - start, initializationMs: start - received, workerMs: ready - received, workerEpoch };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.type !== 'text-spike-lookup'
      || typeof message.query !== 'string' || message.query.length > 180) return false;
  lookup(message.query).then(respond, () => respond({ status: 'error', workerEpoch }));
  return true;
});
