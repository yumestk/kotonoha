import { importDictionary, importMarker, openDictionary } from './engine/indexeddb.js';

const status = document.querySelector('#status');
const button = document.querySelector('#import');
const delay = document.querySelector('#delay');
const name = 'dictionary-spike';
const lockName = 'text-spike-dictionary-import';
let importing;

async function ensureImported() {
  return navigator.locks.request(lockName, async () => {
    const db = await openDictionary(name);
    try {
      const existing = await importMarker(db);
      if (existing) return { count: existing, imported: false };
      const count = await importDictionary(db, ['./artifacts/english.jsonl.gz']);
      if (!count) throw new Error('Empty dictionary.');
      return { count, imported: true };
    } finally { db.close(); }
  });
}

function importOnce() {
  return importing ??= (async () => {
    button.disabled = true;
    status.textContent = 'Importing the local dictionary…';
    try {
      const result = await ensureImported();
      status.textContent = 'Dictionary ready. ' + result.count.toLocaleString('en') + ' entries.';
      return result;
    } catch (error) {
      status.textContent = 'Import failed. Retry from this tab.';
      button.disabled = false;
      throw error;
    } finally { importing = undefined; }
  })();
}

button.addEventListener('click', () => void importOnce().catch(() => {}));
delay.addEventListener('change', () => {
  if (delay.validity.valid && delay.value !== '') void chrome.storage.local.set({ hoverDelay: delay.valueAsNumber });
});
const { hoverDelay } = await chrome.storage.local.get('hoverDelay');
if (Number.isInteger(hoverDelay)) delay.value = String(hoverDelay);
const db = await openDictionary(name);
try {
  const count = await importMarker(db);
  status.textContent = count ? 'Dictionary ready. ' + count.toLocaleString('en') + ' entries.' : 'Dictionary has not been imported.';
  button.disabled = Boolean(count);
} finally { db.close(); }
globalThis.textSpikeSetup = { importOnce };
