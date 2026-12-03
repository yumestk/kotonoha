import { resolve } from 'node:path';
import { browser, until, stop } from './browser.mjs';
const [executable, profile, extension] = process.argv.slice(2);
const b = await browser({executable,profile:resolve(profile),extension:resolve(extension)});
try {
  const options = await b.open(b.origin+'/options.html');
  await until(()=>options.evaluate('Boolean(globalThis.textSpikeSetup)'));
  await options.evaluate('setTimeout(() => chrome.runtime.reload(), 0); true');
  await stop(700);
  const probe=await b.open(b.origin+'/options.html');
  await until(()=>probe.evaluate('Boolean(globalThis.textSpikeSetup)'));
  const result=await probe.evaluate('textSpikeSetup.importOnce()');
  if (result.imported || result.count!==1444995) throw new Error('Refresh did not preserve the imported dictionary.');
} finally { await b.close(); }
