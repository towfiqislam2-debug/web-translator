// Web Translator: background service worker.
// Runs the online engine (Google Translate), keeps a translation cache,
// and wires the toolbar badge, keyboard shortcuts and right-click menu.
importScripts('languages.js');

const { DEFAULTS, langName } = self.WT_LANG;
const GT_URL = 'https://translate.googleapis.com/translate_a/t';

// ---------- settings ----------
async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.sync.get(null);
  const missing = {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in stored)) missing[k] = v;
  if (Object.keys(missing).length) await chrome.storage.sync.set(missing);
  buildMenus();
});

chrome.runtime.onStartup.addListener(buildMenus);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.target) buildMenus();
});

// ---------- cache ----------
const CACHE_KEY = 'wtCache';
const CACHE_MAX = 6000;
let cache = null;
let cacheDirty = false;
let cacheTimer = null;

async function loadCache() {
  if (cache) return cache;
  const data = await chrome.storage.local.get(CACHE_KEY);
  cache = new Map(Object.entries(data[CACHE_KEY] || {}));
  return cache;
}

function saveCacheSoon() {
  cacheDirty = true;
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(async () => {
    if (!cacheDirty || !cache) return;
    cacheDirty = false;
    // Keep the newest entries (Map keeps insertion order).
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    await chrome.storage.local.set({ [CACHE_KEY]: Object.fromEntries(cache) });
  }, 1500);
}

function cacheKey(sl, tl, group) {
  return sl + '|' + tl + '|' + group.join('␞');
}

// ---------- Google engine ----------
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
function decodeHtml(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

// A group is the text pieces of one paragraph, in order. Sending them
// together, tagged, keeps the sentence whole for the translator while still
// letting each piece land back in its own place on the page.
function groupToQuery(group) {
  if (group.length === 1) return escapeHtml(group[0]);
  return group.map((t, i) => `<a i=${i}>${escapeHtml(t)}</a>`).join('');
}

// Google sometimes moves words outside the markers ("<a i=2>sales</a> education").
// Those words belong to the piece just before them, so nothing gets lost.
function parseGroup(raw, group) {
  if (group.length === 1) return [decodeHtml(raw.replace(/<[^>]+>/g, '')).trim()];
  const out = new Array(group.length).fill('');
  const add = (i, html) => {
    const piece = decodeHtml(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    if (!piece) return;
    if (!out[i]) out[i] = piece;
    else out[i] += /^[.,;:!?%)\]}»،؛؟।]/.test(piece) ? piece : ' ' + piece;
  };
  const re = /<a i=(\d+)>([\s\S]*?)<\/a>/g;
  let m;
  let last = 0;
  let prev = -1;
  let lead = '';
  while ((m = re.exec(raw))) {
    const i = Number(m[1]);
    const between = raw.slice(last, m.index);
    last = re.lastIndex;
    if (!(i >= 0 && i < out.length)) { lead += between + m[2]; continue; }
    if (prev >= 0) add(prev, between);
    else lead += between;
    if (lead) { add(i, lead); lead = ''; }
    add(i, m[2]);
    prev = i;
  }
  const tail = lead + raw.slice(last);
  add(prev >= 0 ? prev : 0, tail);
  return out;
}

async function googleRequest(queries, sl, tl, format) {
  const url = `${GT_URL}?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(tl)}` +
    (format === 'html' ? '&format=html' : '');
  const body = new URLSearchParams();
  for (const q of queries) body.append('q', q);
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body,
      });
      if (res.status === 429) throw new Error('Google is rate-limiting requests. Wait a minute and try again.');
      if (!res.ok) throw new Error(`Translation service answered ${res.status}`);
      const data = await res.json();
      // With sl=auto each item is [text, detectedLang]; otherwise a string.
      const items = Array.isArray(data) ? data : [data];
      return items.map((it) => (Array.isArray(it) ? { text: String(it[0] ?? ''), lang: it[1] } : { text: String(it ?? ''), lang: sl }));
    } catch (e) {
      lastErr = e;
      if (/rate-limiting/.test(e.message)) break;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastErr || new Error('Translation failed');
}

// Google drops separators such as " | " when a line mixes Arabic and
// English ("الهيكلة البيعية | PRODUCT ARCHITECTURE" came back without its "|").
// Translate the parts on either side and put the separator back.
const SEP_RE = /(\s+[|•·]\s+)/;
function explode(group) {
  const flat = [];
  const plan = group.map((t) => t.split(SEP_RE).map((part, i) => {
    if (i % 2 === 1) return { sep: part.trim() };
    if (!part.trim()) return null;
    flat.push(part);
    return { idx: flat.length - 1 };
  }).filter(Boolean));
  return { flat, plan };
}
function implode(plan, parts) {
  return plan.map((entry) => entry
    .map((e) => (e.sep ? e.sep : (parts[e.idx] || '').trim()))
    .filter(Boolean)
    .join(' '));
}

// Split into requests of a sensible size, run a few at a time.
async function translateGroups(groups, sl, tl) {
  await loadCache();
  const results = new Array(groups.length);
  const detected = {};
  const todo = [];
  groups.forEach((g, i) => {
    const hit = cache.get(cacheKey(sl, tl, g));
    if (hit) results[i] = hit;
    else todo.push(i);
  });

  const batches = [];
  let cur = [];
  let len = 0;
  for (const i of todo) {
    const ex = explode(groups[i]);
    if (!ex.flat.length) { results[i] = groups[i].map((t) => t.trim()); continue; }
    const q = groupToQuery(ex.flat);
    if (cur.length && (len + q.length > 4500 || cur.length >= 60)) { batches.push(cur); cur = []; len = 0; }
    cur.push({ i, q, ex });
    len += q.length;
  }
  if (cur.length) batches.push(cur);

  let next = 0;
  async function worker() {
    while (next < batches.length) {
      const batch = batches[next++];
      const answers = await googleRequest(batch.map((b) => b.q), sl, tl, 'html');
      batch.forEach((b, k) => {
        const a = answers[k] || { text: '' };
        const parsed = implode(b.ex.plan, parseGroup(a.text, b.ex.flat));
        results[b.i] = parsed;
        if (a.lang) detected[a.lang] = (detected[a.lang] || 0) + 1;
        cache.set(cacheKey(sl, tl, groups[b.i]), parsed);
      });
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  if (todo.length) saveCacheSoon();
  return { results, detected };
}

async function translateText(text, sl, tl) {
  const [a] = await googleRequest([text], sl, tl, 'text');
  return { text: a ? a.text : '', lang: a ? a.lang : sl };
}

// ---------- messages ----------
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.target === 'offscreen') return false; // for the OCR page, not us
  (async () => {
    try {
      if (msg.type === 'translateGroups') {
        sendResponse({ ok: true, ...(await translateGroups(msg.groups, msg.sl, msg.tl)) });
      } else if (msg.type === 'translateText') {
        sendResponse({ ok: true, ...(await translateText(msg.text, msg.sl, msg.tl)) });
      } else if (msg.type === 'badge') {
        const tabId = sender.tab && sender.tab.id;
        if (tabId != null && sender.frameId === 0) {
          await chrome.action.setBadgeText({ tabId, text: msg.active ? msg.label : '' });
          await chrome.action.setBadgeBackgroundColor({ tabId, color: '#0277B6' });
          if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId, color: '#FFFFFF' });
        }
        sendResponse({ ok: true });
      } else if (msg.type === 'ocrImage') {
        sendResponse(await ocrImage(sender, msg));
      } else if (msg.type === 'sampleColors') {
        sendResponse({ ok: true, cards: await sampleColors(sender, msg) });
      } else if (msg.type === 'broadcast') {
        // The on-page pill lives in the top frame; its buttons apply to every frame.
        const tabId = sender.tab && sender.tab.id;
        if (tabId != null) await chrome.tabs.sendMessage(tabId, msg.payload).catch(() => {});
        sendResponse({ ok: true });
      } else if (msg.type === 'clearCache') {
        cache = new Map();
        await chrome.storage.local.remove(CACHE_KEY);
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: 'unknown message' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: e.message || String(e) });
    }
  })();
  return true;
});

// ---------- the page around a text box ----------
// Takes a picture of the visible tab (Chrome allows two a second). For each
// card: the colour most points around it share (null when they disagree, as
// over a photo or gradient), and for each line how far that colour runs to
// its left and right before something else (a photo, a line, other text).
async function sampleColors(sender, msg) {
  const tab = sender.tab;
  if (!tab || sender.frameId !== 0) throw new Error('not visible');
  const [shown] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (!shown || shown.id !== tab.id) throw new Error('not visible');
  const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const canvas = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  const W = bmp.width, H = bmp.height;
  const data = ctx.getImageData(0, 0, W, H).data; // read once, then look pixels up directly
  const sx = W / msg.vw;
  const sy = H / msg.vh;
  const at = (X, Y) => {
    const i = (Math.min(H - 1, Math.max(0, Y)) * W + Math.min(W - 1, Math.max(0, X))) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
  const pixel = (x, y) => at(Math.round(x * sx), Math.round(y * sy));
  const near = (a, c) => Math.abs(a[0] - c.r) + Math.abs(a[1] - c.g) + Math.abs(a[2] - c.b) <= 12;
  return msg.cards.map((card) => {
    const color = dominantColor(card.ring.map(([x, y]) => pixel(x, y)));
    const free = card.paras.map((p) => {
      if (!color || !p.ys.length) return { l: 0, r: 0 };
      const rows = p.ys.map((y) => Math.round(y * sy));
      // Walk outward one screen pixel at a time, so even a hairline stops it.
      const walk = (span, dir) => {
        if (!span) return 0;
        const X0 = Math.round(span[0] * sx);
        const X1 = Math.round(span[1] * sx);
        let X = X0;
        for (; dir < 0 ? X >= X1 : X <= X1; X += dir) {
          if (!rows.every((Y) => near(at(X, Y), color))) break;
        }
        return Math.abs(X - X0) / sx; // back to page pixels
      };
      return { l: walk(p.l, -1), r: walk(p.r, 1) };
    });
    return { color, free };
  });
}

function dominantColor(px) {
  let best = null;
  let bestN = 0;
  for (const a of px) {
    let n = 0, r = 0, g = 0, b = 0;
    for (const c of px) {
      if (Math.abs(a[0] - c[0]) + Math.abs(a[1] - c[1]) + Math.abs(a[2] - c[2]) <= 24) {
        n++; r += c[0]; g += c[1]; b += c[2];
      }
    }
    if (n > bestN) { bestN = n; best = { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n) }; }
  }
  return best && bestN >= px.length * 0.5 ? best : null;
}

// ---------- text in pictures ----------
// The reading happens in a hidden offscreen page (service workers can't run
// Tesseract's web worker). It loads the picture itself; when the site won't
// hand the file over, we use a screenshot of the picture as it shows on screen.
let offscreenOpening = null;
async function ensureOffscreen() {
  if (chrome.offscreen.hasDocument && (await chrome.offscreen.hasDocument())) return;
  if (!offscreenOpening) {
    offscreenOpening = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Reads the text inside pictures on this computer.',
    }).catch((e) => { if (!/single offscreen/i.test(e.message || '')) throw e; })
      .finally(() => { offscreenOpening = null; });
  }
  await offscreenOpening;
}

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || 'image/png'};base64,${btoa(bin)}`;
}

async function screenshotOf(sender, rect) {
  const tab = sender.tab;
  if (!tab || !rect) throw new Error('not visible');
  const [shown] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  if (!shown || shown.id !== tab.id) throw new Error('not visible');
  const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const bmp = await createImageBitmap(await (await fetch(url)).blob());
  const s = bmp.width / rect.vw;
  const x = Math.max(0, Math.round(rect.x * s)), y = Math.max(0, Math.round(rect.y * s));
  const w = Math.min(bmp.width - x, Math.round(rect.w * s)), h = Math.min(bmp.height - y, Math.round(rect.h * s));
  if (w < 8 || h < 8) throw new Error('The picture is off screen');
  const canvas = new OffscreenCanvas(w, h);
  canvas.getContext('2d').drawImage(bmp, x, y, w, h, 0, 0, w, h);
  return blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
}

async function askOffscreen(url, langs) {
  await ensureOffscreen();
  const res = await chrome.runtime.sendMessage({ target: 'offscreen', type: 'ocr', url, langs });
  if (!res || !res.ok) throw new Error((res && res.error) || 'Could not read the picture');
  return res.result;
}

async function ocrImage(sender, msg) {
  let first = null;
  if (msg.src && !/^blob:/.test(msg.src)) {
    try {
      return { ok: true, result: await askOffscreen(msg.src, msg.langs), from: 'file' };
    } catch (e) { first = e; }
  }
  if (msg.dataUrl) {
    try { return { ok: true, result: await askOffscreen(msg.dataUrl, msg.langs), from: 'file' }; } catch (e) { first = first || e; }
  }
  try {
    const shot = await screenshotOf(sender, msg.rect);
    return { ok: true, result: await askOffscreen(shot, msg.langs), from: 'screen' };
  } catch (e) {
    return { ok: false, error: (first && first.message) || e.message || String(e) };
  }
}

// ---------- toggling a tab ----------
async function ensureInjected(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'ping' }, { frameId: 0 });
    return true;
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['languages.js', 'content.js', 'images.js'] });
      return true;
    } catch {
      return false;
    }
  }
}

async function toggleTab(tabId) {
  if (!(await ensureInjected(tabId))) return;
  let active = false;
  try {
    const st = await chrome.tabs.sendMessage(tabId, { type: 'getState' }, { frameId: 0 });
    active = !!(st && st.active);
  } catch {}
  chrome.tabs.sendMessage(tabId, { type: 'setActive', on: !active }).catch(() => {});
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!t || t.id == null) return;
  if (command === 'toggle-translation') toggleTab(t.id);
  if (command === 'show-original') chrome.tabs.sendMessage(t.id, { type: 'flipOriginal' }).catch(() => {});
});

// ---------- right-click menu ----------
// Install, startup and a language change can all ask for the menu at the
// same moment; run the rebuilds one after another so items are never made twice.
let menuChain = Promise.resolve();
function buildMenus() {
  menuChain = menuChain.then(rebuildMenus, rebuildMenus);
  return menuChain;
}

async function rebuildMenus() {
  const { target } = await getSettings();
  await chrome.contextMenus.removeAll();
  const make = (item) => new Promise((resolve) => {
    chrome.contextMenus.create(item, () => { void chrome.runtime.lastError; resolve(); });
  });
  await make({ id: 'wt-selection', title: `Translate “%s” to ${langName(target)}`, contexts: ['selection'] });
  await make({ id: 'wt-page', title: 'Translate this page on / off', contexts: ['page'] });
  await make({ id: 'wt-image', title: `Translate text in this picture to ${langName(target)}`, contexts: ['image'] });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab || tab.id == null) return;
  if (info.menuItemId === 'wt-page') toggleTab(tab.id);
  if (info.menuItemId === 'wt-image') {
    if (!(await ensureInjected(tab.id))) return;
    chrome.tabs.sendMessage(tab.id, { type: 'translateImage', src: info.srcUrl }, { frameId: info.frameId || 0 }).catch(() => {});
  }
  if (info.menuItemId === 'wt-selection') {
    if (!(await ensureInjected(tab.id))) return;
    chrome.tabs.sendMessage(tab.id, { type: 'translateSelection', text: info.selectionText }, { frameId: info.frameId || 0 }).catch(() => {});
  }
});
