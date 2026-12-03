namespace TextSpike {
  const blocked = 'pre,textarea,input,select,button,svg,canvas,iframe,script,style,noscript,nav,aside,footer,[aria-hidden="true"],[contenteditable]:not([contenteditable="false"]),[role="textbox"],[role="button"],[role="toolbar"],[role="navigation"],[data-text-spike-popup]';
  const explicitBlock = 'p,li,blockquote,td,th,dd,dt,h1,h2,h3,h4,h5,h6,figcaption,summary';
  const token = /[\p{L}\p{N}\p{M}]+(?:['’\-‐‑./][\p{L}\p{N}\p{M}]+)*/gu;
  const letter = /\p{L}/u;
  const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });
  const tweetSelector = '[data-testid="tweetText"]';
  type Point = { node: Text; offset: number };
  export type Capture = {
    context: { surfaceForm: string; sentence: string; targetStart: number; targetEnd: number;
      sourceUrl: string; pageTitle: string; capturedAt: number; type: 'sentence' | 'block' | 'line' | 'fragment';
      sourceKind: 'page' | 'post'; };
    rawHit: string;
    query: string;
    root: Element;
    range: Range;
    hitMs: number;
    boundaryMs: number;
    contextMs: number;
    caretApi: string;
  };

  export function contains(rect: DOMRect, x: number, y: number) {
    return rect.width > 0 && rect.height > 0 && x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
  }

  function blockDisplay(display: string) {
    return /^(block|flow-root|list-item|table|flex|grid)/.test(display);
  }

  function rootFor(node: Node): Element | null {
    let parent = node instanceof Element ? node : node.parentElement;
    if (!parent || node.getRootNode() !== document || parent.closest(blocked)) return null;
    const post = parent.closest(tweetSelector);
    if (post) return post;
    if (/^(?:www\.)?x\.com$/.test(location.hostname)) return null;
    let candidate: Element | null = null;
    while (parent && parent !== document.body && parent !== document.documentElement) {
      if (parent.matches(explicitBlock)) return parent;
      if (blockDisplay(getComputedStyle(parent).display) && !candidate) candidate = parent;
      if (candidate && parent !== candidate && blockDisplay(getComputedStyle(parent).display)) break;
      parent = parent.parentElement;
    }
    return candidate;
  }

  function collect(root: Element) {
    let text = '';
    const refs: (Point | null)[] = [];
    let visited = 0;
    let cut = false;
    function line() {
      if (text.endsWith(' ')) { text = text.slice(0, -1); refs.pop(); }
      if (text && !text.endsWith('\n')) { text += '\n'; refs.push(null); }
    }
    function walk(node: Node, preserve = false) {
      if (cut) return;
      if (++visited > 500 || text.length >= 12000) { cut = true; return; }
      if (node instanceof Text) {
        for (let i = 0; i < node.length; i++) {
          if (text.length >= 12000) { cut = true; break; }
          const char = node.data[i];
          if (/[\t\n\r\f ]/.test(char)) {
            if (preserve && char === '\n') { line(); continue; }
            if (!preserve) {
              if (!text || /[ \n]$/.test(text)) continue;
              text += ' ';
              refs.push({ node, offset: i });
              continue;
            }
          }
          text += char;
          refs.push({ node, offset: i });
        }
        return;
      }
      if (!(node instanceof Element) || node.matches(blocked + ',[hidden]')) return;
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0'
          || /^rect\(0px,\s*0px,\s*0px,\s*0px\)$/.test(style.clip)
          || /^inset\(50%/.test(style.clipPath)) return;
      if (node.tagName === 'BR') { line(); return; }
      if (node !== root && (node.matches(explicitBlock) || blockDisplay(style.display))) { line(); return; }
      const keepsLines = /pre|break-spaces/.test(style.whiteSpace);
      for (const child of node.childNodes) {
        if (node instanceof HTMLDetailsElement && !node.open && !(child instanceof HTMLElement && child.tagName === 'SUMMARY')) continue;
        walk(child, keepsLines);
        if (cut) break;
      }
    }
    walk(root);
    return { text, refs, cut };
  }

  function hit(x: number, y: number) {
    const top = document.elementFromPoint(x, y);
    if (!top || top.closest(blocked)) return null;
    const doc = document as Document & {
      caretPositionFromPoint?(x: number, y: number): { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?(x: number, y: number): Range | null;
    };
    const caret = doc.caretPositionFromPoint?.(x, y);
    const fallback = caret ? null : doc.caretRangeFromPoint?.(x, y);
    const node = caret?.offsetNode ?? fallback?.startContainer;
    const offset = caret?.offset ?? fallback?.startOffset ?? 0;
    if (!(node instanceof Text) || !node.parentElement || !top.contains(node.parentElement)) return null;
    const r = document.createRange();
    for (const i of [offset, offset - 1]) {
      if (i < 0 || i >= node.length || !/[\p{L}\p{N}\p{M}'’\-‐‑./]/u.test(node.data[i])) continue;
      r.setStart(node, i);
      r.setEnd(node, i + 1);
      if (Array.from(r.getClientRects()).some(rect => contains(rect, x, y))) {
        return { node, offset: i, api: caret ? 'caretPositionFromPoint' : 'caretRangeFromPoint' };
      }
    }
    return null;
  }

  function sentenceBounds(text: string, start: number, end: number, cut: boolean) {
    const firstLine = text.lastIndexOf('\n', start - 1) + 1;
    const newline = text.indexOf('\n', start);
    const lastLine = newline === -1 ? text.length : newline;
    let left = firstLine;
    let right = lastLine;
    let type: Capture['context']['type'] = firstLine || newline !== -1 ? 'line' : 'block';
    if (end > lastLine) { left = 0; right = text.length; type = 'block'; }
    else {
      // Protect punctuation with equal-length substitutions so Segmenter offsets
      // address the original string, including URL/file dots and decimal points.
      const line = text.slice(firstLine, lastLine);
      const masked = line
        .replace(/\b(?:e\.g\.|i\.e\.|Mr\.|Mrs\.|Dr\.|Fig\.|vs\.)/gi, s => s.replaceAll('.', '·'))
        .replace(/(?<=[\p{L}\p{N}])\.(?=[\p{L}\p{N}])/gu, '·')
        .replace(/https?:\/\/[^\s<>"'()]+/gu, url => url.replace(/[?!](?=.)/g, '·'));
      for (const segment of sentenceSegmenter.segment(masked)) {
        const from = firstLine + segment.index;
        const to = from + segment.segment.length;
        if (from <= start && end <= to) {
          left = from;
          right = to;
          if (/[.!?][\s"'”’)\]]*$/.test(segment.segment)) type = 'sentence';
          break;
        }
      }
    }
    if (cut && right === text.length) type = 'fragment';
    if (right - left > 650) {
      left = Math.max(left, start - 230);
      right = Math.min(right, end + 230);
      type = 'fragment';
    }
    while (left < start && /\s/u.test(text[left])) left++;
    while (right > end && /\s/u.test(text[right - 1])) right--;
    return { left, right, type };
  }

  function sourceFor(root: Element) {
    const page = location.href;
    if (root.matches(tweetSelector) && /^(?:www\.)?x\.com$/.test(location.hostname)) {
      const article = root.closest('article[data-testid="tweet"]');
      // Quoted posts may include several status links. Only adopt a unique URL
      // next to a timestamp on the same post, and require a first-party URL.
      const scope = root.closest('[role="link"]') ?? article;
      const times = scope && [...scope.querySelectorAll('time')].filter(t =>
        t.closest('[role="link"]') === root.closest('[role="link"]') && t.closest('article[data-testid="tweet"]') === article);
      const links = new Set((times || []).flatMap(time => {
        const link = time.closest('a[href]');
        if (!(link instanceof HTMLAnchorElement)) return [];
        const url = new URL(link.href);
        return url.origin === location.origin && /^\/[^/]+\/status\/\d+\/?$/.test(url.pathname)
          ? [url.origin + url.pathname] : [];
      }));
      if (links.size === 1) return { url: [...links][0], kind: 'post' as const };
    }
    return { url: page, kind: 'page' as const };
  }

  function make(root: Element, block: ReturnType<typeof collect>, start: number, end: number,
                rawHit: string, hitMs: number, boundaryMs: number, collectedMs: number, caretApi: string): Capture | null {
    const now = performance.now();
    const from = block.refs[start];
    const to = block.refs[end - 1];
    if (!from || !to) return null;
    const range = document.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset + 1);
    const { text, cut } = block;
    const span = sentenceBounds(text, start, end, cut);
    const surfaceForm = text.slice(start, end);
    const source = sourceFor(root);
    return {
      context: { surfaceForm, sentence: text.slice(span.left, span.right), targetStart: start - span.left,
        targetEnd: end - span.left, sourceUrl: source.url, pageTitle: document.title, capturedAt: Date.now(),
        type: span.type, sourceKind: source.kind },
      query: surfaceForm.replace(/\s+/gu, ' '), rawHit, range, root, hitMs, boundaryMs,
      contextMs: collectedMs + performance.now() - now, caretApi,
    };
  }

  export function fromPoint(x: number, y: number): Capture | null {
    const started = performance.now();
    const point = hit(x, y);
    if (!point) return null;
    const root = rootFor(point.node);
    if (!root) return null;
    const hitEnd = performance.now();
    const block = collect(root);
    const boundaryStart = performance.now();
    const index = block.refs.findIndex(ref => ref?.node === point.node && ref.offset === point.offset);
    if (index < 0) return null;
    for (const match of block.text.matchAll(token)) {
      const start = match.index;
      const end = start + match[0].length;
      if (start > index) break;
      if (index < end && match[0].length <= 180 && letter.test(match[0])) {
        return make(root, block, start, end, point.node.data[point.offset],
          hitEnd - started, performance.now() - boundaryStart, boundaryStart - hitEnd, point.api);
      }
    }
    return null;
  }

  export function fromSelection(selection: Selection | null): Capture | null {
    const started = performance.now();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
    const range = selection.getRangeAt(0);
    const root = rootFor(range.startContainer);
    if (!root || root !== rootFor(range.endContainer) || !range.getBoundingClientRect().height) return null;
    const hitEnd = performance.now();
    const block = collect(root);
    if (block.cut) return null;
    const boundaryStart = performance.now();
    let start = -1;
    let end = -1;
    for (let i = 0; i < block.refs.length; i++) {
      const point = block.refs[i];
      if (!point || range.comparePoint(point.node, point.offset) !== 0
          || range.comparePoint(point.node, point.offset + 1) !== 0) continue;
      if (start < 0) start = i;
      end = i + 1;
    }
    if (start < 0 || end - start > 192) return null;
    const raw = block.text.slice(start, end);
    const left = raw.search(/[\p{L}\p{N}]/u);
    if (left < 0 || !letter.test(raw)) return null;
    start += left;
    end -= raw.match(/[^\p{L}\p{N}\p{M}]+$/u)?.[0].length ?? 0;
    if (end - start > 180) return null;
    return make(root, block, start, end, raw, hitEnd - started, performance.now() - boundaryStart,
      boundaryStart - hitEnd, 'Selection/Range');
  }
}
