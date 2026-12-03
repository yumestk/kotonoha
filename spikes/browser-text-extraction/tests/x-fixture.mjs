import assert from 'node:assert/strict';
import { resolve,join } from 'node:path';
import { readFile,writeFile } from 'node:fs/promises';
import { browser,fixtures,hover,lookupReady,stop,until } from './browser.mjs';
const [executable,profile,extension,dest]=process.argv.slice(2);
const b=await browser({executable,profile:resolve(profile),extension:resolve(extension)});
const body=await readFile(join(fixtures,'reading.html'));
const url='https://x.com/phase0b-fixture';
const evidence={version:b.version.product,fixture:true,url,rows:[]};
try {
  const page=await b.open(url,{body:body.toString('base64')});
  await page.diagnostics();
  await page.offline();
  for (const [id,word,url,kind] of [
    ['post-body','buffer','https://x.com/test/status/123','post'],
    ['quoted-body','cache','https://x.com/quote/status/124','post'],
    ['reply-body','thread','https://x.com/phase0b-fixture','page'],
  ]) {
    await page.key('Escape');
    const limit=(await page.diagnostics()).paints;
    await hover(page,'#'+id,word);
    const result=await lookupReady(page,word,limit);
    evidence.rows.push({id,...result});
    assert.equal(result.context.sourceUrl,url);
    assert.equal(result.context.sourceKind,kind);
    assert(!/handle|likes|quoted cache.*reply/i.test(result.context.sentence));
  }
  await page.key('Escape');
  const beforeChrome = await page.diagnostics();
  await hover(page,'#fake-post > p','handle');
  await stop(180);
  assert.equal((await page.diagnostics()).queries,beforeChrome.queries);
  assert.equal(await page.popup(),null);
  await hover(page,'#post-body','buffer');
  const original = await lookupReady(page,'buffer',beforeChrome.paints);
  await page.evaluate('[document.querySelector("#fake-post > a").href="https://x.com/test/status/127",'+
    'document.querySelector("#post-body").textContent="The new cache was reused."]');
  await until(async()=>!await page.popup());
  let paints = (await page.diagnostics()).paints;
  await hover(page,'#post-body','cache');
  const recycled = await lookupReady(page,'cache',paints);
  assert.equal(recycled.context.sentence,'The new cache was reused.');
  assert.equal(recycled.context.sourceUrl,'https://x.com/test/status/127');
  await page.evaluate('history.pushState({},"","/phase0b-reused")');
  await until(async()=>!await page.popup());
  await page.evaluate('document.body.insertAdjacentHTML("beforeend",'+JSON.stringify(
    '<article data-testid="tweet"><div data-testid="tweetText" id="inserted-post">The connection was inserted.</div></article>')+')');
  paints = (await page.diagnostics()).paints;
  await hover(page,'#inserted-post','connection');
  const appended = await lookupReady(page,'connection',paints);
  assert.equal(appended.context.sentence,'The connection was inserted.');
  assert.equal(appended.context.sourceUrl,'https://x.com/phase0b-reused');
  evidence.dynamic={uiExcluded:true, original, recycled, appended, navigationDismissed:true};

} finally {
  await writeFile(dest,JSON.stringify(evidence,null,2)+'\n');
  await b.close();
}
