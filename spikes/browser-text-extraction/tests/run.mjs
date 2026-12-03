import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { arch, cpus, release, totalmem } from 'node:os';
import { browser, fixtureServer, fixtures, hover, locate, lookupReady, select, stop, until } from './browser.mjs';

const [executable, profileArg, extensionArg, resultPath] = process.argv.slice(2);
if (!resultPath) throw new Error('Usage: node tests/run.mjs BROWSER PROFILE TEST_EXTENSION OUTPUT_JSON');
const profile = resolve(profileArg);
const extension = resolve(extensionArg);
const server = await fixtureServer();
const b = await browser({ executable, profile, extension });
const evidence = { version: b.version.product, platform: { os: release(), arch: arch(), cpu: cpus()[0].model, ramBytes: totalmem() },
  fixture: 'reading.html', samples: [], checks: [], performance: [], network: [] };
let fixture;
const check = async (name, fn) => {
  try {
    const details = await fn();
    evidence.checks.push({name, ok:true, ...(details && {details})});
    console.log('PASS', name);
  } catch (error) {
    evidence.checks.push({name, ok:false, error:error.message});
    console.log('FAIL', name, error.message.slice(0,180));
  }
  await writeFile(resultPath,JSON.stringify(evidence,null,2)+'\n');
};
const sleepForDelay = () => stop(185);
const esc = async page => { await page.key('Escape'); await page.key('Escape',0,'keyUp'); };
const click = async (page, x, y) => {
  for (const type of ['mousePressed','mouseReleased']) await page.send('Input.dispatchMouseEvent',
    {type,x,y,button:'left',clickCount:1});
};
const assertClosed = async page => assert.equal(await page.popup(), null);
const assertOpen = async (page, word, status) => {
  const v = await page.popup();
  assert.equal(v?.title,word);
  if (status) assert.match(v.status,status);
  return v;
};
const lookup = async (page, selector, word, nth = 0, noScroll = false, character) => {
  await esc(page);
  const baseline = await page.diagnostics();
  const point = await hover(page, selector, word, nth, character, !noScroll);
  const got = await lookupReady(page, word, baseline.paints);
  assert.equal(got.context.surfaceForm, word);
  assert.equal(got.context.sentence.slice(got.context.targetStart, got.context.targetEnd), word);
  const popup = await assertOpen(page, word);
  assert.equal(popup.marker,word);
  assert.equal(await page.evaluate('document.querySelectorAll("[data-text-spike-popup]").length'),1);
  return { got, point, popup };
};
const phrase = async (page, selector, source, query, backwards = false) => {
  await esc(page);
  const before = await page.diagnostics();
  await page.evaluate(select(selector, source, backwards));
  await sleepForDelay();
  assert.equal((await page.diagnostics()).queries,before.queries,'Selection alone should not query');
  await assertClosed(page);
  await page.key('Enter',9);
  await page.key('Enter',9,'keyUp');
  const info = await lookupReady(page, query, before.paints);
  assert.equal(info.trigger, 'selection');
  assert.equal(info.context.sentence.slice(info.context.targetStart, info.context.targetEnd), info.context.surfaceForm);
  return info;
};

try {
  fixture = await b.open(server.url);
  await fixture.diagnostics();
  await fixture.offline();
  const networkBaseline = fixture.requests.length;
  const sampleRows = JSON.parse(await readFile(join(fixtures,'cases.json')));
  for (const [id, word, sentence, type, nth = 0] of sampleRows) {
    await check(id+'/'+word, async () => {
      let captured;
      try { captured = await lookup(fixture,'#'+id,word,nth); }
      catch(error) {
        const actual = await fixture.diagnostics().catch(()=>null);
        throw new Error(error.message + ' ' + JSON.stringify(actual));
      }
      const {got,point} = captured;
      const offset = nth ? sentence.lastIndexOf(word) : sentence.indexOf(word);
      assert.equal(got.context.sentence,sentence);
      assert.equal(got.context.type,type);
      assert.equal(got.context.targetStart,offset);
      assert.equal(got.context.targetEnd,offset+word.length);
      assert.equal(got.context.pageTitle,'English reading fixture');
      assert.equal(got.context.sourceUrl,server.url);
      if (id === 'morph') assert(got.lemmas.some(x=> x === (word === 'running' ? 'run' : 'address')));
      evidence.samples.push({id,word,expected:{sentence,type,offset},point,...got});
    });
  }
  await check('normal motion, whitespace, punctuation, invalid controls', async ()=>{
    await esc(fixture);
    const before=(await fixture.diagnostics()).queries;
    const good=await fixture.evaluate(locate('#plain','overhead'));
    await fixture.mouse(good.x,good.y);
    await sleepForDelay();
    const space=await fixture.evaluate(locate('#space','One ',0,3));
    await fixture.mouse(space.x,space.y,1); await sleepForDelay();
    const dot=await fixture.evaluate(locate('#space','next.',0,4));
    await fixture.mouse(dot.x,dot.y,1); await sleepForDelay();
    for (const selector of ['#input','#editor','#textarea','#codeblock','#art']) {
      const xy=await fixture.evaluate('(() => {const e=document.querySelector('+JSON.stringify(selector)+');e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return [r.left+13,r.top+14]})()');
      await fixture.mouse(...xy,1); await sleepForDelay();
    }
    assert.equal((await fixture.diagnostics()).queries,before);
    await assertClosed(fixture);
  });
  await check('page-script synthetic pointer and keyboard events cannot trigger capture', async ()=>{
    await esc(fixture);
    const before=(await fixture.diagnostics()).queries;
    const point=await fixture.evaluate(locate('#plain','overhead'));
    await fixture.evaluate('document.querySelector("#plain").dispatchEvent(new PointerEvent("pointermove",'+
      JSON.stringify({bubbles:true, pointerType:'mouse', altKey:true, clientX:point.x, clientY:point.y})+'))');
    await fixture.evaluate(select('#plain','overhead'));
    await fixture.evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,key:"Enter",altKey:true,shiftKey:true}))');
    await sleepForDelay();
    await assertClosed(fixture);
    assert.equal((await fixture.diagnostics()).queries,before);
    await fixture.evaluate('getSelection().removeAllRanges()');
  });
  await check('active word and backwards rich phrase selection', async ()=>{
    const simple=await phrase(fixture,'#plain','overhead','overhead');
    const cross=await phrase(fixture,'#selection','figure out','figure out',true);
    assert.equal(simple.status,'found'); assert.equal(cross.status,'found');
    assert.equal(cross.context.sentence,'Can you figure out why?');
    assert.equal(cross.context.targetStart,8);
    await assertOpen(fixture,'figure out',/candidate/);
    const quoted=await phrase(fixture,'#selection','“out of the box”','out of the box');
    assert.equal(quoted.rawHit,'“out of the box”');
    assert.equal(quoted.status,'found');
    await fixture.evaluate('getSelection().removeAllRanges()');
    await until(async()=>!await fixture.popup());
    return {simple,cross,quoted};
  });
  await check('selection missing phrase, empty, oversized, cross-paragraph', async ()=>{
    const missing=await phrase(fixture,'#unknown','zzzz from a made up list','zzzz from a made up list');
    assert.equal(missing.status,'not-found');
    await assertOpen(fixture,missing.query,/No entry found/);
    await esc(fixture);
    const before=(await fixture.diagnostics()).queries;
    await fixture.evaluate('getSelection().removeAllRanges()');
    await fixture.key('Enter',9);
    await fixture.evaluate(select('#oversized','cache '.repeat(40)));
    await fixture.key('Enter',9);
    await fixture.evaluate('getSelection().setBaseAndExtent(document.querySelector("#prior").firstChild,0,document.querySelector("#context").firstChild,8)');
    await fixture.key('Enter',9);
    await sleepForDelay();
    assert.equal((await fixture.diagnostics()).queries,before);
    await assertClosed(fixture);
  });
  await check('real pointer drag is passive until the lookup chord', async ()=>{
    await esc(fixture);
    const start=await fixture.evaluate(locate('#selection','figure out',0,0));
    const end=await fixture.evaluate(locate('#selection','figure out',0,9));
    const x1=start.rect.left+.25, x2=end.rect.right-.25, y=start.y;
    await fixture.mouse(x1,y);
    const before=await fixture.diagnostics();
    await fixture.send('Input.dispatchMouseEvent',{type:'mousePressed',x:x1,y,button:'left',clickCount:1});
    await fixture.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:x2,y,button:'left',buttons:1});
    await fixture.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:x2,y,button:'left',clickCount:1});
    assert.equal(await fixture.evaluate('getSelection().toString()'),'figure out');
    await sleepForDelay();
    assert.equal((await fixture.diagnostics()).queries,before.queries);
    await fixture.key('Enter',9);
    assert.equal((await lookupReady(fixture,'figure out',before.paints)).status,'found');
    await fixture.evaluate('getSelection().removeAllRanges()');
  });
  await check('replacement, reference offsets, appended sibling and SPA navigation', async ()=>{
    const first=await lookup(fixture,'#changing','buffer');
    await fixture.evaluate('document.querySelector("#changing").firstChild.data="The cache was updated in place."');
    await until(async()=>!await fixture.popup());
    const changed=await lookup(fixture,'#changing','cache');
    assert.equal(changed.got.context.sentence,'The cache was updated in place.');
    await fixture.evaluate('document.querySelector("#dynamic").insertAdjacentHTML("beforeend","<p id=appended>A thread was appended.</p>")');
    await assertOpen(fixture,'cache');
    const appended=await lookup(fixture,'#appended','thread');
    assert.equal(appended.got.context.sentence,'A thread was appended.');
    await fixture.evaluate('history.pushState({},"","?nav=1")');
    await until(async()=>!await fixture.popup());
    const again=await lookup(fixture,'#appended','thread');
    assert.match(again.got.context.sourceUrl,/\?nav=1$/);
    return {before:first.got.context,after:changed.got.context,appended:again.got.context};
  });
  await check('released modifier cancels pending; open popup can be entered and selected', async ()=>{
    await esc(fixture);
    const before=await fixture.diagnostics();
    await hover(fixture,'#plain','overhead');
    await fixture.key('Alt',0,'keyUp');
    await sleepForDelay();
    assert.equal((await fixture.diagnostics()).queries,before.queries);
    const {popup,point}=await lookup(fixture,'#plain','overhead');
    await fixture.key('Alt',0,'keyUp');
    await assertOpen(fixture,'overhead');
    await fixture.mouse(point.x, (point.y+popup.y)/2,1);
    await fixture.mouse(popup.x+13,popup.y+12,1);
    await sleepForDelay();
    await assertOpen(fixture,'overhead');
    const button=popup.buttonRect;
    await click(fixture,button.x+button.width/2,button.y+button.height/2);
    await assertOpen(fixture,'overhead',/Meaning selected/);
    await click(fixture,1,2);
    await assertClosed(fixture);
  });
  await check('link click, scroll close, edge position and internal scrolling', async ()=>{
    const a=await fixture.evaluate(locate('#normal-link','connection'));
    await click(fixture,a.x,a.y);
    await until(async()=>await fixture.evaluate('location.hash')==='#normal').catch(error=>{throw new Error("link click: "+error.message)});
    const right=await lookup(fixture,'#at-edge','thread');
    const viewport=await fixture.evaluate('({w:innerWidth,h:innerHeight})');
    assert(right.popup.right <= viewport.w && right.popup.x>=0);
    assert(right.popup.y >= right.point.rect.bottom || right.popup.bottom <= right.point.rect.top);
    await fixture.evaluate('scrollBy(0,160)');
    await until(async()=>!await fixture.popup());
    await fixture.evaluate('scrollTo(0,document.documentElement.scrollHeight);new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    const bottom=await lookup(fixture,'#near-bottom','thread',0,true);
    assert(bottom.popup.bottom<=viewport.h && bottom.popup.y>=0);
    assert(bottom.popup.bottom <= bottom.point.rect.top);
    assert(bottom.popup.scrollHeight>bottom.popup.height);
    await fixture.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:bottom.popup.x+30,y:bottom.popup.y+60,deltaX:0,deltaY:140});
    await until(async()=> (await fixture.popup())?.scrollTop>0).catch(async error=>{throw new Error("popup scroll: "+error.message+" "+JSON.stringify(await fixture.popup()))});
    await assertOpen(fixture,'thread');
    await esc(fixture);
  });
  await check('rendered viewport scale, CSS zoom and layout isolation', async ()=>{
    const baseline=await fixture.evaluate('document.querySelector("#plain").getBoundingClientRect().width');
    await lookup(fixture,'#plain','overhead');
    assert.equal(await fixture.evaluate('document.querySelector("#plain").getBoundingClientRect().width'),baseline);
    assert.equal(await fixture.evaluate('document.querySelector("[data-text-spike-popup]").shadowRoot'),null);
    await fixture.evaluate('document.body.style.zoom="1.25"');
    const zoomed=await lookup(fixture,'#tiny','cache');
    assert(zoomed.popup.right<=await fixture.evaluate('innerWidth'));
    await fixture.evaluate('document.body.style.zoom=""');
    await fixture.send('Emulation.setPageScaleFactor',{pageScaleFactor:1.25});
    assert((await fixture.evaluate('visualViewport.scale'))>1);
    const scaled=await lookup(fixture,'#plain','overhead');
    assert.equal(scaled.got.context.surfaceForm,'overhead');
    await fixture.send('Emulation.setPageScaleFactor',{pageScaleFactor:1});
  });
  await check('long repeated hover performs one lookup within a word', async ()=>{
    const {point}=await lookup(fixture,'#plain','overhead');
    const n=(await fixture.diagnostics()).queries;
    await fixture.mouse(point.x+1,point.y,1);
    await sleepForDelay();
    assert.equal((await fixture.diagnostics()).queries,n);
  });
  await check('large warm reading series and steady/late timing samples',async ()=>{
    const words=[['#plain','overhead'],['#nested','bounded'],['#tiny','cache'],['#quote','thread'],['#morph','running']];
    for(let j=0;j<80;j++){
      const [sel,word]=words[j%words.length];
      const {got}=await lookup(fixture,sel,word);
      assert.equal(got.status,'found');
      evidence.performance.push({i:j,phase:j<40?'early':'late',...got});
    }
  });
  await check('actual Worker termination and wake in an offline fixture',async ()=>{
    await esc(fixture);
    const prior=await lookup(fixture,'#plain','overhead');
    const before=await b.worker();
    assert(before && !before.attached);
    await fixture.send('ServiceWorker.stopAllWorkers');
    await until(async()=>!await b.worker());
    const resumed=await lookup(fixture,'#nested','bounded');
    const after=await b.worker();
    assert.notEqual(prior.got.workerEpoch,resumed.got.workerEpoch);
    assert.notEqual(before.targetId,after?.targetId);
    assert.equal(resumed.got.status,'found');
    return {before:before.targetId,after:after.targetId,prior:prior.got.workerEpoch,resumed:resumed.got};
  });
  evidence.network.push(...fixture.requests.slice(networkBaseline).map(r=>r.url));
  await fixture.close();
  const fault = await b.open(server.url+'?faults=1');
  await fault.diagnostics();
  await fault.offline();
  const faultStart = fault.requests.length;
  const pending = async () => {
    await esc(fault);
    const before = await fault.diagnostics();
    await hover(fault,'#race','Sluggish');
    await until(async()=> (await fault.diagnostics()).queries>before.queries);
    return before;
  };
  await check('out-of-order response never overwrites newer popup',async ()=>{
    const before=await pending();
    await hover(fault,'#race','cache',0,undefined,false);
    const fast=await lookupReady(fault,'cache',before.paints);
    await until(async()=> (await fault.diagnostics()).staleDrops>before.staleDrops);
    await assertOpen(fault,'cache');
    assert.equal(fast.status,'found');
  });
  await check('dismissal and same-document navigation invalidate pending work',async ()=>{
    let before=await pending();
    await esc(fault);
    await until(async()=> (await fault.diagnostics()).staleDrops>before.staleDrops);
    await assertClosed(fault);
    before=await pending();
    await fault.evaluate('history.pushState({},"","?faults=1&route=2")');
    await until(async()=> (await fault.diagnostics()).staleDrops>before.staleDrops);
    await assertClosed(fault);
  });
  await check('worker query failure status',async ()=>{
    const failed=await lookup(fault,'#morph','issue');
    assert.equal(failed.got.status,'error');
    await assertOpen(fault,'issue',/lookup failed/i);
  });
  evidence.network.push(...fault.requests.slice(faultStart).map(r=>r.url));
  await fault.close();
  await check('unload leaves the document and keyboard interaction intact', async()=>{
    const disposable=await browser({executable,profile:profile+'-unload',extension});
    try {
      const p=await disposable.open(server.url);
      await p.diagnostics();
      const got=await lookup(p,'#plain','overhead');
      assert.equal(got.got.status,'not-ready');
      await disposable.cdp.send('Extensions.uninstall',{id:disposable.install});
      await p.mouse(8,12);
      await until(()=>p.evaluate('!document.querySelector("[data-text-spike-popup]")'));
      assert.match(await p.evaluate('document.querySelector("#plain").textContent'),/overhead/);
    } finally { await disposable.close(); }
  });
  await check('zero requests after fixtures were switched offline',async()=>assert.deepEqual(evidence.network,[]));
  await check('configurable hover delay and tab focus dismissal', async()=>{
    const settings = await b.open(b.origin+'/options.html');
    try {
      await until(()=>settings.evaluate('Boolean(globalThis.textSpikeSetup)'));
      await settings.evaluate('chrome.storage.local.set({hoverDelay:30})');
      const p=await b.open(server.url);
      try {
        await p.diagnostics();
        const sample=await lookup(p,'#plain','overhead');
        assert(sample.got.hoverWaitMs>=26 && sample.got.hoverWaitMs<100);
        await settings.send('Page.bringToFront');
        await until(async()=>!await p.popup());
      } finally { await p.close(); }
    } finally {
      await settings.evaluate('chrome.storage.local.set({hoverDelay:110})');
      await settings.close();
    }
  });
  await check('no uncaught page or extension errors',async()=>assert.deepEqual(b.errors,[]));
} finally {
  evidence.errors = b.errors;
  await writeFile(resultPath,JSON.stringify(evidence,null,2)+'\n');
  await b.close();
  server.close();
}
if(evidence.checks.some(c=>!c.ok)) process.exitCode=1;
