// Web Translator: toolbar popup.
const L = self.WT_LANG;
const $ = (id) => document.getElementById(id);

// Opened outside the extension (a plain browser tab), the popup runs on a
// small stand-in so its look can be checked.
const HAS_CHROME = !!(self.chrome && chrome.storage && chrome.tabs);
const api = HAS_CHROME ? chrome : demoChrome();

const RESTRICTED = /^(chrome|edge|brave|opera|about|chrome-extension|devtools|view-source|chrome-search|chrome-untrusted):/i;
const STORE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i;

let tab = null;
let host = '';
let settings = { ...L.DEFAULTS };
let page = null; // state reported by the page
let blockedReason = '';

const MODE_NAMES = { replace: 'Replace text', overlay: 'Overlay' };

function fillSelects() {
  const src = $('source');
  const tgt = $('target');
  src.add(new Option('Auto-detect', 'auto'));
  for (const l of L.LANGUAGES) {
    const label = l.native && l.native !== l.name ? `${l.name} · ${l.native}` : l.name;
    src.add(new Option(label, l.code));
    tgt.add(new Option(label, l.code));
  }
}

async function save(patch) {
  Object.assign(settings, patch);
  await api.storage.sync.set(patch);
  render();
  checkDevice();
  setTimeout(refreshState, 250);
}

async function send(msg, frameId) {
  if (!tab || tab.id == null) return null;
  try {
    return await api.tabs.sendMessage(tab.id, msg, frameId == null ? undefined : { frameId });
  } catch {
    return null;
  }
}

async function inject() {
  try {
    await api.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['languages.js', 'content.js'] });
    return true;
  } catch {
    return false;
  }
}

async function refreshState(tryInject) {
  if (blockedReason) { render(); return; }
  let st = await send({ type: 'getState' }, 0);
  if (!st && tryInject === true && (await inject())) st = await send({ type: 'getState' }, 0);
  page = st;
  if (!st && tryInject === true) blockedReason = "This page can't be translated by an extension (for example a PDF, a local file or a browser page).";
  render();
}

async function setActive(on) {
  if (!page) await refreshState(true);
  await send({ type: 'setActive', on });
  await refreshState();
}

function render() {
  $('host').textContent = host || 'This page';

  // hero
  const hero = $('hero');
  const on = !!(page && page.active);
  $('toggle').checked = on;
  $('toggle').disabled = !!blockedReason;
  hero.classList.toggle('on', on && !page.showingOriginal);
  hero.classList.toggle('disabled', !!blockedReason);
  $('heroActions').hidden = !on;
  $('flip').textContent = page && page.showingOriginal ? 'Show translation' : 'Show original';

  const pair = `${L.langName(settings.source)} to ${L.langName(settings.target)}`;
  let title = 'Translate this page';
  let sub = `Off · ${pair}`;
  if (on && page.showingOriginal) {
    title = 'Showing the original';
    sub = 'Translation is paused on this page';
  } else if (on) {
    title = `Reading in ${L.langName(settings.target)}`;
    const modeName = MODE_NAMES[page.mode] || '';
    if (page.pending > 0) sub = `Translating… ${page.count} done`;
    else if (page.count > 0) sub = `${page.count} ${page.count === 1 ? 'line' : 'lines'} translated · ${modeName}`;
    else sub = `Nothing to translate yet · ${modeName}`;
  }
  $('heroTitle').textContent = title;
  $('heroSub').textContent = sub;

  // notices
  const notice = $('notice');
  if (blockedReason) {
    notice.textContent = blockedReason;
    notice.className = 'notice info';
    notice.hidden = false;
  } else if (page && page.error) {
    notice.textContent = page.error;
    notice.className = 'notice';
    notice.hidden = false;
  } else {
    notice.hidden = true;
  }

  // languages
  for (const b of document.querySelectorAll('.pair')) {
    b.classList.toggle('on', b.dataset.s === settings.source && b.dataset.t === settings.target);
  }
  $('source').value = settings.source;
  $('target').value = settings.target;

  // mode
  for (const b of $('mode').children) b.classList.toggle('on', b.dataset.v === settings.mode);
  const editor = page ? page.editor : L.isEditorHost(host);
  let hint;
  if (settings.mode === 'smart') {
    hint = editor
      ? `Uses <b>Overlay</b> on ${escapeHtml(host)}, so your design or document is never changed.`
      : 'Uses <b>Replace text</b> here. On editors like Canva it lays the translation over the page instead, so nothing gets saved into your design.';
  } else if (settings.mode === 'replace') {
    hint = 'Swaps the words in place, so the page reads as if it was written in your language. Hover a line to see the original.';
    if (editor) hint += ' <b>Canva and similar editors lock their design text against this, so use Smart or Overlay here.</b>';
  } else {
    hint = 'Lays the translation on cards over the original and never touches the page. Hold <b>Alt</b> to peek underneath.';
  }
  $('modeHint').innerHTML = hint;

  // engine
  for (const b of $('engine').children) b.classList.toggle('on', b.dataset.v === settings.engine);
  $('device').hidden = settings.engine !== 'device';

  // toggles
  const site = settings.sites && settings.sites[host];
  $('always').checked = !!(site && site.auto);
  $('always').disabled = !host || !!blockedReason;
  $('alwaysLabel').textContent = host ? `Always translate ${host}` : 'Always translate this site';
  $('hoverOriginal').checked = !!settings.hoverOriginal;
  $('selectionBubble').checked = !!settings.selectionBubble;
  $('showPill').checked = !!settings.showPill;
  $('autoImages').checked = !!settings.autoImages;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// ---- on-device model
const deviceCode = (c) => (c === 'zh-CN' ? 'zh' : c);
const withTimeout = (p, ms, msg) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);

function devicePair() {
  let sl = settings.source;
  if (sl === 'auto') {
    const guess = page && page.detected && page.detected !== 'AUTO' ? page.detected.toLowerCase() : 'ar';
    sl = L.BY_CODE[guess] ? guess : 'ar';
  }
  return { sl: deviceCode(sl), tl: deviceCode(settings.target) };
}

async function checkDevice() {
  if (settings.engine !== 'device') return;
  const hintEl = $('deviceHint');
  const dl = $('download');
  dl.hidden = true;
  if (!('Translator' in self)) {
    hintEl.innerHTML = "This Chrome doesn't offer on-device translation. Use <b>Online</b>.";
    return;
  }
  const { sl, tl } = devicePair();
  const names = `${L.langName(sl)} to ${L.langName(tl)}`;
  if (sl === tl) { hintEl.textContent = 'Pick two different languages.'; return; }
  hintEl.textContent = `Checking ${names} on this computer…`;
  try {
    const a = await withTimeout(self.Translator.availability({ sourceLanguage: sl, targetLanguage: tl }), 8000,
      "Chrome's on-device translator didn't respond. Use Online for now.");
    if (a === 'available') {
      hintEl.innerHTML = `<b>Ready.</b> ${names} runs on this computer, so the text never leaves it.`;
    } else if (a === 'unavailable') {
      hintEl.innerHTML = `Chrome can't do ${names} on-device. Use <b>Online</b> for this pair.`;
    } else {
      hintEl.innerHTML = `${names} needs a one-time download. It stays on this computer.`;
      dl.textContent = `Download ${L.shortCode(sl)} → ${L.shortCode(tl)} model`;
      dl.hidden = false;
    }
  } catch (e) {
    hintEl.textContent = e.message || String(e);
  }
}

async function downloadModel() {
  const { sl, tl } = devicePair();
  const dl = $('download');
  const prog = $('progress');
  dl.disabled = true;
  prog.hidden = false;
  try {
    await self.Translator.create({
      sourceLanguage: sl,
      targetLanguage: tl,
      monitor(m) {
        m.addEventListener('downloadprogress', (e) => { $('bar').style.width = Math.round(e.loaded * 100) + '%'; });
      },
    });
    $('bar').style.width = '100%';
    await send({ type: 'retry' });
  } catch (e) {
    $('deviceHint').textContent = `Download failed: ${e.message || e}`;
  }
  dl.disabled = false;
  setTimeout(() => { prog.hidden = true; checkDevice(); }, 600);
}

// ---- wiring
function wire() {
  $('toggle').addEventListener('change', (e) => setActive(e.target.checked));
  $('flip').addEventListener('click', async () => { await send({ type: 'flipOriginal' }); refreshState(); });

  for (const b of document.querySelectorAll('.pair')) {
    b.addEventListener('click', async () => {
      await save({ source: b.dataset.s, target: b.dataset.t });
      if (!page || !page.active) setActive(true);
    });
  }
  $('source').addEventListener('change', (e) => save({ source: e.target.value }));
  $('target').addEventListener('change', (e) => save({ target: e.target.value }));
  $('swap').addEventListener('click', () => {
    let from = settings.source;
    if (from === 'auto') {
      const d = page && page.detected && page.detected !== 'AUTO' ? page.detected.toLowerCase() : null;
      from = d && L.BY_CODE[d] ? d : settings.target === 'en' ? 'ar' : 'en';
    }
    if (from === settings.target) from = settings.target === 'en' ? 'ar' : 'en';
    save({ source: settings.target, target: from });
  });

  for (const b of $('mode').children) b.addEventListener('click', () => save({ mode: b.dataset.v }));
  for (const b of $('engine').children) b.addEventListener('click', () => save({ engine: b.dataset.v }));
  $('download').addEventListener('click', downloadModel);

  $('always').addEventListener('change', async (e) => {
    const sites = { ...(settings.sites || {}) };
    if (e.target.checked) sites[host] = { auto: true };
    else delete sites[host];
    await save({ sites });
    if (e.target.checked && (!page || !page.active)) setActive(true);
  });
  for (const id of ['hoverOriginal', 'selectionBubble', 'showPill', 'autoImages']) {
    $(id).addEventListener('change', (e) => save({ [id]: e.target.checked }));
  }
  $('clearCache').addEventListener('click', async (e) => {
    await api.runtime.sendMessage({ type: 'clearCache' });
    e.target.textContent = 'Cleared';
    setTimeout(() => { e.target.textContent = 'Clear saved translations'; }, 1400);
  });
  $('openShortcuts').addEventListener('click', () => api.tabs.create({ url: 'chrome://extensions/shortcuts' }));
}

async function init() {
  fillSelects();
  settings = { ...L.DEFAULTS, ...(await api.storage.sync.get(L.DEFAULTS)) };
  [tab] = await api.tabs.query({ active: true, currentWindow: true });
  const url = (tab && tab.url) || '';
  try { host = new URL(url).hostname; } catch { host = ''; }
  if (!url || RESTRICTED.test(url) || STORE.test(url)) {
    blockedReason = "Chrome doesn't let extensions change this page. Open a normal website or Canva and try again.";
  }
  wire();
  render();
  await refreshState(true);
  checkDevice();
  setInterval(refreshState, 800);
}

init();

// ---- stand-in for previewing the popup outside Chrome
function demoChrome() {
  const store = { ...L.DEFAULTS };
  const demo = { active: true, showingOriginal: false, mode: 'overlay', editor: true, pending: 0, count: 23, detected: 'AR', error: '' };
  return {
    storage: { sync: { get: async () => ({ ...store }), set: async (p) => Object.assign(store, p) } },
    tabs: {
      query: async () => [{ id: 1, url: 'https://www.canva.com/design/demo/edit' }],
      sendMessage: async (id, msg) => {
        if (msg.type === 'setActive') demo.active = msg.on;
        if (msg.type === 'flipOriginal') demo.showingOriginal = !demo.showingOriginal;
        return { ok: true, ...demo };
      },
      create: () => {},
    },
    scripting: { executeScript: async () => true },
    runtime: { sendMessage: async () => ({ ok: true }) },
  };
}
