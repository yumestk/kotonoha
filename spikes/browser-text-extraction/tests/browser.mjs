import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { launch } from '../../dictionary-engine/benchmark/cdp-pipe.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const spike = resolve(here, '..');
export const fixtures = join(spike, 'fixtures');
export const stop = delay;
export const literal = JSON.stringify;
export const edge = '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge';

export async function until(fn, ms = 4500) {
  const start = performance.now();
  while (performance.now() - start < ms) {
    const answer = await fn();
    if (answer) return answer;
    await delay(25);
  }
  throw new Error('Timed out waiting for browser state');
}

export async function fixtureServer() {
  const html = await readFile(join(fixtures, 'reading.html'));
  const server = createServer((req, res) => {
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (path !== '/reading.html') { res.writeHead(204).end(); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(html);
  });
  await new Promise((resolve, reject) => server.on('error', reject).listen(0, '127.0.0.1', resolve));
  return { url: 'http://127.0.0.1:' + server.address().port + '/reading.html', close: () => server.close() };
}

export async function testPackage(source, target) {
  await cp(source, target, { recursive: true });
  // Test-only delayed/error replies. The manually installable bundle is unmodified.
  const path = join(target, 'worker.js');
  const body = await readFile(path, 'utf8');
  const needle = '  lookup(message.query).then(respond,';
  if (!body.includes(needle)) throw new Error('Test hook no longer matches the worker.');
  await writeFile(path, body.replace(needle,
    "  const fault = sender.url?.startsWith('http://127.0.0.1:') && new URL(sender.url).searchParams.has('faults');\n" +
    "  const response = fault && message.query.toLowerCase() === 'sluggish'\n" +
    "    ? lookup(message.query).then(async value => { await new Promise(r => setTimeout(r, 650)); return value; })\n" +
    "    : fault && message.query === 'issue' ? Promise.reject(new Error('Injected test error')) : lookup(message.query);\n" +
    "  response.then(respond,"));
}

export async function browser({ executable, profile, extension, allowNetwork = false, headless = true,
  expectedId, allowInstall = true, additional = [] }) {
  await mkdir(profile, { recursive: true });
  const cdp = launch(executable, [
    '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', '--window-size=1160,850',
    '--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--disable-sync',
    '--use-mock-keychain', '--password-store=basic', '--enable-unsafe-extension-debugging',
    '--disable-features=Translate', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', ...(headless ? ['--headless'] : []),
    ...(!allowNetwork ? ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1', '--no-proxy-server'] : []), ...additional,
  ]);
  try {
    const version = await cdp.send('Browser.getVersion');
    const { extensions } = await cdp.send('Extensions.getExtensions');
    const existing = extensions.find(item => item.path === extension || item.id === expectedId);
    const install = existing ? { id: existing.id } : allowInstall
      ? await cdp.send('Extensions.loadUnpacked', { path: extension }) : null;
    if (expectedId && install) assert.equal(install.id, expectedId);
    const pages = [];
    const errors = [];
    async function open(url, supplied) {
      const contextList = new Map();
      const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      const requests = [];
      for (const [event, fn] of [
        ['Runtime.executionContextCreated', e => contextList.set(e.context.id, e.context)],
        ['Runtime.executionContextDestroyed', e => contextList.delete(e.executionContextId)],
        ['Runtime.executionContextsCleared', () => contextList.clear()],
        ['Runtime.exceptionThrown', e => errors.push({ url, description: e.exceptionDetails.exception?.description ?? e.exceptionDetails.text })],
        ['ServiceWorker.workerErrorReported', ({ errorMessage: e }) => {
          if (install && e.sourceURL.startsWith('chrome-extension://' + install.id)) errors.push({ url: e.sourceURL, description: e.errorMessage });
        }],
        ['Network.requestWillBeSent', e => requests.push({ url: e.request.url, initiator: e.initiator })],
        ['Network.responseReceived', e => { if (e.type === 'Document') documents.push({ status: e.response.status, url: e.response.url }); }],
      ]) cdp.events.on(event, (value, id) => { if (id === sessionId) fn(value); });
      const documents = [];
      const send = (method, params, timeout) => cdp.send(method, params, sessionId, timeout);
      await Promise.all([send('Runtime.enable'), send('Page.enable'), send('Network.enable'), send('ServiceWorker.enable')]);
      if (supplied) {
        assert.equal(url, 'https://x.com/phase0b-fixture');
        cdp.events.on('Fetch.requestPaused', (e, id) => {
          if (id !== sessionId) return;
          void send('Fetch.fulfillRequest', { requestId: e.requestId, responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'text/html; charset=utf-8' }], body: supplied.body });
        });
        await send('Fetch.enable', { patterns: [{ urlPattern: url, resourceType: 'Document' }] });
      }
      const navigation = await send('Page.navigate', { url });
      if (navigation.errorText) throw new Error(navigation.errorText + ' at ' + url);
      const evaluate = async (expression, opts = {}) => {
        const { result, exceptionDetails } = await send('Runtime.evaluate', {
          expression, awaitPromise: true, returnByValue: true, contextId: opts.contextId,
        }, opts.timeout);
        if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      };
      const ext = async expression => {
        const id = await until(async () => {
          for (const [id, metadata] of contextList) {
            if (metadata.auxData?.isDefault || metadata.auxData?.type !== 'isolated') continue;
            if (await evaluate('Boolean(globalThis.__textSpikeDiagnostics)', { contextId: id }).catch(() => false)) return id;
          }
          return false;
        });
        return evaluate(expression, { contextId: id });
      };
      const page = { send, evaluate, ext, requests, documents, close: () => cdp.send('Target.closeTarget', { targetId }),
        diagnostics: () => ext('__textSpikeDiagnostics.state'),
        popup: () => ext('__textSpikeDiagnostics.popup()'),
        async offline() {
          await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
          assert.equal(await evaluate('navigator.onLine'), false);
        },
        async mouse(x, y, modifiers = 0) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers }, 5000); },
        async key(key, modifiers = 0, type = 'rawKeyDown') {
          const vk = { Escape: 27, Enter: 13, Alt: 18, Shift: 16 }[key];
          await send('Input.dispatchKeyEvent', { type, key, code: key === 'Alt' ? 'AltLeft' : key,
            modifiers, windowsVirtualKeyCode: vk }, 5000);
        },
      };
      pages.push(page);
      return page;
    }
    return { install: install?.id ?? null, alreadyInstalled: Boolean(existing), open, version, errors,
      cdp, pages, profile, close: cdp.close, origin: install && 'chrome-extension://' + install.id,
      async worker() {
        const { targetInfos } = await cdp.send('Target.getTargets');
        return targetInfos.find(t => t.type === 'service_worker' && t.url === 'chrome-extension://' + install?.id + '/worker.js');
      },
    };
  } catch (error) {
    await cdp.close();
    throw error;
  }
}

export const locate = (selector, form, ordinal = 0, char = Math.floor(form.length / 2), scroll = true) =>
  `(${function locateOnPage(selector, form, ordinal, char, scroll) {
    const element = document.querySelector(selector);
    if (!element) throw new Error('Missing selector ' + selector);
    if (scroll) element.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let joined = '';
    while (walker.nextNode()) {
      const node = walker.currentNode;
      nodes.push({ node, start: joined.length });
      joined += node.textContent;
    }
    let index = -1;
    for (let pass = 0; pass <= ordinal; pass++) {
      index = joined.indexOf(form, index + 1);
      if (index < 0) throw new Error('Target not found in ' + selector + ': ' + form);
    }
    const ref = (offset, end = false) => nodes.findLast(n => end ? n.start < offset : n.start <= offset);
    const single = index + char;
    const r = document.createRange();
    const a = ref(single);
    r.setStart(a.node, single - a.start);
    r.setEnd(a.node, single - a.start + 1);
    const rect = r.getClientRects()[0];
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, rect: rect.toJSON() };
  }.toString()})(${[selector, form, ordinal, char, scroll].map(JSON.stringify).join(',')})`;

export const select = (selector, text, backwards = false) =>
  `(${function selectOnPage(selector, text, backwards) {
    const element = document.querySelector(selector);
    element.scrollIntoView({ block: 'center' });
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes = [];
    let joined = '';
    while (walker.nextNode()) {
      const node = walker.currentNode;
      nodes.push({node, start: joined.length});
      joined += node.textContent;
    }
    const start = joined.indexOf(text);
    if (start < 0) throw new Error('Missing selection text ' + text);
    const end = start + text.length;
    const a = nodes.findLast(n => n.start <= start);
    const b = nodes.findLast(n => n.start < end);
    const selection = document.getSelection();
    const pair = [a.node, start - a.start, b.node, end - b.start];
    selection.setBaseAndExtent(...(backwards ? [...pair.slice(2), ...pair.slice(0, 2)] : pair));
  }.toString()})(${[selector, text, backwards].map(JSON.stringify).join(',')})`;

export async function hover(page, selector, word, ordinal = 0, char, scroll = true) {
  if (scroll) {
    await page.evaluate('document.querySelector(' + JSON.stringify(selector) + ').scrollIntoView({behavior:"instant",block:"center",inline:"nearest"});'+
      'new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  }
  const point = await page.evaluate(locate(selector, word, ordinal, char, false));
  await page.mouse(point.x, point.y, 1);
  return point;
}

export async function lookupReady(page, word, before = -1) {
  return until(async () => {
    const diag = await page.diagnostics();
    return diag.paints > before && diag.latest?.query === word && diag.latest;
  });
}
