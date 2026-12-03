import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const results = resolve(process.argv[2] ?? join(here,'results'));
const out = {};
const read = async f => JSON.parse(await readFile(join(results,f),'utf8'));
function describe(rows, value) {
  const sorted = rows.map(value).filter(Number.isFinite).sort((a,b)=>a-b);
  const percentile = p => Number(sorted[Math.ceil(sorted.length*p)-1].toFixed(3));
  return sorted.length ? { n:sorted.length,p50:percentile(.5),p95:percentile(.95),max:percentile(1) } : null;
}
for(const browser of ['chrome','edge']) {
  const evidence=await read('local-'+browser+'.json');
  const cases=evidence.checks;
  const rows=evidence.performance;
  const metrics=Object.fromEntries([
    ['textExtractionMs',s=>s.hitMs+s.boundaryMs+s.contextMs],
    ...['hitMs','boundaryMs','contextMs','messageOverheadMs','lookupRoundTripMs','dictionaryMs',
      'initializationMs','popupRenderMs','triggerToVisibleMs','hoverWaitMs'].map(k=>[k,s=>s[k]]),
  ].map(([k,measure])=>[k,describe(rows,measure)]));
  const restart=await read('restart-'+browser+'.json').catch(()=>null);
  out[browser]={version:evidence.version, platform:evidence.platform, checks:{passed:cases.filter(c=>c.ok).length,
    total:cases.length,failures:cases.filter(c=>!c.ok).map(c=>c.name)}, coordinateSamples:evidence.samples.length,
    metrics, earlyTrigger:describe(rows.filter(r=>r.phase==='early'),s=>s.triggerToVisibleMs),
    lateTrigger:describe(rows.filter(r=>r.phase==='late'),s=>s.triggerToVisibleMs), offlineRequests:evidence.network.length,
    firstAfterWorkerStop:evidence.checks.find(r=>r.name.startsWith('actual Worker termination'))?.details?.resumed ?? null,
    browserRestart:restart ? { automaticInstallationPersisted:restart.automaticInstallationPersisted,
      reattachedForDictionaryTest:restart.reattachedForDictionaryTest ?? false, offlineResult:restart.offlineLookup?.status } : null};
}
const live=await read('live-chrome.json');
out.live=live.tests.map(t=>({label:t.label,outcome:t.outcome,status:t.sample?.status??null,error:t.error??null}));
await writeFile(join(results,'summary.json'),JSON.stringify(out,null,2)+'\n');
console.log(join(results,'summary.json'));
