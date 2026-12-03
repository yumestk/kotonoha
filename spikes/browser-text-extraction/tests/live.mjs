import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { browser, hover, lookupReady, until } from './browser.mjs';
const [executable, profile, extension, dest] = process.argv.slice(2);
if (!dest) throw new Error('Usage: node tests/live.mjs BROWSER PROFILE EXTENSION OUTPUT_JSON');

const matrix = [
  ['GitHub README','https://github.com/redis/redis','article.markdown-body p, #readme p','cache'],
  ['GitHub Issue body','https://github.com/microsoft/TypeScript/issues/1213','.markdown-body p','type','body'],
  ['GitHub Issue comment','https://github.com/microsoft/TypeScript/issues/1213','.markdown-body p','type','comment'],
  ['GitHub PR description','https://github.com/microsoft/TypeScript/pull/51865','.comment-body p, .markdown-body p','modifier','body'],
  ['GitHub PR comment','https://github.com/microsoft/TypeScript/pull/50813','.comment-body p, .markdown-body p','type','comment'],
  ['Go Documentation','https://go.dev/blog/pipelines','article p, main p','channel'],
  ['MDN Web Docs','https://developer.mozilla.org/en-US/docs/Web/API/Document/caretPositionFromPoint','main p','document'],
  ['X public timeline','https://x.com/NASA','[data-testid="tweetText"]','space'],
  ['X public post','https://x.com/NASA/status/1801340374107779214','[data-testid="tweetText"]','space'],
  ['GitHub repository navigation target','https://github.com/golang/go','article.markdown-body p, #readme p','language'],
];
const b = await browser({ executable, profile:resolve(profile), extension:resolve(extension), allowNetwork:true });
const evidence = [];
function targets(css, preferred, region) {
  const elements = [...document.querySelectorAll(css)].filter(e => e.getBoundingClientRect().height > 6);
  const group = e => e.closest('.markdown-body,[data-testid="comment-body"]');
  const groups = [...new Set(elements.map(group))];
  const available = [];
  for (const element of elements) {
    const index = groups.indexOf(group(element));
    if (region === 'comment' && index <= 0 || region === 'body' && index !== 0) continue;
    const words = element.innerText.match(/\b[A-Za-z][A-Za-z'-]{3,}\b/g) ?? [];
    if (words.length < 4) continue;
    const ideal = words.find(w => w.toLowerCase() === preferred);
    const chain = [];
    for (let n = element; n && n !== document.documentElement; n = n.parentElement) {
      const i = [...n.parentElement.children].indexOf(n) + 1;
      chain.unshift(n.tagName.toLowerCase() + ':nth-child(' + i + ')');
    }
    available.push({ path: chain.join('>'), word: ideal ?? words[0], preferred:Boolean(ideal), groupIndex:index,
      wrapper: element.closest('[id^="issuecomment-"],[id^="discussion_r"],[data-testid="comment-body"],.timeline-comment,article')?.id ?? null,
      richInline: Boolean(element.querySelector('a,em,code,strong')) });
  }
  return available.sort((a,b)=>Number(b.preferred)-Number(a.preferred)).slice(0,9);
}
try {
  let repoPage;
  for (const [label, url, selector, preferred, region] of matrix) {
    const result = { label, url, attempts:[] };
    let page;
    try {
      if(label.endsWith('navigation target') && repoPage) {
        page=repoPage;
        await page.send("Page.bringToFront");
        const nav=await page.send('Page.navigate',{url});
        if(nav.errorText) throw new Error(nav.errorText);
        await until(()=>page.evaluate('location.href==='+JSON.stringify(url)).catch(()=>false));
        result.sameTabNavigation=true;
      } else page = await b.open(url);
      const found = await until(async () => {
        const values = await page.evaluate('(' + targets.toString() + ')(' + [selector,preferred,region ?? null].map(JSON.stringify).join(',') + ')').catch(()=>[]);
        return values.length && values;
      }, 9000).catch(() => null);
      result.load = await page.evaluate('({ url:location.href,title:document.title,textLength:document.body?.innerText.length, matching:document.querySelectorAll(' + JSON.stringify(selector) + ').length })');
      result.documents = page.documents;
      if (!found) { result.outcome='not-observed'; continue; }
      await page.diagnostics();
      for(const marker of found) {
        try {
          const before=(await page.diagnostics()).paints;
          const at = await hover(page, marker.path, marker.word);
          const top = await page.evaluate('(() => {const x='+at.x+',y='+at.y+';const e=document.elementFromPoint(x,y);return {inViewport:x>=0&&y>=0&&x<innerWidth&&y<innerHeight,tag:e?.tagName,hidden:Boolean(e?.closest("[aria-hidden=true]"))}})()');
          const detected = top.inViewport ? await page.ext('(() => {const d=TextSpike.fromPoint(' + at.x + ',' + at.y + ');return d ? {query:d.query,rawHit:d.rawHit}:null})()') : null;
          result.attempts.push({word:marker.word,coordinate:at,top,detected});
          if(detected?.query!==marker.word) continue;
          const observation = await lookupReady(page, marker.word, before);
          assert.equal(observation.context.sentence.slice(observation.context.targetStart, observation.context.targetEnd), marker.word);
          result.outcome = 'pass';
          result.sample = { ...marker, coordinates: at, ...observation,
            context: { ...observation.context, sentence: observation.context.sentence.split(/\s+/).length > 23
              ? '<long context omitted from artifact>' : observation.context.sentence } };
          await page.key('Escape');
          assert.equal(await page.popup(), null);
          result.dismissed = true;
          break;
        } catch(error) { result.attempts.push({word:marker.word,error:error.message}); }
      }
      result.outcome ??= 'failed';
      if(result.outcome==='failed') result.error='No sampled visible paragraph completed lookup';
      if(label==='GitHub README') repoPage=page;
    } catch (error) {
      result.outcome = 'failed';
      result.error = error.message;
    } finally {
      if(page) {
        result.extensionNetworkRequests = page.requests.filter(request =>
          request.url.startsWith('chrome-extension://') || JSON.stringify(request.initiator).includes('chrome-extension://')).length;
        if (page!==repoPage || label.endsWith('navigation target')) await page.close().catch(()=>{});
      }
      evidence.push(result);
      console.log(label, result.outcome, result.error ?? result.sample?.status ?? result.load?.url ?? '');
      await writeFile(dest, JSON.stringify({ version:b.version.product, tests:evidence }, null, 2)+'\n');
    }
  }
} finally { await b.close(); }
