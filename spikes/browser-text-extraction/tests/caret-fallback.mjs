import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { browser,fixtureServer,hover,lookupReady } from './browser.mjs';
const [executable,profile,extension,dest]=process.argv.slice(2);
const server=await fixtureServer();
const b=await browser({executable,profile:resolve(profile),extension:resolve(extension)});
try {
  const p=await b.open(server.url);
  await p.diagnostics();
  await p.offline();
  await p.ext('Object.defineProperty(document,"caretPositionFromPoint",{value:undefined,configurable:true});true');
  await hover(p,'#rich','overhead');
  const evidence=await lookupReady(p,'overhead');
  assert.equal(evidence.caretApi,'caretRangeFromPoint');
  assert.equal(evidence.context.sentence,'This approach introduces additional memory overhead, but improves overall throughput.');
  assert.equal(evidence.status,'found');
  await writeFile(dest,JSON.stringify({version:b.version.product,evidence},null,2)+'\n');
} finally { await b.close(); server.close(); }
