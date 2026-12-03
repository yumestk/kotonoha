import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { browser, hover, lookupReady, stop, until } from './browser.mjs';
const [executable,profile,extension,dest]=process.argv.slice(2);
const app=await browser({executable,profile:resolve(profile),extension:resolve(extension),allowNetwork:true});
const results=[];
function observe() {
  const page = [...document.querySelectorAll('.markdown-body')];
  const reveal = [...document.querySelectorAll('button, a')].find(e => {
    const text=(e.innerText || e.getAttribute('aria-label') || '').trim();
    return /^(?:load|show|view)\s+(?:\d+\s+)?(?:more|previous|older)\s+comments\b/i.test(text)
      && e.getBoundingClientRect().height > 0;
  });
  return { count:page.length, reveal:reveal?.innerText ?? null };
}
try {
  for(const url of ['https://github.com/microsoft/TypeScript/issues/1213',
    'https://github.com/microsoft/TypeScript/issues/12936','https://github.com/rust-lang/rust/issues/53667']) {
    let page;
    const evidence={url};
    try {
      page=await app.open(url);
      await until(async()=> (await page.evaluate('document.querySelectorAll(".markdown-body").length'))>0);
      evidence.before=await page.evaluate('('+observe.toString()+')()');
      const requestStart=page.requests.length;
      const marker = await page.evaluate('(() => {'+
        'const list=[...document.querySelectorAll("button, a")]; const e=list.find(el=> /^(?:load|show|view)\\s+(?:\\d+\\s+)?(?:more|previous|older)\\s+comments\\b/i.test((el.innerText||el.getAttribute("aria-label")||"").trim())&&el.getBoundingClientRect().height>0);'+
        'if(!e){scrollTo({top:document.documentElement.scrollHeight,behavior:"instant"});return null;}'+
        'e.scrollIntoView({behavior:"instant",block:"center"}); const r=e.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};})()');
      if(marker) for(const type of ['mousePressed','mouseReleased']) await page.send('Input.dispatchMouseEvent',
        {type,...marker,button:'left',clickCount:1});
      await stop(1100);
      evidence.after=await page.evaluate('('+observe.toString()+')()');
      evidence.additionalRequests=page.requests.slice(requestStart).map(r=>r.url).filter(value=>value.startsWith('https://github.com/')).length;
      evidence.expansionObserved=evidence.after.count>evidence.before.count;
      if(evidence.expansionObserved) {
        const candidate=await page.evaluate('(() => {const blocks=[...document.querySelectorAll(".markdown-body")];'+
          'const el=blocks.at(-1)?.querySelector("p"); const word=el?.innerText.match(/\\b[A-Za-z]{4,}\\b/)?.[0];'+
          'const path=[];for(let n=el;n&&n!==document.documentElement;n=n.parentElement)path.unshift(n.tagName.toLowerCase()+":nth-child("+([...n.parentElement.children].indexOf(n)+1)+")");'+
          'return word?{word,path:path.join(">")}:null;})()');
        if(candidate) { await page.diagnostics(); await hover(page,candidate.path,candidate.word);
          const result=await lookupReady(page,candidate.word); evidence.lookup={query:result.query,status:result.status}; }
      }
    } catch(error){evidence.error=error.message;}
    finally{if(page)await page.close().catch(()=>{});results.push(evidence);}
  }
} finally {
  await writeFile(dest,JSON.stringify({version:app.version.product,tests:results},null,2)+'\n');
  await app.close();
}
