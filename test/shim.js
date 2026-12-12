// Test harness only: a small stand-in for Chrome's extension APIs so the real
// background.js and content.js can run together inside an ordinary page.
// Load order: shim.js, languages.js, __shim.setRole('bg'), background.js,
// __shim.setRole('content'), content.js.
(() => {
  const listeners = { bg: [], content: [] };
  let role = 'bg';
  const stores = { sync: {}, local: {} };
  const changeListeners = [];
  const ev = (arr) => ({ addListener: (fn) => arr.push(fn) });
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

  function area(name) {
    const store = stores[name];
    return {
      async get(keys) {
        if (keys == null) return clone(store);
        if (typeof keys === 'string') keys = [keys];
        const out = {};
        if (Array.isArray(keys)) { for (const k of keys) if (k in store) out[k] = clone(store[k]); return out; }
        for (const [k, v] of Object.entries(keys)) out[k] = k in store ? clone(store[k]) : clone(v);
        return out;
      },
      async set(obj) {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) { changes[k] = { oldValue: store[k], newValue: clone(v) }; store[k] = clone(v); }
        setTimeout(() => changeListeners.forEach((l) => l(changes, name)));
      },
      async remove(k) { delete store[k]; },
    };
  }

  function dispatch(arr, msg, sender) {
    return new Promise((resolve) => {
      let done = false;
      const respond = (r) => { if (!done) { done = true; resolve(clone(r)); } };
      let isAsync = false;
      for (const l of arr) if (l(clone(msg), sender, respond) === true) isAsync = true;
      if (!isAsync) setTimeout(() => respond(undefined), 0);
    });
  }

  self.chrome = {
    runtime: {
      onMessage: { addListener(fn) { listeners[role].push(fn); } },
      onInstalled: ev([]),
      onStartup: ev([]),
      sendMessage: (msg) => dispatch(listeners.bg, msg, { tab: { id: 1, windowId: 1 }, frameId: 0 }),
    },
    storage: { sync: area('sync'), local: area('local'), onChanged: ev(changeListeners) },
    tabs: {
      sendMessage: (id, msg) => dispatch(listeners.content, msg, {}),
      query: async () => [{ id: 1, windowId: 1, active: true }],
      // Stand-in for a screenshot of the tab: every element's background colour
      // painted in page order (no rounded corners), plus dark "letters".
      captureVisibleTab: async () => {
        const dpr = self.devicePixelRatio || 1;
        const c = document.createElement('canvas');
        c.width = Math.round(innerWidth * dpr); c.height = Math.round(innerHeight * dpr);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        for (const el of document.querySelectorAll('body, body *')) {
          if (el.localName === 'wt-root' || el.closest('wt-root')) continue;
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.backgroundColor === 'rgba(0, 0, 0, 0)') continue;
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          ctx.fillStyle = cs.backgroundColor;
          ctx.fillRect(r.left * dpr, r.top * dpr, r.width * dpr, r.height * dpr);
        }
        // Text: each visible line as a block in its colour (Canva's hidden
        // screen-reader copy is clipped away in reality, so it is skipped).
        const rng = document.createRange();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const el = n.parentElement;
          if (!n.nodeValue.trim() || !el || el.closest('wt-root, [role="application"], script, style')) continue;
          if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
          ctx.fillStyle = getComputedStyle(el).color;
          rng.selectNodeContents(n);
          for (const r of rng.getClientRects()) ctx.fillRect(r.left * dpr, (r.top + r.height * 0.2) * dpr, r.width * dpr, r.height * 0.6 * dpr);
        }
        ctx.fillStyle = '#3a3d2c';
        for (let i = 0; i < 60; i++) ctx.fillRect(Math.random() * c.width, Math.random() * c.height, 2 * dpr, 2 * dpr);
        self.__captures = (self.__captures || 0) + 1;
        return c.toDataURL('image/png');
      },
    },
    action: {
      setBadgeText: async (o) => { self.__badge = o.text; },
      setBadgeBackgroundColor: async () => {},
      setBadgeTextColor: async () => {},
    },
    contextMenus: { removeAll: async () => {}, create(item, cb) { if (cb) cb(); }, onClicked: ev([]) },
    commands: { onCommand: ev([]) },
    scripting: { executeScript: async () => {} },
  };
  self.importScripts = () => {};
  self.__shim = {
    setRole(r) { role = r; },
    send: (msg) => self.chrome.tabs.sendMessage(1, msg),
    set: (patch) => self.chrome.storage.sync.set(patch),
    stores,
  };
})();
