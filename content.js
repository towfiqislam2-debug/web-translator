// Web Translator: in-page translator.
//
// Two ways to show a translation:
//  * replace: swaps the words inside the page's own text nodes. Nothing else
//    in the page structure changes, so React/Vue apps keep working, and the
//    original comes back exactly as it was.
//  * overlay: leaves the page alone and draws the translation on cards laid
//    exactly over the original text. Used on editors like Canva, so a
//    translation can never be typed into or saved with a design.
(() => {
  if (window.__wtLoaded) return;
  window.__wtLoaded = true;

  const L = self.WT_LANG;
  if (!L) return;

  const IS_TOP = window === window.top;
  const HOST = topHostname();
  const EDITOR = L.isEditorHost(HOST);
  const HAS_LETTER = /\p{L}/u;

  // Inline elements stay part of the surrounding paragraph.
  const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'BIG', 'CITE', 'DATA', 'DEL', 'DFN', 'EM', 'FONT', 'I',
    'IMG', 'INS', 'LABEL', 'MARK', 'NOBR', 'Q', 'S', 'SMALL', 'SPAN', 'STRIKE', 'STRONG', 'SUB', 'SUP', 'TIME',
    'TT', 'U', 'WBR', 'BR', 'TSPAN', 'TEXTPATH']);
  const SKIP_BASE = 'script,style,noscript,textarea,input,select,code,pre,kbd,samp,var,title,math,template,' +
    'iframe,canvas,object,embed,wt-root';
  // "Don't translate" flags. Canva puts translate="no" on every design text box
  // so page translators can't rewrite a design. Replace mode obeys them;
  // Overlay never changes the page, so it reads that text anyway.
  const NO_TRANSLATE = '[translate="no"],.notranslate';
  let SKIP_SEL = SKIP_BASE + ',' + NO_TRANSLATE;
  // Inside editors, only the document gets translated, not the app's own buttons and menus.
  const EDITOR_UI_SEL = 'button,[role="button"],[role="menuitem"],[role="menu"],[role="menubar"],[role="tab"],' +
    '[role="tablist"],[role="toolbar"],[role="navigation"],nav,header,[role="listbox"],[role="option"],' +
    '[role="tooltip"],[role="dialog"],[role="alertdialog"],[role="search"],[role="status"]';
  const POPUP_SEL = '[role="menu"],[role="listbox"],[role="dialog"],[role="alertdialog"],[role="tooltip"],' +
    '[aria-modal="true"],[popover]';

  let settings = { ...L.DEFAULTS };
  let active = false; // translation switched on for this tab
  let showingOriginal = false; // switched on, but the user is peeking at the original
  let running = false;
  let mode = 'replace';
  let generation = 0;
  let lastError = '';
  let needsDownload = null;

  const nodeInfo = new WeakMap(); // Text -> { orig, trans, gen }
  const tracked = new Set(); // Text nodes we changed
  const bidiMarked = new Set();
  const observed = new Set();
  const visible = new Set();
  const queue = new Set();
  const overlays = new Map(); // unit -> card
  const memCache = new Map();
  const stats = { pending: 0, detected: {} };
  let io = null;
  let mo = null;
  let flushTimer = null;
  let inflight = 0;
  let pruneTimer = null;

  // Apps like Canva re-render constantly; forget elements that left the page.
  function prune() {
    for (const b of observed) {
      if (!b.isConnected) { observed.delete(b); visible.delete(b); if (io) io.unobserve(b); }
    }
    for (const n of tracked) if (!n.isConnected) tracked.delete(n);
    for (const b of bidiMarked) if (!b.isConnected) bidiMarked.delete(b);
  }

  function topHostname() {
    try { if (window === window.top) return location.hostname; } catch {}
    try {
      const ao = location.ancestorOrigins;
      if (ao && ao.length) return new URL(ao[ao.length - 1]).hostname;
    } catch {}
    return location.hostname;
  }

  const tagOf = (el) => (el.localName || '').toUpperCase();

  // ---------------------------------------------------------------- scanning

  function isSkippedEl(el) {
    if (el.matches(SKIP_SEL)) return true;
    if (mode === 'replace' && el.isContentEditable) return true;
    if (EDITOR && el.matches(EDITOR_UI_SEL)) return true;
    return false;
  }

  function isSkippedBlock(el) {
    if (el.closest(SKIP_SEL)) return true;
    if (mode === 'replace' && el.isContentEditable) return true;
    if (EDITOR && el.closest(EDITOR_UI_SEL)) return true;
    return false;
  }

  function blockOfElement(el) {
    while (el && INLINE.has(tagOf(el)) && el.parentElement && el.parentElement !== document.documentElement) {
      el = el.parentElement;
    }
    return el;
  }

  function blockOf(textNode) {
    return blockOfElement(textNode.parentElement);
  }

  // A block's own text nodes, split into runs wherever a nested block
  // (another paragraph, a list item, a line break) interrupts them.
  function blockRuns(block) {
    const runs = [[]];
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) return NodeFilter.FILTER_ACCEPT;
        if (isSkippedEl(n)) return NodeFilter.FILTER_REJECT;
        if (!INLINE.has(tagOf(n))) {
          if (runs[runs.length - 1].length) runs.push([]);
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_SKIP;
      },
    });
    let n;
    while ((n = walker.nextNode())) runs[runs.length - 1].push(n);
    return runs.filter((r) => r.length);
  }

  function scanSubtree(root) {
    if (root.nodeType !== 1 || root === ui.host || isSkippedBlock(root)) return;
    const blocks = new Set();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) return HAS_LETTER.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        return isSkippedEl(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      },
    });
    let n;
    while ((n = walker.nextNode())) {
      const b = blockOf(n);
      if (b) blocks.add(b);
    }
    for (const b of blocks) watchBlock(b);
  }

  // On editors a unit is a whole text box (Canva marks each one with
  // translate="no"), so all its lines become one card. Elsewhere a unit is
  // one block of text.
  const groupUnits = new WeakSet();
  function unitOf(block) {
    if (!block || mode !== 'overlay' || !EDITOR) return block;
    const g = block.closest('[translate="no"]');
    if (!g || g === document.body || g === document.documentElement) return block;
    groupUnits.add(g);
    return g;
  }

  function watchBlock(block) {
    const b = unitOf(block);
    if (!b || !io) return;
    if (!observed.has(b)) {
      observed.add(b);
      io.observe(b); // its first callback says whether it is on screen
    } else if (visible.has(b)) {
      enqueue(b);
    }
  }

  function onIntersect(entries) {
    for (const e of entries) {
      if (e.isIntersecting) {
        visible.add(e.target);
        enqueue(e.target);
      } else {
        visible.delete(e.target);
      }
    }
  }

  function onMutations(records) {
    if (!running) return;
    let layoutNeeded = false;
    for (const r of records) {
      if (r.type === 'characterData') {
        const n = r.target;
        const inf = nodeInfo.get(n);
        if (inf && n.nodeValue === inf.trans) continue; // our own write
        if (inf) { nodeInfo.delete(n); tracked.delete(n); }
        const p = n.parentElement;
        if (p && p !== ui.host) watchBlock(blockOf(n));
        layoutNeeded = true;
      } else if (r.type === 'childList') {
        if (r.target === ui.host) continue;
        for (const n of r.addedNodes) {
          if (n.nodeType === 3) { if (n.parentElement) watchBlock(blockOf(n)); }
          else if (n.nodeType === 1 && n !== ui.host) scanSubtree(n);
        }
        if (r.removedNodes.length && r.target.nodeType === 1) watchBlock(blockOfElement(r.target));
        layoutNeeded = true;
      } else {
        layoutNeeded = true;
      }
    }
    if (layoutNeeded) requestLayout();
  }

  // ----------------------------------------------------------- translating

  function sourceOf(n) {
    const inf = nodeInfo.get(n);
    if (inf) {
      if (n.nodeValue === inf.trans) return inf.orig;
      nodeInfo.delete(n);
      tracked.delete(n);
    }
    return n.nodeValue;
  }

  // The paragraphs (runs) of a unit, in reading order.
  function unitRuns(unit) {
    if (!groupUnits.has(unit)) return blockRuns(unit).map((nodes) => ({ nodes, block: unit, ownBlock: false }));
    const blocks = [];
    const seen = new Set();
    const walker = document.createTreeWalker(unit, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (n.nodeType === 3) return n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
        return isSkippedEl(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      },
    });
    let n;
    while ((n = walker.nextNode())) {
      let b = blockOf(n);
      if (!b || !unit.contains(b)) b = unit;
      if (!seen.has(b)) { seen.add(b); blocks.push(b); }
    }
    const runs = [];
    for (const b of blocks) {
      const own = blockRuns(b);
      for (const nodes of own) runs.push({ nodes, block: b, ownBlock: own.length === 1 });
    }
    runs.sort((a, b) => (a.nodes[0].compareDocumentPosition(b.nodes[0]) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    return runs;
  }

  // Text that is laid out but can't be seen: screen-reader copies (Canva keeps
  // one of the whole page, clipped to a 0x0 box) and anything clipped away.
  function isVisuallyHidden(el) {
    for (let cur = el, i = 0; cur && cur !== document.body && i < 40; cur = cur.parentElement, i++) {
      const cs = getComputedStyle(cur);
      if (cs.clip && cs.clip !== 'auto' && (cs.position === 'absolute' || cs.position === 'fixed')) return true;
      if (/inset\(\s*(4[5-9]|50|100)%/.test(cs.clipPath)) return true;
      if (/hidden|clip|scroll|auto/.test(cs.overflowX + cs.overflowY)) {
        const r = cur.getBoundingClientRect();
        if (r.width <= 2 || r.height <= 2) return true;
      }
    }
    return false;
  }

  function buildJob(unit) {
    if (!unit || !unit.isConnected || isSkippedBlock(unit)) return null;
    if (mode === 'overlay' && isVisuallyHidden(unit)) {
      if (overlays.has(unit)) removeOverlay(unit);
      return null;
    }
    const isGroup = groupUnits.has(unit);
    const runs = [];
    const chunks = [];
    const all = [];
    let any = false;
    for (const run of unitRuns(unit)) {
      const items = [];
      let need = false;
      for (const n of run.nodes) {
        const raw = sourceOf(n);
        if (!raw.trim()) continue;
        items.push({ node: n, raw, q: raw.replace(/\s+/g, ' ') });
        if (!need && L.needsTranslation(raw, settings.source, settings.target)) need = true;
      }
      // A text box's card shows every line, translated or not; elsewhere
      // only the text that needs translating is touched.
      if (!items.length || (!need && !isGroup)) continue;
      const runId = runs.length;
      runs.push({ runId, block: run.block, ownBlock: run.ownBlock, items, translate: need });
      all.push(...items);
      if (!need) continue;
      any = true;
      let cur = [];
      let len = 0;
      for (const it of items) {
        if (cur.length && (cur.length >= 30 || len + it.q.length > 1800)) {
          chunks.push({ runId, items: cur });
          cur = [];
          len = 0;
        }
        cur.push(it);
        len += it.q.length;
      }
      if (cur.length) chunks.push({ runId, items: cur });
    }

    if (!any) {
      if (overlays.has(unit)) removeOverlay(unit);
      return null;
    }
    const key = all.map((i) => i.raw).join('\u241E');
    if (mode === 'overlay') {
      const card = overlays.get(unit);
      if (card && card.key === key && card.gen === generation) return null;
    } else if (chunks.every((c) => c.items.every((i) => {
      const inf = nodeInfo.get(i.node);
      return inf && inf.gen === generation && i.node.nodeValue === inf.trans;
    }))) {
      return null;
    }
    return { block: unit, unit, runs, chunks, all, key };
  }

  function enqueue(block) {
    if (!running) return;
    queue.add(block);
    scheduleFlush(40);
  }

  function scheduleFlush(delay) {
    if (flushTimer) return;
    flushTimer = setTimeout(flush, delay);
  }

  async function flush() {
    flushTimer = null;
    if (!running) return;
    if (inflight >= 3) { scheduleFlush(150); return; }
    const blocks = [];
    for (const b of queue) {
      queue.delete(b);
      blocks.push(b);
      if (blocks.length >= 40) break;
    }
    if (queue.size) scheduleFlush(30);
    const jobs = blocks.map(buildJob).filter(Boolean);
    if (!jobs.length) return;

    const gen = generation;
    inflight++;
    stats.pending += jobs.length;
    updatePill();
    try {
      const groups = [];
      for (const j of jobs) for (const c of j.chunks) groups.push(c.items.map((i) => i.q));
      const results = await translateGroups(groups);
      if (gen !== generation || !running) return;
      let gi = 0;
      for (const j of jobs) {
        const res = j.chunks.map(() => results[gi++]);
        if (mode === 'overlay') applyOverlay(j, res);
        else applyReplace(j, res);
      }
      lastError = '';
      needsDownload = null;
    } catch (e) {
      if (gen !== generation) return;
      const msg = (e && e.message) || String(e);
      if (msg.startsWith('NEEDS_DOWNLOAD:')) {
        const [, sl, tl] = msg.split(':');
        needsDownload = { sl, tl };
        lastError = `The on-device ${L.langName(sl)} to ${L.langName(tl)} model isn't downloaded yet. Open the extension to download it.`;
      } else if (/context invalidated|Receiving end does not exist/i.test(msg)) {
        lastError = 'Web Translator was updated. Reload this page to keep translating.';
      } else {
        lastError = msg;
      }
    } finally {
      inflight--;
      if (gen === generation) stats.pending = Math.max(0, stats.pending - jobs.length);
      updatePill();
    }
  }

  function cacheKeyFor(group) {
    return settings.engine + '|' + settings.source + '|' + settings.target + '|' + group.join('␞');
  }

  async function translateGroups(groups) {
    const results = new Array(groups.length);
    const missing = [];
    for (const g of groups) {
      const lang = L.SCRIPT_TO_LANG[L.detectScript(g.join(' '))];
      if (lang) stats.detected[lang] = (stats.detected[lang] || 0) + 1;
    }
    groups.forEach((g, i) => {
      const hit = memCache.get(cacheKeyFor(g));
      if (hit) results[i] = hit;
      else missing.push(i);
    });
    if (!missing.length) return results;

    const ask = missing.map((i) => groups[i]);
    let res;
    if (settings.engine === 'device') {
      res = await deviceTranslateGroups(ask, settings.source, settings.target);
    } else {
      res = await chrome.runtime.sendMessage({ type: 'translateGroups', groups: ask, sl: settings.source, tl: settings.target });
      if (!res || !res.ok) throw new Error((res && res.error) || 'Translation failed');
    }
    missing.forEach((gi, k) => {
      results[gi] = res.results[k] || [];
      memCache.set(cacheKeyFor(groups[gi]), results[gi]);
    });
    return results;
  }

  // ---- Chrome's built-in, on-device translator
  const deviceTranslators = new Map();
  const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
  const deviceCode = (c) => (c === 'zh-CN' ? 'zh' : c);

  function deviceTranslator(sl, tl) {
    const key = sl + '>' + tl;
    if (!deviceTranslators.has(key)) {
      const p = (async () => {
        if (!('Translator' in self)) throw new Error('This Chrome has no on-device translator. Switch the engine to Online in the extension.');
        const avail = await withTimeout(self.Translator.availability({ sourceLanguage: sl, targetLanguage: tl }), 8000,
          "Chrome's on-device translator didn't respond. Switch the engine to Online.");
        if (avail === 'unavailable') throw new Error(`On-device translation from ${L.langName(sl)} to ${L.langName(tl)} isn't supported. Switch the engine to Online.`);
        try {
          return await withTimeout(self.Translator.create({ sourceLanguage: sl, targetLanguage: tl }), 20000,
            avail === 'available' ? "Chrome's on-device translator didn't start. Switch the engine to Online." : `NEEDS_DOWNLOAD:${sl}:${tl}`);
        } catch (e) {
          if (avail !== 'available') throw new Error(`NEEDS_DOWNLOAD:${sl}:${tl}`);
          throw e;
        }
      })();
      p.catch(() => deviceTranslators.delete(key));
      deviceTranslators.set(key, p);
    }
    return deviceTranslators.get(key);
  }

  async function deviceTranslateGroups(groups, sl, tl) {
    const target = deviceCode(tl);
    const results = [];
    const detected = {};
    for (const g of groups) {
      const src = sl === 'auto' ? (L.SCRIPT_TO_LANG[L.detectScript(g.join(' '))] || 'en') : deviceCode(sl);
      detected[src] = (detected[src] || 0) + 1;
      if (src === target) { results.push(g.map((s) => s.trim())); continue; }
      const tr = await deviceTranslator(src, target);
      results.push(await Promise.all(g.map((s) => (HAS_LETTER.test(s) ? tr.translate(s.trim()) : s.trim()))));
    }
    return { results, detected };
  }

  // ------------------------------------------------------- replace mode

  function applyReplace(job, chunkResults) {
    job.chunks.forEach((chunk, ci) => {
      const res = chunkResults[ci] || [];
      chunk.items.forEach((it, k) => {
        const n = it.node;
        if (!n.isConnected) return;
        const inf = nodeInfo.get(n);
        if (n.nodeValue !== it.raw && !(inf && n.nodeValue === inf.trans)) return; // changed meanwhile
        const t = (res[k] || '').trim();
        const lead = /^\s*/.exec(it.raw)[0];
        const trail = /\s*$/.exec(it.raw)[0];
        let value;
        if (t) value = lead + t + trail;
        else if (!HAS_LETTER.test(it.raw)) value = it.raw; // numbers and symbols the translator folded away
        else value = lead || trail ? ' ' : '';
        nodeInfo.set(n, { orig: it.raw, trans: value, gen: generation });
        tracked.add(n);
        if (n.nodeValue !== value) n.nodeValue = value;
      });
    });
    const b = job.block;
    if (b.setAttribute && !bidiMarked.has(b)) {
      b.setAttribute('data-wt-bidi', '');
      bidiMarked.add(b);
    }
  }

  let pageStyle = null;
  function ensurePageStyle() {
    if (pageStyle && pageStyle.isConnected) return;
    pageStyle = document.createElement('style');
    pageStyle.id = 'wt-page-style';
    // Lets English read left to right inside an Arabic layout (and the reverse)
    // without touching the layout itself.
    pageStyle.textContent = '[data-wt-bidi]{unicode-bidi:plaintext!important}';
    (document.head || document.documentElement).appendChild(pageStyle);
  }

  function restoreText() {
    for (const n of tracked) {
      const inf = nodeInfo.get(n);
      if (inf && n.isConnected && n.nodeValue === inf.trans) n.nodeValue = inf.orig;
      nodeInfo.delete(n);
    }
    tracked.clear();
    for (const b of bidiMarked) b.removeAttribute('data-wt-bidi');
    bidiMarked.clear();
    if (pageStyle) { pageStyle.remove(); pageStyle = null; }
  }

  // ------------------------------------------------------- overlay mode
  //
  // One card per unit. On editors a unit is a whole text box, so every line
  // in it shares one font size, one alignment and the original spacing.

  function joinPieces(pieces) {
    let out = '';
    for (const p of pieces) {
      if (!p) continue;
      if (!out) { out = p; continue; }
      out += /^[.,;:!?%)\]}»،؛؟।]/.test(p) || /[(\[{«]$/.test(out) ? p : ' ' + p;
    }
    return out.replace(/\s+/g, ' ').trim();
  }

  function parseColor(c) {
    const m = /rgba?\(([^)]+)\)/.exec(c || '');
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }

  const luminance = (c) => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  const rgb = (c) => `rgb(${c.r},${c.g},${c.b})`;

  // Best guess from the page structure, used when the screen can't be sampled.
  function backgroundBehind(el) {
    let cur = el;
    for (let i = 0; cur && cur.nodeType === 1 && i < 30; i++, cur = cur.parentElement) {
      const cs = getComputedStyle(cur);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null; // a photo or gradient
      const c = parseColor(cs.backgroundColor);
      if (c && c.a >= 0.85) return c;
      if (c && c.a > 0.05) return null; // see-through: we can't know the colour
    }
    return null;
  }

  function fontStack(target) {
    if (target === 'bn') return "'Hind Siliguri','Noto Sans Bengali','Kohinoor Bangla','Bangla Sangam MN','Nirmala UI',sans-serif";
    if (L.scriptOf(target) === 'arabic') return "'Noto Naskh Arabic','Geeza Pro','Segoe UI','Tahoma',sans-serif";
    return "-apple-system,'SF Pro Text','Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif";
  }

  function readParaStyle(block, styleEl) {
    const cs = getComputedStyle(styleEl);
    const bcs = getComputedStyle(block);
    const size = parseFloat(cs.fontSize) || 16;
    const lh = cs.lineHeight === 'normal' ? 1.25 : (parseFloat(cs.lineHeight) || size * 1.25) / size;
    const textColor = parseColor(cs.color) || { r: 20, g: 20, b: 20, a: 1 };
    // Where the line sits on the page (left, right or centre), so the
    // translation keeps the original layout: right-aligned Arabic stays right.
    const ta = bcs.textAlign;
    const rtl = bcs.direction === 'rtl';
    let align;
    if (ta === 'center' || ta === '-webkit-center') align = 'center';
    else if (ta === 'right' || ta === '-webkit-right') align = 'right';
    else if (ta === 'left' || ta === '-webkit-left') align = 'left';
    else if (ta === 'end') align = rtl ? 'left' : 'right';
    else align = rtl ? 'right' : 'left';
    const ls = parseFloat(cs.letterSpacing);
    return {
      size,
      lineHeight: Math.min(1.8, Math.max(1.05, lh)),
      weight: cs.fontWeight,
      italic: cs.fontStyle === 'italic',
      family: cs.fontFamily.replace(/"/g, "'"),
      letterSpacing: Number.isFinite(ls) ? ls : 0,
      transform: cs.textTransform,
      align,
      textColor,
      hidden: cs.visibility !== 'visible' || textColor.a === 0,
    };
  }

  // The alignment the eye sees, read from where the words sit in their line.
  function geometryAlign(t, box) {
    if (!t || !box || t.width >= box.width - 6) return null;
    const leftGap = t.left - box.left;
    const rightGap = box.right - t.right;
    if (Math.abs(leftGap - rightGap) < 4) return 'center';
    return leftGap > rightGap ? 'right' : 'left';
  }

  function clippersOf(el) {
    const out = [];
    for (let cur = el; cur && cur !== document.documentElement; cur = cur.parentElement) {
      const cs = getComputedStyle(cur);
      if (/(hidden|auto|scroll|clip)/.test(cs.overflowX + cs.overflowY)) out.push(cur);
    }
    return out;
  }

  const toLatinDigits = (s) => s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x6F0));

  // List numbers and bullets are drawn by the browser, not written in the
  // text, so the translation adds them back itself. `side` is where the
  // browser draws the marker, so the card can cover it.
  function listPrefix(block, unit) {
    let li = null;
    for (let el = block; el; el = el.parentElement) {
      if (el.localName === 'li' || getComputedStyle(el).display === 'list-item') { li = el; break; }
      if (el === unit) break;
    }
    if (li) {
      const lcs = getComputedStyle(li);
      const type = lcs.listStyleType;
      if (!type || type === 'none') return { text: '', side: null };
      const side = lcs.direction === 'rtl' ? 'right' : 'left';
      const list = li.parentElement;
      const ordered = /decimal|alpha|latin|roman|arabic|indic|persian|bengali|urdu|devanagari/.test(type) ||
        (list && list.localName === 'ol' && !/disc|circle|square/.test(type));
      if (!ordered) return { text: '• ', side };
      const items = list ? [...list.children].filter((c) => c.localName === 'li' || getComputedStyle(c).display === 'list-item') : [li];
      let n = items.indexOf(li) + (list && list.localName === 'ol' && list.hasAttribute('start') ? parseInt(list.getAttribute('start'), 10) || 1 : 1);
      if (li.hasAttribute('value')) n = parseInt(li.getAttribute('value'), 10) || n;
      if (/alpha|latin/.test(type)) {
        const ch = String.fromCharCode(97 + ((n - 1) % 26));
        return { text: (/upper/.test(type) ? ch.toUpperCase() : ch) + '. ', side };
      }
      return { text: n + '. ', side };
    }
    const before = getComputedStyle(block, '::before').content;
    if (before && before !== 'none' && before !== 'normal') {
      const side = getComputedStyle(block).direction === 'rtl' ? 'right' : 'left';
      const lit = /^"(.*)"$/.exec(before);
      if (lit && /[\d٠-٩۰-۹•·◦▪]/.test(lit[1])) return { text: toLatinDigits(lit[1]).trim() + ' ', side };
      if (/counter\(/.test(before) && block.parentElement) {
        const sibs = [...block.parentElement.children].filter((c) => getComputedStyle(c, '::before').content === before);
        return { text: (sibs.indexOf(block) + 1) + '. ', side };
      }
    }
    return { text: '', side: null };
  }

  function createCard(unit) {
    const el = document.createElement('div');
    el.className = 'box';
    ui.layer.appendChild(el);
    const card = { unit, el, paras: [], nodes: [], key: '', gen: 0, clippers: clippersOf(unit), bg: undefined, free: null,
      sampling: false, rect: null, fit: null, cap: 1, shown: false, occluded: false, unitHidden: false, original: '' };
    if (!IS_TOP) card.bg = backgroundBehind(unit); // frames can't sample the screen
    return card;
  }

  function applyOverlay(job, chunkResults) {
    ensureUI();
    const pieces = new Map();
    job.chunks.forEach((chunk, ci) => {
      const res = chunkResults[ci] || [];
      const arr = pieces.get(chunk.runId) || [];
      chunk.items.forEach((it, k) => {
        const t = (res[k] || '').trim();
        arr.push(t || (HAS_LETTER.test(it.raw) ? '' : it.raw.trim()));
      });
      pieces.set(chunk.runId, arr);
    });

    let card = overlays.get(job.unit);
    if (!card) { card = createCard(job.unit); overlays.set(job.unit, card); }
    card.key = job.key;
    card.gen = generation;

    const runs = job.runs;
    while (card.paras.length > runs.length) { const gone = card.paras.pop(); gone.el.remove(); gone.t.remove(); }
    runs.forEach((run, i) => {
      let p = card.paras[i];
      if (!p) {
        // The background strip and the words are separate layers, so a
        // strip can never hide the words of the line above it.
        const el = document.createElement('div');
        el.className = 'para';
        const t = document.createElement('span');
        t.className = 't';
        card.el.appendChild(el);
        card.el.appendChild(t);
        p = { el, t, text: null };
        card.paras[i] = p;
      }
      p.nodes = run.items.map((it) => it.node);
      p.block = run.block;
      p.ownBlock = run.ownBlock;
      p.translate = run.translate;
      p.style = readParaStyle(run.block, run.items[0].node.parentElement || run.block);
      const prefix = run.translate ? listPrefix(run.block, job.unit) : { text: '', side: null };
      p.markerSide = prefix.side;
      const body = run.translate ? joinPieces(pieces.get(run.runId) || []) : joinPieces(run.items.map((it) => it.raw.trim()));
      const text = prefix.text + body;
      if (p.text !== text) { p.text = text; p.t.textContent = text; }
      p.original = run.items.map((it) => it.raw).join('').replace(/\s+/g, ' ').trim();
      const st = p.style;
      p.t.dir = 'auto';
      p.t.style.fontWeight = st.weight;
      p.t.style.fontStyle = st.italic ? 'italic' : 'normal';
      p.t.style.lineHeight = String(st.lineHeight);
      p.t.style.textTransform = st.transform;
      p.t.style.fontFamily = `${st.family},${fontStack(settings.target)}`;
    });
    card.nodes = card.paras.flatMap((p) => p.nodes);
    card.original = card.paras.map((p) => p.original).join('\n');
    card.fit = null;
    card.cap = 1;
    if (card.bg !== undefined) applyCardColors(card);
    requestLayout(true);
  }

  function applyCardColors(card) {
    const bg = card.bg;
    const first = card.paras[0] && card.paras[0].style.textColor;
    const lightText = first ? luminance(first) > 0.6 : false;
    for (const p of card.paras) {
      const tc = p.style.textColor;
      if (bg) {
        p.el.style.background = rgb(bg);
        p.el.classList.remove('frosted');
        p.t.style.color = Math.abs(luminance(bg) - luminance(tc)) > 0.3 && tc.a > 0.5 ? rgb(tc) : luminance(bg) > 0.5 ? '#14181c' : '#f4f7f9';
      } else {
        p.el.style.background = lightText ? 'rgba(8,16,24,.84)' : 'rgba(255,255,255,.9)';
        p.el.classList.add('frosted');
        p.t.style.color = lightText ? '#f4f7f9' : '#14181c';
      }
    }
  }

  function removeOverlay(unit) {
    const card = overlays.get(unit);
    if (card) card.el.remove();
    overlays.delete(unit);
    bgQueue.delete(card);
  }

  function removeAllOverlays() {
    for (const u of [...overlays.keys()]) removeOverlay(u);
  }

  const rng = document.createRange();
  function unionRect(nodes) {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const n of nodes) {
      if (!n.isConnected) continue;
      rng.selectNodeContents(n);
      const rr = rng.getBoundingClientRect();
      if (!rr.width && !rr.height) continue;
      if (rr.left < l) l = rr.left;
      if (rr.top < t) t = rr.top;
      if (rr.right > r) r = rr.right;
      if (rr.bottom > b) b = rr.bottom;
    }
    if (l === Infinity) return null;
    return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t };
  }

  function scaleOf(unit, nodes) {
    // Canva and other editors zoom the page with CSS transforms; the text's
    // font size on screen is its CSS size times that zoom.
    const el = (nodes[0] && nodes[0].parentElement) || unit;
    const target = el.offsetWidth ? el : unit;
    if (target.offsetWidth) {
      const w = target.getBoundingClientRect().width;
      if (w > 0) return w / target.offsetWidth;
    }
    return 1;
  }

  function isOccluded(unit, x, y) {
    const els = document.elementsFromPoint(x, y);
    for (const el of els) {
      if (el === ui.host) continue;
      if (el === unit || unit.contains(el) || el.contains(unit)) return false;
      if (el.closest(POPUP_SEL)) return true;
    }
    return false;
  }

  function hideOverlayCard(card) {
    if (card.shown) { card.el.style.display = 'none'; card.shown = false; }
  }

  let layoutQueued = false;
  let occlusionDue = false;
  function requestLayout(withOcclusion) {
    if (withOcclusion) occlusionDue = true;
    if (layoutQueued || !overlays.size) return;
    layoutQueued = true;
    requestAnimationFrame(() => {
      layoutQueued = false;
      const occ = occlusionDue;
      occlusionDue = false;
      layout(occ);
    });
  }

  function clipRegion(card, vw, vh) {
    let cl = 0, ct = 0, cr = vw, cb = vh;
    for (const c of card.clippers) {
      if (!c.isConnected) continue;
      const q = c.getBoundingClientRect();
      cl = Math.max(cl, q.left); ct = Math.max(ct, q.top);
      cr = Math.min(cr, q.right); cb = Math.min(cb, q.bottom);
    }
    return { cl, ct, cr, cb };
  }

  function layout(checkOcclusion) {
    if (!running || mode !== 'overlay') return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const ae = document.activeElement;
    const editing = ae && ae.isContentEditable ? ae : null;
    let refitted = false;
    for (const [unit, card] of overlays) {
      if (!unit.isConnected) { removeOverlay(unit); continue; }
      if (checkOcclusion) {
        card.unitHidden = card.paras.every((p) => p.style.hidden) ||
          !!(unit.checkVisibility && !unit.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
      }
      const isEditing = editing && (unit.contains(editing) || editing.contains(unit));
      const tr = card.unitHidden || isEditing ? null : unionRect(card.nodes);
      if (!tr || tr.width < 2 || tr.height < 2) { hideOverlayCard(card); continue; }
      const ur = unit.getBoundingClientRect();
      if (ur.width < 2 || ur.height < 2) { hideOverlayCard(card); continue; }

      const { cl, ct, cr, cb } = clipRegion(card, vw, vh);
      const vl = Math.max(cl, tr.left), vt = Math.max(ct, tr.top);
      const vr = Math.min(cr, tr.right), vb = Math.min(cb, tr.bottom);
      if (vr - vl < 2 || vb - vt < 2) { hideOverlayCard(card); continue; }

      const scale = scaleOf(unit, card.nodes);
      const biggest = Math.max(...card.paras.map((p) => p.style.size)) * scale;
      if (biggest < 6) { hideOverlayCard(card); continue; } // page thumbnails and other tiny copies
      if (checkOcclusion) card.occluded = isOccluded(unit, (vl + vr) / 2, (vt + vb) / 2);
      if (card.occluded) { hideOverlayCard(card); continue; }

      const pad = Math.max(2, biggest * 0.3);
      card.rect = { left: tr.left - pad, top: tr.top - pad, right: tr.right + pad, bottom: tr.bottom + pad };
      card.scaleNow = scale;
      // Wait for the real background colour (and the free space around the
      // text) before showing the card, so it never flashes the wrong colour.
      if (card.bg === undefined) { hideOverlayCard(card); queueBgSample(card); continue; }

      const el = card.el;
      if (!card.shown) { el.style.display = 'block'; card.shown = true; }
      const f = card.fit;
      if (!f || Math.abs(f.trW - tr.width) > 0.5 || Math.abs(f.trH - tr.height) > 0.5 || Math.abs(f.scale - scale) > 0.001) {
        fitCard(card, scale);
        refitted = true;
      }
      const fit = card.fit;
      const x = tr.left + fit.dx, y = tr.top + fit.dy;
      el.style.transform = `translate(${x}px,${y}px)`;
      el.style.width = fit.w + 'px';
      el.style.height = fit.h + 'px';
      const it = Math.max(0, ct - y), il = Math.max(0, cl - x);
      const ib = Math.max(0, y + fit.h - cb), ir = Math.max(0, x + fit.w - cr);
      el.style.clipPath = it + il + ib + ir > 0.5 ? `inset(${it}px ${ir}px ${ib}px ${il}px)` : '';
    }
    if (refitted) harmonize();
  }

  // Each translated line goes where its original line was: same top, same
  // alignment, same size. A longer translation first spreads into empty page
  // space beside it (never over photos, lines or other text), then shrinks a
  // little (every line in the text box together), and only then takes an
  // extra line. Lines that didn't need translating show the original page.
  const MIN_SCALE = 0.72;
  const START_SCALE = 0.92; // translated text sits a touch smaller than the original
  function fitCard(card, scale, cap = card.cap || 1) {
    const tr0 = unionRect(card.nodes);
    if (!tr0) return;
    const ur = card.unit.getBoundingClientRect();
    const free = card.free || [];
    const geo = card.paras.map((p, k) => {
      const t = unionRect(p.nodes) || tr0;
      const own = p.ownBlock && p.block !== card.unit ? p.block.getBoundingClientRect() : null;
      const top = own && own.height ? own.top : t.top;
      const height = own && own.height ? own.height : t.height;
      const fontPx = p.style.size * scale;
      const align = geometryAlign(t, own || ur) || p.style.align;
      let left = t.left, right = t.right;
      if (p.markerSide === 'right') right += fontPx * 1.6;
      else if (p.markerSide === 'left') left -= fontPx * 1.6;
      const fr = free[k] || { l: Math.max(0, t.left - ur.left) / scale, r: Math.max(0, ur.right - t.right) / scale };
      let maxW = right - left;
      if (align === 'right') maxW += fr.l * scale;
      else if (align === 'left') maxW += fr.r * scale;
      else maxW += 2 * Math.min(fr.l, fr.r) * scale;
      // natural one-line width of the translation at full size
      const tt = p.t;
      tt.style.fontSize = fontPx + 'px';
      tt.style.letterSpacing = p.style.letterSpacing * scale + 'px';
      tt.style.width = 'auto';
      tt.style.whiteSpace = 'nowrap';
      const natW = tt.offsetWidth;
      tt.style.whiteSpace = '';
      const lines = Math.max(1, Math.round(height / (fontPx * p.style.lineHeight)));
      return { t, top, height, fontPx, align, left, right, maxW: Math.max(maxW, right - left), natW, lines };
    });

    let natural = START_SCALE;
    card.paras.forEach((p, k) => {
      if (!p.translate) return;
      const g = geo[k];
      // A paragraph that took two lines in the original may take two here.
      const room = g.lines > 1 ? (g.maxW - 4) * g.lines * 0.9 : g.maxW - 4;
      if (g.natW > room) natural = Math.min(natural, room / g.natW);
    });
    natural = Math.max(MIN_SCALE, natural);
    const f = Math.min(natural, cap);
    // (cap comes from harmonize: text that was one size stays one size)

    let shift = 0;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    const boxes = card.paras.map((p, k) => {
      const g = geo[k];
      const fp = p.translate ? f : 1;
      const font = g.fontPx * fp;
      const tt = p.t;
      tt.style.fontSize = font + 'px';
      tt.style.letterSpacing = p.style.letterSpacing * scale * fp + 'px';
      tt.style.textAlign = g.align;
      // One line stays one line: only a translation wider than the room it
      // has may wrap. Lines kept as they are never wrap.
      const oneLine = !p.translate || g.natW * fp + 3 <= g.maxW + 0.5;
      const textW = oneLine ? Math.max(1, g.natW * fp + 3, p.translate ? 0 : g.right - g.left) : g.maxW;
      tt.style.whiteSpace = oneLine ? 'nowrap' : 'normal';
      tt.style.width = textW + 'px';
      const textH = tt.offsetHeight;
      let textL;
      if (g.align === 'right') textL = g.right - textW;
      else if (g.align === 'center') textL = (g.left + g.right) / 2 - textW / 2;
      else textL = g.left;
      const top = g.top + shift;
      const textT = top + (g.lines > 1 ? 0 : Math.max(0, (g.height - textH) / 2));
      const ghost = !p.translate && shift === 0;
      // Cover the original words (Arabic letters reach below the line) and the translation.
      const padX = g.fontPx * 0.15, padT = g.fontPx * 0.1, padB = g.fontPx * 0.32;
      const sL = Math.min(textL, g.left) - padX;
      const sR = Math.max(textL + textW, g.right) + padX;
      const sT = Math.min(textT, g.top) - padT;
      const sB = Math.max(textT + textH, g.top + g.height) + padB;
      if (textH > g.height + 1) shift += textH - g.height;
      minX = Math.min(minX, sL); minY = Math.min(minY, sT);
      maxX = Math.max(maxX, sR); maxY = Math.max(maxY, sB);
      return { p, ghost, sL, sT, sR, sB, textL, textT };
    });

    for (const b of boxes) {
      const pe = b.p.el;
      pe.classList.toggle('ghost', b.ghost);
      b.p.t.classList.toggle('ghost', b.ghost);
      pe.style.left = (b.sL - minX) + 'px';
      pe.style.top = (b.sT - minY) + 'px';
      pe.style.width = (b.sR - b.sL) + 'px';
      pe.style.height = (b.sB - b.sT) + 'px';
      b.p.t.style.left = (b.textL - minX) + 'px';
      b.p.t.style.top = (b.textT - minY) + 'px';
    }
    card.fit = {
      dx: minX - tr0.left, dy: minY - tr0.top, w: maxX - minX, h: maxY - minY,
      trW: tr0.width, trH: tr0.height, scale, f, natural, cap,
    };
  }

  // Text that was the same size in the original stays the same size in the
  // translation: every card uses the smallest scale any card with that font
  // size needed (both lists on a slide shrink together, so do both headings).
  function harmonize() {
    const need = new Map();
    for (const card of overlays.values()) {
      if (!card.shown || !card.fit) continue;
      for (const p of card.paras) {
        if (!p.translate) continue;
        const k = Math.round(p.style.size);
        need.set(k, Math.min(need.has(k) ? need.get(k) : 1, card.fit.natural));
      }
    }
    for (const card of overlays.values()) {
      if (!card.shown || !card.fit) continue;
      const sizes = card.paras.filter((p) => p.translate).map((p) => need.get(Math.round(p.style.size)) || 1);
      const cap = sizes.length ? Math.min(...sizes) : 1;
      if (Math.abs(cap - (card.cap || 1)) > 0.001) {
        card.cap = cap;
        fitCard(card, card.fit.scale, cap);
      }
    }
  }

  // ---- the page around each text box, read from the screen
  //
  // Canva paints a page's colour on a separate layer, so the page structure
  // can't tell what colour sits behind the words. A picture of the visible tab
  // can: the most common colour around the text box is the background, and
  // walking out from each line until that colour stops shows how much empty
  // room the translation may use without covering anything.
  const bgQueue = new Set();
  let bgTimer = null;
  let lastCapture = 0;

  function queueBgSample(card) {
    if (card.bg !== undefined || card.sampling) return;
    bgQueue.add(card);
    if (!bgTimer) bgTimer = setTimeout(sampleBackgrounds, Math.max(80, 600 - (Date.now() - lastCapture)));
  }

  function ringPoints(rect, vw, vh) {
    const pts = [];
    const rings = [
      { l: rect.left - 3, t: rect.top - 3, r: rect.right + 3, b: rect.bottom + 3 },
      { l: rect.left + 1, t: rect.top + 1, r: rect.right - 1, b: rect.bottom - 1 },
    ];
    for (const g of rings) {
      for (let i = 0; i <= 6; i++) {
        const x = g.l + ((g.r - g.l) * i) / 6;
        const y = g.t + ((g.b - g.t) * i) / 6;
        pts.push([x, g.t], [x, g.b], [g.l, y], [g.r, y]);
      }
    }
    return pts.filter(([x, y]) => x >= 0 && y >= 0 && x < vw && y < vh);
  }

  // Columns to test left and right of each translated line.
  function probesFor(card, vw) {
    const { cl, cr } = clipRegion(card, vw, window.innerHeight);
    const ur = card.unit.getBoundingClientRect();
    return card.paras.map((p) => {
      if (!p.translate) return { ys: [], l: null, r: null };
      const t = unionRect(p.nodes);
      if (!t) return { ys: [], l: null, r: null };
      const own = p.ownBlock && p.block !== card.unit ? p.block.getBoundingClientRect() : null;
      const top = own && own.height ? own.top : t.top;
      const h = own && own.height ? own.height : t.height;
      const align = geometryAlign(t, own || ur) || p.style.align;
      const fontPx = p.style.size * (card.scaleNow || 1);
      const ext = p.markerSide ? fontPx * 1.6 : 0;
      const startL = t.left - 4 - (p.markerSide === 'left' ? ext : 0);
      const startR = t.right + 4 + (p.markerSide === 'right' ? ext : 0);
      const l = align !== 'left' ? [startL, Math.max(cl, 0, t.left - 1200)] : null;
      const r = align !== 'right' ? [startR, Math.min(cr, vw, t.right + 1200)] : null;
      return { ys: [0.15, 0.32, 0.5, 0.68, 0.85].map((k) => top + h * k), l, r };
    });
  }

  async function sampleBackgrounds() {
    bgTimer = null;
    const cards = [...bgQueue].filter((c) => c.rect && overlays.get(c.unit) === c);
    bgQueue.clear();
    if (!cards.length || !running) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    cards.forEach((c) => { c.sampling = true; });
    lastCapture = Date.now();
    let res = null;
    try {
      res = await chrome.runtime.sendMessage({
        type: 'sampleColors', vw, vh,
        cards: cards.map((c) => ({ ring: ringPoints(c.rect, vw, vh), paras: probesFor(c, vw) })),
      });
    } catch {}
    const retry = res && !res.ok && /quota|MAX_CAPTURE|not visible/i.test(res.error || '');
    cards.forEach((c, i) => {
      c.sampling = false;
      if (retry) { queueBgSample(c); return; }
      const scale = c.scaleNow || 1;
      if (res && res.ok) {
        const out = res.cards[i] || {};
        c.bg = out.color || null; // null: a photo or gradient behind the text
        // Stay well clear of whatever stopped the walk: a line, a photo, other text.
        c.free = (out.free || []).map((fr, k) => {
          const p = c.paras[k];
          const gap = Math.max(12, (p ? p.style.size * scale : 16) * 0.6);
          return { l: Math.max(0, fr.l - gap) / scale, r: Math.max(0, fr.r - gap) / scale };
        });
      } else {
        c.bg = backgroundBehind(c.unit); // couldn't take a picture: best guess
        c.free = null;
      }
      c.fit = null;
      applyCardColors(c);
    });
    requestLayout(true);
  }

  let layoutTimer = null;
  const onViewportChange = () => requestLayout(false);
  function startLayoutLoop() {
    window.addEventListener('scroll', onViewportChange, { capture: true, passive: true });
    window.addEventListener('wheel', onViewportChange, { capture: true, passive: true });
    window.addEventListener('resize', onViewportChange, { passive: true });
    document.addEventListener('focusin', onViewportChange, true);
    document.addEventListener('focusout', onViewportChange, true);
    layoutTimer = setInterval(() => requestLayout(true), 500);
  }
  function stopLayoutLoop() {
    window.removeEventListener('scroll', onViewportChange, { capture: true });
    window.removeEventListener('wheel', onViewportChange, { capture: true });
    window.removeEventListener('resize', onViewportChange);
    document.removeEventListener('focusin', onViewportChange, true);
    document.removeEventListener('focusout', onViewportChange, true);
    clearInterval(layoutTimer);
    layoutTimer = null;
  }

  // Hold Alt (Option) to see the original under the cards.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Alt' && running && mode === 'overlay' && ui.host) ui.layer.classList.add('peek');
    if (e.key === 'Escape') { hideBubble(); hideCard(); }
  }, true);
  window.addEventListener('keyup', (e) => {
    if (e.key === 'Alt' && ui.host) ui.layer.classList.remove('peek');
  }, true);
  window.addEventListener('blur', () => { if (ui.host) ui.layer.classList.remove('peek'); });

  // ---------------------------------------------------------- start / stop

  function start() {
    if (running || !document.body) return;
    running = true;
    generation++;
    lastError = '';
    needsDownload = null;
    stats.detected = {};
    stats.pending = 0;
    mode = settings.mode === 'smart' ? (EDITOR ? 'overlay' : 'replace') : settings.mode;
    SKIP_SEL = mode === 'overlay' ? SKIP_BASE : SKIP_BASE + ',' + NO_TRANSLATE;
    if (mode === 'replace') ensurePageStyle();
    else { ensureUI(); startLayoutLoop(); }
    io = new IntersectionObserver(onIntersect, { rootMargin: '300px 0px 300px 0px' });
    mo = new MutationObserver(onMutations);
    mo.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      ...(mode === 'overlay' ? { attributes: true, attributeFilter: ['style', 'class', 'transform'] } : {}),
    });
    scanSubtree(document.body);
    pruneTimer = setInterval(prune, 8000);
    hideTip();
    if (self.WT_IMAGES) self.WT_IMAGES.pageOn();
  }

  function stop() {
    if (!running) return;
    running = false;
    generation++;
    if (mo) { mo.takeRecords(); mo.disconnect(); mo = null; }
    if (io) { io.disconnect(); io = null; }
    queue.clear();
    observed.clear();
    visible.clear();
    clearTimeout(flushTimer);
    flushTimer = null;
    clearInterval(pruneTimer);
    pruneTimer = null;
    stats.pending = 0;
    restoreText();
    removeAllOverlays();
    clearTimeout(bgTimer);
    bgTimer = null;
    stopLayoutLoop();
    hideTip();
    if (self.WT_IMAGES) self.WT_IMAGES.pageOff();
  }

  function restart() {
    stop();
    if (active && !showingOriginal) start();
    updatePill();
    sendBadge();
  }

  function setActive(on) {
    active = !!on;
    showingOriginal = false;
    if (active) start();
    else stop();
    updatePill();
    sendBadge();
  }

  function flipOriginal() {
    if (!active) { setActive(true); return; }
    showingOriginal = !showingOriginal;
    if (showingOriginal) stop();
    else start();
    updatePill();
    sendBadge();
  }

  function retry() {
    lastError = '';
    needsDownload = null;
    deviceTranslators.clear();
    restart();
  }

  function sendBadge() {
    if (!IS_TOP) return;
    try {
      chrome.runtime.sendMessage({ type: 'badge', active: active && !showingOriginal, label: L.shortCode(settings.target) }).catch(() => {});
    } catch {}
  }

  function broadcast(payload) {
    try {
      chrome.runtime.sendMessage({ type: 'broadcast', payload }).catch(() => handleMessage(payload));
    } catch {
      handleMessage(payload);
    }
  }

  function translatedCount() {
    if (mode === 'overlay') {
      let n = 0;
      for (const card of overlays.values()) n += card.paras.filter((p) => p.translate).length;
      return n;
    }
    return tracked.size;
  }

  function sourceLabel() {
    if (settings.source !== 'auto') return L.shortCode(settings.source);
    const entries = Object.entries(stats.detected).filter(([k]) => k && k !== 'und');
    if (!entries.length) return 'AUTO';
    entries.sort((a, b) => b[1] - a[1]);
    return L.shortCode(entries[0][0]);
  }

  // ------------------------------------------------------------ page UI

  const UI_CSS = `
    :host { all: initial; direction: ltr; }
    .ui, .layer { direction: ltr; }
    * { box-sizing: border-box; }
    .layer { position: fixed; inset: 0; pointer-events: none; transition: opacity .12s ease; }
    .layer.peek { opacity: 0; }
    .box { position: fixed; left: 0; top: 0; display: none; pointer-events: none;
      -webkit-font-smoothing: antialiased; will-change: transform; }
    .para { position: absolute; box-sizing: border-box; border-radius: 3px; z-index: 1; }
    .para.ghost, .t.ghost { visibility: hidden; }
    .para.frosted { backdrop-filter: blur(6px) saturate(1.2); -webkit-backdrop-filter: blur(6px) saturate(1.2);
      box-shadow: 0 1px 2px rgba(0,0,0,.08), 0 0 0 .5px rgba(0,0,0,.06); }
    .box > .t { position: absolute; z-index: 2; display: block; overflow-wrap: anywhere; white-space: normal; }

    .ui { font: 500 12.5px/1.2 -apple-system, 'SF Pro Text', Inter, 'Segoe UI', Roboto, sans-serif; color: #E6F7FB;
      -webkit-font-smoothing: antialiased; }
    .pill { position: fixed; display: flex; align-items: center; gap: 8px; height: 38px; padding: 0 5px 0 12px;
      border-radius: 999px; background: rgba(7,23,38,.92); border: 1px solid rgba(203,240,248,.16);
      box-shadow: 0 10px 30px rgba(0,0,0,.35), inset 0 1px 0 rgba(255,255,255,.05);
      backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px); pointer-events: auto; cursor: grab;
      user-select: none; transition: opacity .2s ease, transform .2s cubic-bezier(.22,1,.36,1); }
    .pill.dragging { cursor: grabbing; transition: none; }
    .pill[hidden] { display: none; }
    .pill .dot { width: 8px; height: 8px; border-radius: 50%; background: #48CBE4; box-shadow: 0 0 10px rgba(72,203,228,.9); flex: none; }
    .pill.busy .dot { animation: wtpulse 1s ease-in-out infinite; }
    .pill.orig .dot { background: #8aa0ad; box-shadow: none; }
    .pill.err .dot { background: #FF6B6B; box-shadow: 0 0 10px rgba(255,107,107,.8); }
    .pill .label { white-space: nowrap; letter-spacing: .02em; max-width: 340px; overflow: hidden; text-overflow: ellipsis; }
    .pill .label b { color: #48CBE4; font-weight: 650; }
    .pill .label .arrow { opacity: .55; margin: 0 3px; }
    .btn { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; height: 28px;
      padding: 0 12px; border-radius: 999px; font: 650 12px/1 -apple-system, 'SF Pro Text', Inter, 'Segoe UI', sans-serif;
      color: #03045E; background: linear-gradient(120deg, #CBF0F8, #48CBE4 45%, #0277B6);
      box-shadow: 0 0 14px rgba(72,203,228,.35); white-space: nowrap; }
    .btn:hover { filter: brightness(1.08); }
    .btn.ghost { color: #CBF0F8; background: rgba(203,240,248,.08); box-shadow: none; }
    .btn.ghost:hover { background: rgba(203,240,248,.16); }
    .btn.icon { width: 28px; padding: 0; font-size: 15px; font-weight: 500; }
    @keyframes wtpulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: .35; transform: scale(.7); } }

    .tip { position: fixed; max-width: 380px; padding: 8px 11px 9px; border-radius: 10px; background: rgba(7,23,38,.96);
      border: 1px solid rgba(203,240,248,.14); box-shadow: 0 10px 30px rgba(0,0,0,.35); pointer-events: none;
      font-size: 13.5px; line-height: 1.5; unicode-bidi: plaintext; white-space: pre-line; }
    .tip[hidden] { display: none; }
    .k { display: block; font-size: 10px; letter-spacing: .14em; text-transform: uppercase; color: #48CBE4; margin-bottom: 3px; font-weight: 650; }

    .bubble { position: fixed; width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center;
      background: linear-gradient(120deg, #CBF0F8, #48CBE4 45%, #0277B6); box-shadow: 0 6px 18px rgba(2,119,182,.45);
      cursor: pointer; pointer-events: auto; animation: wtpop .18s cubic-bezier(.22,1,.36,1); }
    .bubble[hidden] { display: none; }
    .bubble svg { width: 17px; height: 17px; }
    @keyframes wtpop { from { transform: scale(.6); opacity: 0; } to { transform: scale(1); opacity: 1; } }

    .card { position: fixed; width: 340px; max-width: calc(100vw - 24px); border-radius: 16px; background: rgba(7,23,38,.97);
      border: 1px solid rgba(203,240,248,.16); box-shadow: 0 18px 50px rgba(0,0,0,.45); pointer-events: auto;
      animation: wtpop .18s cubic-bezier(.22,1,.36,1); overflow: hidden; }
    .card[hidden] { display: none; }
    .card .head { display: flex; align-items: center; justify-content: space-between; padding: 10px 8px 0 14px; }
    .card .body { padding: 6px 14px 12px; font-size: 15.5px; line-height: 1.55; color: #F2FBFD; max-height: 300px;
      overflow: auto; white-space: pre-wrap; user-select: text; cursor: text; }
    .card .body.loading { color: #7d97a6; }
    .card .orig { padding: 0 14px 10px; font-size: 12.5px; line-height: 1.5; color: #8fa9b6; max-height: 90px; overflow: auto;
      unicode-bidi: plaintext; white-space: pre-wrap; }
    .card .foot { display: flex; gap: 6px; padding: 10px 12px 12px; border-top: 1px solid rgba(203,240,248,.08); }
  `;

  const TRANSLATE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="#03045E" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h9M8.5 3v2c0 4-2.5 7.5-5 9"/><path d="M6 9c1.2 2.4 3.3 4.3 6 5"/><path d="M13 21l4-9 4 9M14.5 18h5"/></svg>';

  const ui = { host: null };
  function ensureUI() {
    if (ui.host && ui.host.isConnected) return ui;
    if (!ui.host) {
      const host = document.createElement('wt-root');
      host.setAttribute('translate', 'no');
      host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;display:block;direction:ltr;unicode-bidi:isolate;';
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>${UI_CSS}</style>
        <div class="layer"></div>
        <div class="ui">
          <div class="pill" hidden>
            <span class="dot"></span><span class="label"></span>
            <button class="btn act" type="button"></button>
            <button class="btn ghost icon off" type="button" title="Turn translation off">×</button>
          </div>
          <div class="tip" hidden><span class="k">Original</span><span class="tt"></span></div>
          <div class="bubble" hidden title="Translate selection">${TRANSLATE_ICON}</div>
          <div class="card" hidden>
            <div class="head"><span class="k cl"></span><button class="btn ghost icon cx" type="button" title="Close">×</button></div>
            <div class="body"></div>
            <div class="orig"></div>
            <div class="foot"><button class="btn copy" type="button">Copy</button><button class="btn ghost cx2" type="button">Close</button></div>
          </div>
        </div>`;
      ui.host = host;
      ui.root = root;
      ui.layer = root.querySelector('.layer');
      ui.pill = root.querySelector('.pill');
      ui.label = root.querySelector('.label');
      ui.act = root.querySelector('.act');
      ui.off = root.querySelector('.off');
      ui.tip = root.querySelector('.tip');
      ui.tipText = root.querySelector('.tt');
      ui.bubble = root.querySelector('.bubble');
      ui.card = root.querySelector('.card');
      wireUI();
    }
    document.documentElement.appendChild(ui.host);
    return ui;
  }

  const inUI = (e) => !!ui.host && e.composedPath().includes(ui.host);

  function wireUI() {
    ui.act.addEventListener('click', (e) => {
      e.stopPropagation();
      if (lastError) broadcast({ type: 'retry' });
      else broadcast({ type: 'flipOriginal' });
    });
    ui.off.addEventListener('click', (e) => {
      e.stopPropagation();
      broadcast({ type: 'setActive', on: false });
    });

    // Drag the pill anywhere; the spot is remembered.
    let drag = null;
    ui.pill.addEventListener('pointerdown', (e) => {
      if (e.target.closest && e.target.closest('button')) return;
      const r = ui.pill.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
      ui.pill.setPointerCapture(e.pointerId);
      ui.pill.classList.add('dragging');
    });
    ui.pill.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const w = ui.pill.offsetWidth, h = ui.pill.offsetHeight;
      const x = Math.min(window.innerWidth - w - 6, Math.max(6, e.clientX - drag.dx));
      const y = Math.min(window.innerHeight - h - 6, Math.max(6, e.clientY - drag.dy));
      placePill({ x: x / window.innerWidth, y: y / window.innerHeight });
    });
    const endDrag = () => {
      if (!drag) return;
      drag = null;
      ui.pill.classList.remove('dragging');
      try { chrome.storage.local.set({ wtPillPos: pillPos }); } catch {}
    };
    ui.pill.addEventListener('pointerup', endDrag);
    ui.pill.addEventListener('pointercancel', endDrag);

    ui.bubble.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    ui.bubble.addEventListener('click', (e) => {
      e.stopPropagation();
      const text = ui.bubble.dataset.text || '';
      const r = ui.bubble.getBoundingClientRect();
      hideBubble();
      openCard(text, r);
    });
    const close = (e) => { e.stopPropagation(); hideCard(); };
    ui.root.querySelector('.cx').addEventListener('click', close);
    ui.root.querySelector('.cx2').addEventListener('click', close);
    ui.root.querySelector('.copy').addEventListener('click', async (e) => {
      e.stopPropagation();
      const btn = e.currentTarget;
      try {
        await navigator.clipboard.writeText(ui.card.querySelector('.body').textContent);
        btn.textContent = 'Copied';
      } catch {
        btn.textContent = 'Select and copy';
      }
      setTimeout(() => { btn.textContent = 'Copy'; }, 1400);
    });
  }

  let pillPos = null;
  function placePill(pos) {
    pillPos = pos;
    const p = ui.pill;
    if (pos) {
      p.style.left = Math.round(pos.x * window.innerWidth) + 'px';
      p.style.top = Math.round(pos.y * window.innerHeight) + 'px';
      p.style.right = 'auto';
      p.style.bottom = 'auto';
    } else {
      p.style.left = 'auto';
      p.style.top = 'auto';
      p.style.right = '18px';
      p.style.bottom = '72px';
    }
  }
  window.addEventListener('resize', () => { if (ui.host && pillPos) placePill(pillPos); }, { passive: true });

  function updatePill() {
    if (!IS_TOP) return;
    const show = active && settings.showPill;
    if (!show) { if (ui.host) ui.pill.hidden = true; return; }
    ensureUI();
    if (ui.pill.hidden) { ui.pill.hidden = false; placePill(pillPos); }
    const p = ui.pill;
    p.classList.remove('busy', 'orig', 'err');
    const pair = `<b>${sourceLabel()}</b><span class="arrow">→</span><b>${L.shortCode(settings.target)}</b>`;
    if (lastError) {
      p.classList.add('err');
      ui.label.textContent = needsDownload ? 'On-device model needed' : "Couldn't translate";
      p.title = lastError;
      ui.act.textContent = 'Retry';
    } else if (showingOriginal) {
      p.classList.add('orig');
      ui.label.textContent = 'Showing original';
      p.title = '';
      ui.act.textContent = 'Translate';
    } else if (stats.pending > 0) {
      p.classList.add('busy');
      ui.label.innerHTML = `${pair} &nbsp;Translating…`;
      p.title = '';
      ui.act.textContent = 'Original';
    } else {
      ui.label.innerHTML = pair;
      p.title = mode === 'overlay' ? 'Hold Alt (Option) to peek at the original' : 'Hover any text to see the original';
      ui.act.textContent = 'Original';
    }
  }

  // ---- hover: show the original
  let tipKey = null;
  let tipTimer = null;
  let lastMove = 0;
  let mx = 0, my = 0;

  function hideTip() {
    clearTimeout(tipTimer);
    tipKey = null;
    if (ui.host) ui.tip.hidden = true;
  }

  function hoverTarget(x, y) {
    if (mode === 'overlay') {
      for (const card of overlays.values()) {
        if (!card.shown) continue;
        const r = card.el.getBoundingClientRect();
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return { key: card, text: card.original };
      }
      return null;
    }
    const cr = document.caretRangeFromPoint && document.caretRangeFromPoint(x, y);
    const n = cr && cr.startContainer;
    if (!n || n.nodeType !== 3 || !tracked.has(n)) return null;
    rng.selectNodeContents(n);
    const inside = [...rng.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    if (!inside) return null;
    const block = blockOf(n);
    const text = blockRuns(block).flat().map(sourceOf).join('').replace(/\s+/g, ' ').trim();
    return { key: block, text };
  }

  function placeFloating(el, x, y) {
    const w = el.offsetWidth, h = el.offsetHeight;
    let left = x + 14, top = y + 18;
    if (left + w > window.innerWidth - 8) left = Math.max(8, x - w - 10);
    if (top + h > window.innerHeight - 8) top = Math.max(8, y - h - 12);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
  }

  document.addEventListener('mousemove', (e) => {
    if (!running || !settings.hoverOriginal) return;
    mx = e.clientX; my = e.clientY;
    const now = performance.now();
    if (now - lastMove < 70) return;
    lastMove = now;
    if (inUI(e)) return;
    const t = hoverTarget(mx, my);
    if (!t) { if (tipKey) hideTip(); return; }
    if (t.key !== tipKey) {
      hideTip();
      tipKey = t.key;
      tipTimer = setTimeout(() => {
        if (tipKey !== t.key || !t.text) return;
        ensureUI();
        ui.tipText.textContent = t.text.length > 600 ? t.text.slice(0, 600) + '…' : t.text;
        ui.tip.hidden = false;
        placeFloating(ui.tip, mx, my);
      }, 650);
    } else if (ui.host && !ui.tip.hidden) {
      placeFloating(ui.tip, mx, my);
    }
  }, { passive: true, capture: true });
  document.addEventListener('mousedown', () => hideTip(), true);
  // Anything pinned to a spot on the page would drift when the page scrolls.
  window.addEventListener('scroll', () => { if (ui.host) { hideTip(); hideBubble(); } }, { capture: true, passive: true });

  // ---- select text: translate just that
  let selTimer = null;
  function hideBubble() { if (ui.host) ui.bubble.hidden = true; }
  function hideCard() { if (ui.host) ui.card.hidden = true; }

  function checkSelection() {
    if (!settings.selectionBubble) return;
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { hideBubble(); return; }
    const text = sel.toString().trim();
    if (!text || text.length > 5000 || !L.needsTranslation(text, 'auto', settings.target)) { hideBubble(); return; }
    const r = sel.getRangeAt(0).getBoundingClientRect();
    if (!r.width && !r.height) return;
    ensureUI();
    ui.bubble.dataset.text = text;
    ui.bubble.hidden = false;
    let left = r.right + 6, top = r.bottom + 6;
    if (left + 34 > window.innerWidth) left = r.right - 34;
    if (top + 34 > window.innerHeight) top = r.top - 38;
    ui.bubble.style.left = Math.max(6, left) + 'px';
    ui.bubble.style.top = Math.max(6, top) + 'px';
  }

  document.addEventListener('mouseup', (e) => {
    if (inUI(e)) return;
    clearTimeout(selTimer);
    selTimer = setTimeout(checkSelection, 30);
  }, true);
  document.addEventListener('keyup', (e) => {
    if (e.shiftKey && e.key.startsWith('Arrow')) { clearTimeout(selTimer); selTimer = setTimeout(checkSelection, 150); }
  }, true);
  document.addEventListener('mousedown', (e) => {
    if (inUI(e)) return;
    hideBubble();
    hideCard();
  }, true);

  async function translateOne(text) {
    const sl = settings.source;
    const tl = settings.target;
    if (settings.engine === 'device') {
      const r = await deviceTranslateGroups([[text]], sl, tl);
      return r.results[0][0];
    }
    const r = await chrome.runtime.sendMessage({ type: 'translateText', text, sl: 'auto', tl });
    if (!r || !r.ok) throw new Error((r && r.error) || 'Translation failed');
    return r.text;
  }

  async function openCard(text, near) {
    ensureUI();
    const card = ui.card;
    const body = card.querySelector('.body');
    card.querySelector('.cl').textContent = `${L.shortCode(L.SCRIPT_TO_LANG[L.detectScript(text)] || 'auto')} → ${L.shortCode(settings.target)}`;
    card.querySelector('.orig').textContent = text.length > 400 ? text.slice(0, 400) + '…' : text;
    body.dir = L.dirOf(settings.target);
    body.textContent = 'Translating…';
    body.classList.add('loading');
    card.hidden = false;
    const r = near || { left: window.innerWidth / 2 - 170, bottom: window.innerHeight / 3, top: window.innerHeight / 3 };
    let left = Math.min(window.innerWidth - card.offsetWidth - 12, Math.max(12, r.left - 20));
    let top = r.bottom + 8;
    if (top + 260 > window.innerHeight) top = Math.max(12, r.top - card.offsetHeight - 8);
    card.style.left = left + 'px';
    card.style.top = top + 'px';
    try {
      const out = await translateOne(text);
      body.textContent = out;
    } catch (e) {
      body.textContent = (e && e.message) || "Couldn't translate this.";
    }
    body.classList.remove('loading');
    if (top + card.offsetHeight > window.innerHeight - 12) card.style.top = Math.max(12, window.innerHeight - card.offsetHeight - 12) + 'px';
  }

  // ------------------------------------------------------------ messages

  function state() {
    return {
      ok: true,
      active,
      showingOriginal,
      running,
      mode: active ? mode : (settings.mode === 'smart' ? (EDITOR ? 'overlay' : 'replace') : settings.mode),
      host: HOST,
      editor: EDITOR,
      pending: stats.pending,
      count: translatedCount(),
      detected: sourceLabel(),
      error: lastError,
      needsDownload,
    };
  }

  function handleMessage(msg) {
    switch (msg && msg.type) {
      case 'ping': return { ok: true };
      case 'getState': return state();
      case 'setActive': setActive(msg.on); return state();
      case 'flipOriginal': flipOriginal(); return state();
      case 'retry': retry(); return state();
      case 'translateSelection': {
        const sel = window.getSelection();
        let near = null;
        if (sel && sel.rangeCount) {
          const r = sel.getRangeAt(0).getBoundingClientRect();
          if (r.width || r.height) near = r;
        }
        openCard(msg.text || (sel ? sel.toString() : ''), near);
        return { ok: true };
      }
      case 'translateImage':
        if (self.WT_IMAGES) self.WT_IMAGES.translateSrc(msg.src);
        return { ok: true };
      default: return null;
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    const res = handleMessage(msg);
    if (res) sendResponse(res);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.wtPillPos && ui.host && IS_TOP) placePill(changes.wtPillPos.newValue || null);
    if (area !== 'sync') return;
    for (const [k, v] of Object.entries(changes)) settings[k] = v.newValue === undefined ? L.DEFAULTS[k] : v.newValue;
    if (['source', 'target', 'mode', 'engine'].some((k) => k in changes)) {
      if (active) restart();
    }
    if ('showPill' in changes || 'target' in changes) updatePill();
    if ('hoverOriginal' in changes && !settings.hoverOriginal) hideTip();
    if (self.WT_IMAGES && ['source', 'target', 'engine', 'autoImages'].some((k) => k in changes)) self.WT_IMAGES.settingsChanged();
  });

  // Shared with images.js, which translates the text inside pictures.
  self.WT_PAGE = {
    isOn: () => running,
    settings: () => settings,
    translateGroups,
    fontStack,
  };

  // ------------------------------------------------------------ boot

  (async () => {
    try {
      const [sync, local] = await Promise.all([
        chrome.storage.sync.get(L.DEFAULTS),
        chrome.storage.local.get('wtPillPos'),
      ]);
      settings = { ...L.DEFAULTS, ...sync };
      pillPos = local.wtPillPos || null;
    } catch {}
    const site = settings.sites && settings.sites[HOST];
    if (site && site.auto) setActive(true);
  })();
})();
