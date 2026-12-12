// Web Translator: text inside pictures.
//
// Reads the words in a picture (Tesseract, on this computer, through
// background.js and the hidden offscreen page), translates each paragraph and
// draws it on a card in the paragraph's own place, colour and alignment.
// Nothing in the page changes; the cards sit in their own layer and follow the
// picture as the page scrolls or resizes.
//
// Ways in:
//  * right click a picture → "Translate text in this picture"
//  * with the page translated, hover a picture and press "Translate picture"
//  * a picture opened on its own in a tab translates by itself
//  * the "Translate pictures automatically" option does every picture
(() => {
  if (window.__wtImagesLoaded) return;
  window.__wtImagesLoaded = true;
  const L = self.WT_LANG;
  if (!L) return;

  const page = () => self.WT_PAGE;
  const settings = () => (page() ? page().settings() : L.DEFAULTS);
  const IMAGE_DOC = /^image\//.test(document.contentType || '');
  const MIN_W = 90, MIN_H = 36; // smaller pictures are icons, not text
  const AUTO_MIN_W = 160, AUTO_MIN_H = 80;

  const groups = new Map(); // img -> group
  const ocrCache = new Map(); // src|langs -> Promise<normalised result>
  let root = null, layer = null, hoverBtn = null, hoverImg = null;
  let io = null;
  let ticking = false;
  let timer = null;

  // Which Tesseract languages to load for the current settings.
  function langsFor(source, target) {
    if (source === 'ar') return 'ara+eng';
    if (source === 'bn') return 'ben+eng';
    if (source === 'en') return 'eng';
    if (source === 'auto') {
      if (target === 'ar') return 'eng+ben';
      return 'ara+eng';
    }
    return L.scriptOf(source) === 'arabic' ? 'ara+eng' : 'eng';
  }

  // ------------------------------------------------------------ layer

  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; transition: opacity .12s ease; }
    .layer.peek .cards { opacity: 0; }
    .group { position: fixed; overflow: hidden; }
    .group[hidden] { display: none; }
    .cards { position: absolute; inset: 0; transition: opacity .12s ease; }
    .c { position: absolute; display: flex; align-items: center; padding: 1px 3px; border-radius: 3px;
         line-height: 1.12; overflow-wrap: anywhere; font-weight: 600; letter-spacing: 0; }
    .c > span { display: block; width: 100%; }
    .chip, .x, .hover { position: fixed; pointer-events: auto; font: 600 12px/1 -apple-system, 'SF Pro Text', 'Segoe UI', Roboto, Arial, sans-serif;
         background: #03045E; color: #fff; border: 0; border-radius: 999px; box-shadow: 0 2px 10px rgba(0,0,0,.28); }
    .chip { padding: 7px 11px; display: flex; gap: 7px; align-items: center; white-space: nowrap; }
    .chip .spin { width: 11px; height: 11px; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; border-radius: 50%; animation: s .8s linear infinite; }
    @keyframes s { to { transform: rotate(360deg); } }
    .x { width: 24px; height: 24px; display: grid; place-items: center; cursor: pointer; font-size: 15px; opacity: .78; }
    .x:hover { opacity: 1; }
    .hover { padding: 7px 11px 7px 9px; cursor: pointer; display: flex; gap: 6px; align-items: center; }
    .hover svg { width: 14px; height: 14px; }
    .hover[hidden], .chip[hidden], .x[hidden] { display: none; }
  `;
  const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h9M8.5 3v2c0 4-2.5 7.5-5 9"/><path d="M6 9c1.2 2.4 3.3 4.3 6 5"/><path d="M13 21l4-9 4 9M14.5 18h5"/></svg>';

  function ensureLayer() {
    if (root && root.isConnected) return;
    root = document.createElement('wt-img-root');
    const shadow = root.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>${CSS}</style><div class="layer"></div>`;
    layer = shadow.querySelector('.layer');
    hoverBtn = document.createElement('button');
    hoverBtn.className = 'hover';
    hoverBtn.hidden = true;
    hoverBtn.innerHTML = ICON + '<span>Translate picture</span>';
    hoverBtn.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    hoverBtn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const img = hoverImg;
      hoverBtn.hidden = true;
      if (img) want(img);
    });
    layer.appendChild(hoverBtn);
    (document.body || document.documentElement).appendChild(root);
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    clearInterval(timer);
    timer = setInterval(schedule, 500);
  }

  function schedule() {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => { ticking = false; place(); });
  }

  // ------------------------------------------------------------ geometry

  // Where the picture itself is drawn, in viewport pixels, honouring
  // object-fit (contain shows bars, cover crops).
  function drawnRect(img) {
    const r = img.getBoundingClientRect();
    const cs = getComputedStyle(img);
    const bl = parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
    const bt = parseFloat(cs.borderTopWidth) + parseFloat(cs.paddingTop);
    const br = parseFloat(cs.borderRightWidth) + parseFloat(cs.paddingRight);
    const bb = parseFloat(cs.borderBottomWidth) + parseFloat(cs.paddingBottom);
    const box = { x: r.left + bl, y: r.top + bt, w: r.width - bl - br, h: r.height - bt - bb };
    const nw = img.naturalWidth, nh = img.naturalHeight;
    const fit = cs.objectFit;
    let draw = { ...box };
    if (nw && nh && (fit === 'contain' || fit === 'cover' || fit === 'scale-down')) {
      let s = fit === 'cover' ? Math.max(box.w / nw, box.h / nh) : Math.min(box.w / nw, box.h / nh);
      if (fit === 'scale-down') s = Math.min(1, s);
      const pos = (cs.objectPosition || '50% 50%').split(' ');
      const frac = (v) => (v && v.endsWith('%') ? parseFloat(v) / 100 : 0.5);
      draw = { w: nw * s, h: nh * s };
      draw.x = box.x + (box.w - draw.w) * frac(pos[0]);
      draw.y = box.y + (box.h - draw.h) * frac(pos[1]);
    }
    return { box, draw };
  }

  function usable(img, minW = MIN_W, minH = MIN_H) {
    if (!img || !img.isConnected || !img.complete || !img.naturalWidth) return false;
    const r = img.getBoundingClientRect();
    if (r.width < minW || r.height < minH) return false;
    return img.checkVisibility ? img.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
  }

  // ------------------------------------------------------------ reading

  function srcOf(img) { return img.currentSrc || img.src || ''; }

  async function blobUrlToData(src) {
    const blob = await (await fetch(src)).blob();
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(fr.result);
      fr.onerror = () => reject(fr.error);
      fr.readAsDataURL(blob);
    });
  }

  // Boxes come back as fractions of the picture ('image'), or, when we had
  // to use a screenshot, of the element's box as it was on screen ('box').
  function normalise(result, space, crop) {
    const W = result.width, H = result.height;
    const f = (b) => {
      if (space === 'image') return { x: b.x / W, y: b.y / H, w: b.w / W, h: b.h / H };
      const k = crop.w / W; // screenshot pixels to CSS pixels
      return { x: (crop.offX + b.x * k) / crop.boxW, y: (crop.offY + b.y * k) / crop.boxH, w: (b.w * k) / crop.boxW, h: (b.h * k) / crop.boxH };
    };
    const lh = (v) => (space === 'image' ? v / H : (v * (crop.w / W)) / crop.boxH);
    return {
      space,
      paras: result.paras.map((p) => ({ ...p, box: f(p.box), lines: p.lines.map(f), lineHeight: lh(p.lineHeight) })),
    };
  }

  async function read(img, g) {
    const s = settings();
    const langs = langsFor(s.source, s.target);
    const src = srcOf(img);
    const key = src + '|' + langs;
    if (src && !src.startsWith('blob:') && ocrCache.has(key)) return ocrCache.get(key);
    const p = (async () => {
      let res = null;
      if (src) {
        const msg = { type: 'ocrImage', langs };
        if (src.startsWith('blob:')) { try { msg.dataUrl = await blobUrlToData(src); } catch {} } else msg.src = src;
        if (msg.src || msg.dataUrl) res = await chrome.runtime.sendMessage(msg);
        if (res && res.ok) return normalise(res.result, 'image');
      }
      // The site wouldn't hand the file over: read it off the screen instead.
      // Hide our own chip first so it isn't read as part of the picture.
      const { box } = drawnRect(img);
      const vis = {
        x: Math.max(0, box.x), y: Math.max(0, box.y),
        r: Math.min(innerWidth, box.x + box.w), b: Math.min(innerHeight, box.y + box.h),
      };
      if (vis.r - vis.x < 20 || vis.b - vis.y < 20) throw new Error((res && res.error) || 'Scroll the picture into view and try again');
      g.el.style.visibility = 'hidden';
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const rect = { x: vis.x, y: vis.y, w: vis.r - vis.x, h: vis.b - vis.y, vw: innerWidth };
      try {
        res = await chrome.runtime.sendMessage({ type: 'ocrImage', langs, rect });
      } finally {
        g.el.style.visibility = '';
      }
      if (!res || !res.ok) throw new Error((res && res.error) || 'Could not read this picture');
      return normalise(res.result, 'box', { offX: vis.x - box.x, offY: vis.y - box.y, w: rect.w, boxW: box.w, boxH: box.h });
    })();
    if (src && !src.startsWith('blob:')) {
      ocrCache.set(key, p);
      p.catch(() => ocrCache.delete(key));
    }
    return p;
  }

  // ------------------------------------------------------------ groups

  function makeGroup(img) {
    ensureLayer();
    const el = document.createElement('div');
    el.className = 'group';
    const cards = document.createElement('div');
    cards.className = 'cards';
    el.appendChild(cards);
    const chip = document.createElement('div');
    chip.className = 'chip';
    chip.hidden = true;
    const x = document.createElement('button');
    x.className = 'x';
    x.title = 'Show the original picture';
    x.textContent = '×';
    x.hidden = true;
    x.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); drop(img, true); });
    layer.append(el, chip, x);
    const g = { img, el, cards, chip, x, data: null, items: [], run: 0, fitKey: '', dismissed: false };
    groups.set(img, g);
    return g;
  }

  function status(g, text, spin, ms) {
    clearTimeout(g.chipTimer);
    if (!text) { g.chip.hidden = true; return; }
    g.chip.innerHTML = (spin ? '<span class="spin"></span>' : '') + '<span></span>';
    g.chip.lastChild.textContent = text;
    g.chip.hidden = false;
    if (ms) g.chipTimer = setTimeout(() => { g.chip.hidden = true; }, ms);
    schedule();
  }

  async function render(img) {
    const g = groups.get(img) || makeGroup(img);
    const run = ++g.run;
    g.cards.textContent = '';
    g.items = [];
    g.x.hidden = true;
    status(g, 'Reading picture…', true);
    schedule();
    try {
      const data = await read(img, g);
      if (run !== g.run) return;
      const s = settings();
      const todo = data.paras.filter((p) => L.needsTranslation(p.text, s.source, s.target));
      if (!todo.length) {
        status(g, data.paras.length ? 'Already in your language' : 'No text found in this picture', false, 3500);
        return;
      }
      status(g, 'Translating…', true);
      const out = await page().translateGroups(todo.map((p) => [p.text]));
      if (run !== g.run) return;
      g.data = data;
      const dir = L.dirOf(s.target);
      const font = page().fontStack(s.target);
      todo.forEach((p, i) => {
        const text = ((out[i] || [])[0] || '').trim();
        if (!text) return;
        const c = document.createElement('div');
        c.className = 'c';
        c.dir = dir;
        c.style.background = p.bg;
        c.style.color = p.fg;
        c.style.fontFamily = font;
        const span = document.createElement('span');
        span.textContent = text;
        span.style.textAlign = p.lines.length > 1 && p.align ? p.align : 'center';
        c.appendChild(span);
        c.title = p.text;
        g.cards.appendChild(c);
        g.items.push({ c, span, p });
      });
      g.fitKey = '';
      status(g, '');
      g.x.hidden = false;
      place();
    } catch (e) {
      if (run !== g.run) return;
      status(g, (e && e.message) || 'Could not read this picture', false, 5000);
    }
  }

  // Lay every group over its picture; refit text when the picture's size changed.
  function place() {
    if (!layer) return;
    if (hoverImg && !hoverBtn.hidden) placeHover();
    for (const g of groups.values()) {
      const img = g.img;
      if (!img.isConnected) { drop(img, false); continue; }
      const { box, draw } = drawnRect(img);
      const off = box.w < 4 || box.h < 4 || box.y > innerHeight || box.y + box.h < 0 || box.x > innerWidth || box.x + box.w < 0;
      g.el.hidden = off;
      Object.assign(g.el.style, { left: box.x + 'px', top: box.y + 'px', width: box.w + 'px', height: box.h + 'px' });
      const chipX = Math.max(4, Math.min(innerWidth - 40, box.x + 8)), chipY = Math.max(4, box.y + 8);
      Object.assign(g.chip.style, { left: chipX + 'px', top: chipY + 'px' });
      Object.assign(g.x.style, { left: Math.min(innerWidth - 30, box.x + box.w - 32) + 'px', top: chipY + 'px' });
      g.x.style.display = off ? 'none' : '';
      if (off || !g.data) continue;
      // Card coordinates are relative to the element's box.
      const space = g.data.space === 'image' ? { x: draw.x - box.x, y: draw.y - box.y, w: draw.w, h: draw.h } : { x: 0, y: 0, w: box.w, h: box.h };
      const key = Math.round(space.w) + 'x' + Math.round(space.h);
      for (const it of g.items) {
        const b = it.p.box;
        const pad = Math.max(2, it.p.lineHeight * space.h * 0.18);
        Object.assign(it.c.style, {
          left: (space.x + b.x * space.w - pad) + 'px',
          top: (space.y + b.y * space.h - pad) + 'px',
          width: (b.w * space.w + pad * 2) + 'px',
        });
      }
      if (key !== g.fitKey) { g.fitKey = key; fit(g, space); }
    }
  }

  // Start near the original letter size; shrink to fit the paragraph's box,
  // and only if that isn't enough, let the card grow downwards.
  function fit(g, space) {
    for (const it of g.items) {
      const b = it.p.box;
      const pad = Math.max(2, it.p.lineHeight * space.h * 0.18);
      const boxH = b.h * space.h + pad * 2;
      const lines = it.p.lines.length;
      const start = Math.max(9, it.p.lineHeight * space.h * 0.78);
      const min = Math.max(8, start * 0.58);
      const { c, span } = it;
      c.style.height = boxH + 'px';
      span.style.whiteSpace = lines === 1 ? 'nowrap' : 'normal';
      let fs = start;
      span.style.fontSize = fs + 'px';
      const over = () => span.scrollWidth > c.clientWidth - 5 || span.scrollHeight > c.clientHeight - 1;
      while (over() && fs > min) { fs *= 0.93; span.style.fontSize = fs + 'px'; }
      if (over()) {
        span.style.whiteSpace = 'normal';
        c.style.height = 'auto';
        c.style.minHeight = boxH + 'px';
      }
    }
  }

  function drop(img, dismissed) {
    const g = groups.get(img);
    if (!g) return;
    g.run++;
    clearTimeout(g.chipTimer);
    g.el.remove(); g.chip.remove(); g.x.remove();
    groups.delete(img);
    if (dismissed) img.__wtDismissed = true;
  }

  function dropAll() {
    for (const img of [...groups.keys()]) drop(img, false);
  }

  function want(img) {
    if (!usable(img, 20, 12)) return;
    img.__wtDismissed = false;
    render(img);
  }

  // ------------------------------------------------------------ hover button

  function placeHover() {
    const r = hoverImg.getBoundingClientRect();
    Object.assign(hoverBtn.style, {
      left: Math.max(4, Math.min(innerWidth - 150, r.right - 150)) + 'px',
      top: Math.max(4, Math.min(innerHeight - 34, r.top + 8)) + 'px',
    });
  }

  let lastMove = 0;
  document.addEventListener('mousemove', (e) => {
    const now = Date.now();
    if (now - lastMove < 120) return;
    lastMove = now;
    if (!page() || !page().isOn() || settings().autoImages || IMAGE_DOC) return;
    if (root && e.composedPath().includes(root)) return;
    const imgs = document.elementsFromPoint(e.clientX, e.clientY).filter((el) => el.localName === 'img');
    const img = imgs.find((i) => usable(i) && !groups.has(i));
    if (!img) {
      if (hoverBtn && !hoverBtn.hidden && hoverImg) {
        const r = hoverImg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) hoverBtn.hidden = true;
      }
      return;
    }
    ensureLayer();
    hoverImg = img;
    hoverBtn.hidden = false;
    placeHover();
  }, { passive: true, capture: true });

  // ------------------------------------------------------------ auto mode

  function onSeen(entries) {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const img = e.target;
      io.unobserve(img);
      if (!groups.has(img) && !img.__wtDismissed && usable(img, AUTO_MIN_W, AUTO_MIN_H)) render(img);
    }
  }

  function startAuto() {
    if (io) return;
    io = new IntersectionObserver(onSeen, { rootMargin: '200px 0px' });
    const scan = () => document.querySelectorAll('img').forEach((img) => {
      if (img.__wtSeen) return;
      img.__wtSeen = true;
      if (img.complete) io && io.observe(img);
      else img.addEventListener('load', () => io && io.observe(img), { once: true });
    });
    scan();
    startAuto.timer = setInterval(scan, 1500);
  }

  function stopAuto() {
    if (io) { io.disconnect(); io = null; }
    clearInterval(startAuto.timer);
    document.querySelectorAll('img').forEach((img) => { img.__wtSeen = false; });
  }

  // ------------------------------------------------------------ page hooks

  let remembered = [];
  function pageOn() {
    const again = remembered;
    remembered = [];
    for (const img of again) if (img.isConnected && !groups.has(img) && !img.__wtDismissed) want(img);
    if (IMAGE_DOC) {
      const img = document.querySelector('img');
      if (img && !groups.has(img)) {
        if (img.complete) want(img);
        else img.addEventListener('load', () => want(img), { once: true });
      }
    }
    if (settings().autoImages) startAuto();
  }

  // The page was switched off, or flipped to the original: take the cards away.
  function pageOff() {
    remembered = [...groups.keys()];
    stopAuto();
    dropAll();
    if (hoverBtn) hoverBtn.hidden = true;
  }

  function settingsChanged() {
    const on = page() && page().isOn();
    if (!settings().autoImages) stopAuto();
    else if (on) startAuto();
    for (const img of [...groups.keys()]) render(img);
  }

  function translateSrc(src) {
    const imgs = [...document.querySelectorAll('img')];
    const img = imgs.find((i) => i.currentSrc === src || i.src === src) ||
      imgs.find((i) => src && (i.currentSrc || i.src) && decodeURI(i.currentSrc || i.src) === decodeURI(src));
    if (img) want(img);
  }

  // Hold Alt (Option) to peek at the original picture.
  window.addEventListener('keydown', (e) => { if (e.key === 'Alt' && layer) layer.classList.add('peek'); }, true);
  window.addEventListener('keyup', (e) => { if (e.key === 'Alt' && layer) layer.classList.remove('peek'); }, true);
  window.addEventListener('blur', () => { if (layer) layer.classList.remove('peek'); });

  self.WT_IMAGES = { pageOn, pageOff, settingsChanged, translateSrc, want, langsFor };

  // content.js may already be running (always-translate sites start at once).
  if (page() && page().isOn()) pageOn();
})();
