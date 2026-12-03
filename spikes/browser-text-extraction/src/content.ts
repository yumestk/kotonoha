(() => {
  const api = (globalThis as unknown as { chrome: {
    runtime: { sendMessage(message: unknown): Promise<Reply>; id?: string; };
    storage: { local: { get(key: string): Promise<{ hoverDelay?: number }> } };
  } }).chrome;
  type Candidate = { lemma: string; pos: string; glosses: string[]; source: string; sourceUrl: string; license: string };
  type Reply = { status: 'found' | 'not-found' | 'not-ready' | 'error'; candidates?: Candidate[]; lookupMs?: number;
    workerEpoch?: string; workerMs?: number; initializationMs?: number; };
  type Capture = TextSpike.Capture;
  let hoverDelay = 110;
  void api.storage.local.get('hoverDelay').then(({ hoverDelay: value }) => {
    if (Number.isInteger(value) && value! >= 0 && value! <= 700) hoverDelay = value!;
  }).catch(() => {});
  let generation = 0;
  const listeners = new AbortController();
  let timer: number | undefined;
  let lastPointer: { x: number; y: number } | undefined;
  let active: Capture | undefined;
  let trigger: 'hover' | 'selection' | undefined;
  let host: HTMLElement | undefined;
  let panel: HTMLElement;
  let title: HTMLElement;
  let status: HTMLElement;
  let context: HTMLElement;
  let definitions: HTMLElement;
  let source: HTMLElement;
  let observer: MutationObserver | undefined;
  let activeLocation = '';
  const diag: { queries: number; staleDrops: number; paints: number; latest: unknown } =
    { queries: 0, staleDrops: 0, paints: 0, latest: null };
  // An isolated-world, in-memory probe. No page-global copy or persistent log.
  Object.defineProperty(globalThis, '__textSpikeDiagnostics', { value: {
    state: diag,
    popup: () => {
      if (!panel || panel.hidden || !panel.matches(':popover-open')) return null;
      const rect = panel.getBoundingClientRect();
      const button = panel.querySelector('li button');
      return { title: title.textContent, status: status.textContent, context: context.textContent,
        marker: context.querySelector('mark')?.textContent, defs: definitions.children.length,
        source: source.textContent, x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom,
        scrollHeight: panel.scrollHeight, height: panel.clientHeight, scrollTop: panel.scrollTop,
        buttonRect: button?.getBoundingClientRect().toJSON() };
    },
  } });

  function el(tag: string, plain?: string) {
    const element = document.createElement(tag);
    if (plain) element.textContent = plain;
    return element;
  }

  function initPopup() {
    if (host) return;
    host = el('div');
    host.setAttribute('data-text-spike-popup', '');
    host.style.setProperty('display', 'contents', 'important');
    const shadow = host.attachShadow({ mode: 'closed' });
    const css = new CSSStyleSheet();
    css.replaceSync(
      ':host{all:initial} #card{all:initial;box-sizing:border-box;position:fixed;inset:auto;margin:0;' +
      'width:min(390px,calc(100vw - 16px));padding:12px;border:1px solid #a5adb5;border-radius:8px;' +
      'background:#fff;color:#17212b;font:14px/1.4 system-ui,sans-serif;overflow:auto;overscroll-behavior:contain;' +
      'box-shadow:0 5px 22px #0003;overflow-wrap:anywhere} #card[hidden]{display:none!important}' +
      'header{display:flex;gap:8px;justify-content:space-between;align-items:center}h2{margin:0;font-size:17px}' +
      'p{margin:5px 0}blockquote{margin:7px 0;padding-left:8px;border-left:2px solid #7891a6;white-space:pre-wrap}' +
      'ol{margin:6px 0;padding-left:22px}li{margin-bottom:7px}button{font:inherit;cursor:pointer}' +
      'small{color:#3c5262}mark{background:#ffe08a;color:#17212b}');
    shadow.adoptedStyleSheets = [css];
    panel = el('section');
    panel.id = 'card';
    panel.setAttribute('popover', 'manual');
    panel.hidden = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-labelledby', 'headword');
    const header = el('header');
    title = el('h2');
    title.id = 'headword';
    const close = el('button', 'Close');
    close.addEventListener('click', dismiss);
    header.append(title, close);
    status = el('p');
    status.setAttribute('role', 'status');
    context = el('blockquote');
    definitions = el('ol');
    source = el('small', 'Source: English Wiktionary · CC BY-SA 4.0');
    panel.append(header, status, context, definitions, source);
    shadow.append(panel);
    document.documentElement.append(host);
  }

  function place(capture: Capture) {
    const rects = [...capture.range.getClientRects()].filter(r => r.width > 1);
    const anchor = trigger === 'hover' && lastPointer
      ? rects.find(r => TextSpike.contains(r, lastPointer!.x, lastPointer!.y)) ?? rects[0] : rects.at(-1);
    if (!anchor) return;
    const viewport = window.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? innerWidth;
    const height = viewport?.height ?? innerHeight;
    const gap = 8;
    const below = top + height - anchor.bottom - gap * 2;
    const above = anchor.top - top - gap * 2;
    const down = below >= Math.min(panel.scrollHeight, 230) || below >= above;
    panel.style.maxHeight = Math.max(45, Math.min(height * .75, down ? below : above)) + 'px';
    const size = panel.getBoundingClientRect();
    panel.style.left = Math.max(left + gap, Math.min(anchor.left, left + width - size.width - gap)) + 'px';
    panel.style.top = Math.max(top + gap, down ? anchor.bottom + gap : anchor.top - size.height - gap) + 'px';
  }

  function cancelTimer() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function dismiss() {
    generation++;
    cancelTimer();
    observer?.disconnect();
    observer = undefined;
    active = undefined;
    trigger = undefined;
    diag.latest = null;
    if (panel && !panel.hidden) {
      if (panel.matches(':popover-open')) panel.hidePopover();
      panel.hidden = true;
      status.textContent = '';
      title.textContent = '';
      context.replaceChildren();
      definitions.replaceChildren();
    }
  }

  function live(id: number, capture: Capture) {
    return id === generation && capture.root.isConnected && location.href === activeLocation;
  }

  function renderReply(reply: Reply) {
    const items = document.createDocumentFragment();
    if (reply.status === 'found') {
      for (const sense of reply.candidates ?? []) {
        const row = el('li');
        row.append(el('strong', sense.lemma), el('small', ' · ' + sense.pos),
          el('p', sense.glosses.join(' ')));
        const select = el('button', 'Select meaning');
        select.addEventListener('click', () => {
          for (const button of definitions.querySelectorAll('button')) button.textContent = 'Select meaning';
          select.textContent = 'Selected';
          status.textContent = 'Meaning selected for this lookup.';
        });
        row.append(select);
        items.append(row);
      }
      status.textContent = (reply.candidates?.length ?? 0) + ' candidate meanings';
    } else {
      status.textContent = {
        'not-found': 'No entry found.',
        'not-ready': 'Import the offline dictionary from extension options.',
        'error': 'Dictionary lookup failed.',
      }[reply.status];
    }
    definitions.replaceChildren(items);
    source.textContent = 'Source: English Wiktionary · CC BY-SA 4.0';
    // Attribution remains inert in the popup, including under an offline network.
    source.title = reply.candidates?.[0]?.sourceUrl ?? '';
  }

  async function lookup(capture: Capture, how: 'hover' | 'selection', triggeredAt: number, scheduledAt: number) {
    dismiss();
    initPopup();
    const id = generation;
    activeLocation = location.href;
    active = capture;
    trigger = how;
    observer = new MutationObserver(changes => {
      if (!capture.root.isConnected || changes.some(change => capture.root.contains(change.target))) dismiss();
    });
    observer.observe(capture.root, { subtree: true, characterData: true, childList: true });
    if (capture.root.parentElement) observer.observe(capture.root.parentElement, { childList: true });
    title.textContent = capture.context.surfaceForm;
    status.textContent = 'Looking up…';
    const c = capture.context;
    context.replaceChildren(c.sentence.slice(0, c.targetStart),
      el('mark', c.surfaceForm), c.sentence.slice(c.targetEnd));
    panel.hidden = false;
    panel.showPopover();
    place(capture);
    const sent = performance.now();
    diag.queries++;
    let reply: Reply;
    try { reply = await api.runtime.sendMessage({ type: 'text-spike-lookup', query: capture.query }); }
    catch { reply = { status: 'error' }; }
    const received = performance.now();
    if (!live(id, capture)) { diag.staleDrops++; if (id === generation) dismiss(); return; }
    renderReply(reply);
    place(capture);
    const rendered = performance.now();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (!live(id, capture)) return;
      diag.paints++;
      diag.latest = { context: c, rawHit: capture.rawHit, query: capture.query, status: reply.status,
        lemmas: [...new Set((reply.candidates ?? []).map(s => s.lemma))],
        candidates: reply.candidates?.length ?? 0, trigger: how, caretApi: capture.caretApi,
        workerEpoch: reply.workerEpoch, hitMs: capture.hitMs, boundaryMs: capture.boundaryMs,
        contextMs: capture.contextMs, hoverWaitMs: triggeredAt - scheduledAt,
        lookupRoundTripMs: received - sent, dictionaryMs: reply.lookupMs ?? null,
        initializationMs: reply.initializationMs ?? null,
        messageOverheadMs: reply.workerMs === undefined ? null : Math.max(0, received - sent - reply.workerMs),
        popupRenderMs: rendered - received, triggerToVisibleMs: performance.now() - triggeredAt };
    }));
  }

  function onHover(x: number, y: number) {
    if (active && active.root.isConnected && location.href === activeLocation &&
        trigger === 'hover' && [...active.range.getClientRects()].some(r => TextSpike.contains(r, x, y))) return;
    cancelTimer();
    const scheduled = performance.now();
    timer = window.setTimeout(() => {
      timer = undefined;
      const started = performance.now();
      const capture = TextSpike.fromPoint(x, y);
      if (capture) void lookup(capture, 'hover', started, scheduled);
      else if (trigger === 'hover') dismiss();
    }, hoverDelay);
  }

  function available() {
    if (api.runtime?.id) return true;
    dismiss();
    host?.remove();
    listeners.abort();
    return false;
  }

  document.addEventListener('pointermove', event => {
    if (!event.isTrusted || !available()) return;
    if (event.pointerType !== 'mouse' || (host && event.composedPath().includes(host))) { cancelTimer(); return; }
    lastPointer = { x: event.clientX, y: event.clientY };
    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.buttons) {
      onHover(event.clientX, event.clientY);
    } else cancelTimer();
  }, { passive: true, capture: true, signal: listeners.signal });

  document.addEventListener('keydown', event => {
    if (!event.isTrusted || !available()) return;
    if (event.key === 'Escape') dismiss();
    if (event.repeat || event.isComposing || event.target instanceof Element
        && event.target.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) return;
    if (event.key === 'Alt' && !event.ctrlKey && !event.metaKey && !event.shiftKey && lastPointer) {
      onHover(lastPointer.x, lastPointer.y);
    }
    if (event.key === 'Enter' && event.altKey && event.shiftKey && !event.ctrlKey && !event.metaKey) {
      const started = performance.now();
      const capture = TextSpike.fromSelection(document.getSelection());
      if (!capture) return;
      event.preventDefault();
      void lookup(capture, 'selection', started, started);
    }
  }, { capture: true, signal: listeners.signal });

  const signal = listeners.signal;
  document.addEventListener('keyup', event => { if (event.isTrusted && event.key === 'Alt') cancelTimer(); }, { signal });
  document.addEventListener('selectionchange', () => {
    if (trigger === 'selection' && document.getSelection()?.isCollapsed) dismiss();
  }, { signal });
  document.addEventListener('pointerdown', event => { if (!host || !event.composedPath().includes(host)) dismiss(); }, { capture: true, signal });
  document.addEventListener('scroll', event => { if (!host || !event.composedPath().includes(host)) dismiss(); }, { capture: true, passive: true, signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) dismiss(); }, { signal });
  for (const event of ['popstate', 'hashchange', 'resize', 'pagehide']) window.addEventListener(event, dismiss, { signal });
  window.addEventListener('blur', event => { if (event.target === window) dismiss(); }, { signal });
  (window as unknown as { navigation?: EventTarget }).navigation?.addEventListener('currententrychange', dismiss, { signal });
  window.visualViewport?.addEventListener('resize', dismiss, { signal });
})();
