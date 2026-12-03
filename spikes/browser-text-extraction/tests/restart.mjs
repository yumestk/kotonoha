import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { browser, fixtureServer, hover, lookupReady, until } from './browser.mjs';
const [executable, profileArg, extensionArg, resultPath] = process.argv.slice(2);
if (!resultPath) throw new Error('Usage: node tests/restart.mjs BROWSER PROFILE TEST_EXTENSION OUTPUT_JSON');
const profile=resolve(profileArg);
const extension=resolve(extensionArg);
const server=await fixtureServer();
let b=await browser({executable,profile,extension});
const id=b.install;
const firstPid=b.cdp.pid;
const record={version:b.version.product, id, beforePid:firstPid};
try {
  const options=await b.open(b.origin+'/options.html');
  await until(()=>options.evaluate('Boolean(globalThis.textSpikeSetup)'));
  const prior=await options.evaluate('textSpikeSetup.importOnce()', {timeout:150000});
  assert(!prior.imported,'Expected an already-imported dictionary');
  record.setup=prior;
  await b.close();
  b=await browser({executable,profile,extension,expectedId:id,allowInstall:false});
  record.afterPid=b.cdp.pid;
  assert.notEqual(record.afterPid,firstPid);
  record.automaticInstallationPersisted=b.alreadyInstalled;
  if(!b.install) {
    await b.close();
    b=await browser({executable,profile,extension,expectedId:id});
    record.reattachedForDictionaryTest=true;
  }
  const page=await b.open(server.url);
  await page.diagnostics();
  await page.offline();
  const before=page.requests.length;
  await hover(page,'#plain','overhead');
  record.offlineLookup=await lookupReady(page,'overhead');
  record.requests=page.requests.slice(before).map(r=>r.url);
  assert.deepEqual(record.requests,[]);
  assert.equal(record.offlineLookup.status,'found');
  assert(record.offlineLookup.candidates>0);
  record.errors=b.errors;
  assert.deepEqual(record.errors,[]);
  console.log(JSON.stringify({version:record.version, automaticInstallationPersisted:record.automaticInstallationPersisted, dictionary:record.offlineLookup.status}));
} finally {
  await writeFile(resultPath,JSON.stringify(record,null,2)+'\n');
  await b.close();
  server.close();
}
