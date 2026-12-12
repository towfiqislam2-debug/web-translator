// Reads the text inside a picture with Tesseract (runs on this computer, the
// picture never leaves it). Used by offscreen.html in the extension, and by
// the test pages directly. Needs vendor/tesseract/tesseract.min.js first.
//
// WT_OCR.read(imageUrl, langs, baseUrl) resolves to
//   { width, height, paras: [{ text, box, lines: [box], lineHeight, align, bg, fg }] }
// where boxes are { x, y, w, h } in the picture's own pixels.
(() => {
  const workers = new Map(); // 'ara+eng' -> Promise<Tesseract worker>
  const MIN_CONF = 45;

  function workerFor(langs, base) {
    if (!workers.has(langs)) {
      const p = Tesseract.createWorker(langs.split('+'), 1, {
        workerPath: base + 'vendor/tesseract/worker.min.js',
        corePath: base + 'vendor/tesseract-core',
        langPath: base + 'vendor/lang',
        workerBlobURL: false,
        gzip: true,
        cacheMethod: 'none',
      });
      // Sparse text mode finds scattered words (posters, buttons, labels) that
      // the page-layout mode skips; we group the lines into paragraphs ourselves.
      p.then((w) => w.setParameters({ tessedit_pageseg_mode: '11' }));
      p.catch(() => workers.delete(langs));
      workers.set(langs, p);
    }
    return workers.get(langs);
  }

  async function loadBitmap(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error('Could not load the picture');
    const blob = await res.blob();
    return createImageBitmap(blob);
  }

  // Tesseract reads screen-sized pictures best as they are; enlarging them
  // blurs the letters. Only tiny pictures grow, and huge ones shrink for speed.
  function scaleFor(w, h) {
    const long = Math.max(w, h);
    if (long < 600) return Math.min(2, 900 / long);
    if (long > 3000) return 3000 / long;
    return 1;
  }

  // Lines that sit under each other, at about the same size and lined up,
  // belong to one paragraph and are translated together.
  function groupLines(lines) {
    const paras = [];
    const sorted = [...lines].sort((a, c) => a.bbox.y0 - c.bbox.y0);
    for (const ln of sorted) {
      const h = ln.bbox.y1 - ln.bbox.y0;
      const home = paras.find((p) => {
        const last = p[p.length - 1].bbox;
        const lh = last.y1 - last.y0;
        if (h / lh > 1.35 || lh / h > 1.35) return false;
        const gap = ln.bbox.y0 - last.y1;
        if (gap < -0.3 * lh || gap > 0.95 * Math.max(h, lh)) return false;
        const overlap = Math.min(last.x1, ln.bbox.x1) - Math.max(last.x0, ln.bbox.x0);
        const shorter = Math.min(last.x1 - last.x0, ln.bbox.x1 - ln.bbox.x0);
        const near = (a, c) => Math.abs(a - c) < 0.8 * lh;
        return overlap > 0.4 * shorter || near(last.x0, ln.bbox.x0) || near(last.x1, ln.bbox.x1) ||
          near((last.x0 + last.x1) / 2, (ln.bbox.x0 + ln.bbox.x1) / 2);
      });
      if (home) home.push(ln);
      else paras.push([ln]);
    }
    return paras;
  }

  const boxOf = (b, s) => ({ x: b.x0 / s, y: b.y0 / s, w: (b.x1 - b.x0) / s, h: (b.y1 - b.y0) / s });

  // Page colour behind a paragraph: the most common colour on a ring just
  // outside its box. Text colour: the pixels inside that differ most from it.
  function colorsFor(px, W, H, b) {
    const pad = 3;
    const x0 = Math.max(0, Math.floor(b.x0) - pad), y0 = Math.max(0, Math.floor(b.y0) - pad);
    const x1 = Math.min(W - 1, Math.ceil(b.x1) + pad), y1 = Math.min(H - 1, Math.ceil(b.y1) + pad);
    const at = (x, y) => { const i = (y * W + x) * 4; return [px[i], px[i + 1], px[i + 2]]; };
    const ring = [];
    const stepX = Math.max(1, Math.floor((x1 - x0) / 80)), stepY = Math.max(1, Math.floor((y1 - y0) / 30));
    for (let x = x0; x <= x1; x += stepX) { ring.push(at(x, y0), at(x, y1)); }
    for (let y = y0; y <= y1; y += stepY) { ring.push(at(x0, y), at(x1, y)); }
    const buckets = new Map();
    for (const c of ring) {
      const k = (c[0] >> 4) + ',' + (c[1] >> 4) + ',' + (c[2] >> 4);
      const e = buckets.get(k) || { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += c[0]; e.g += c[1]; e.b += c[2];
      buckets.set(k, e);
    }
    let best = null;
    for (const e of buckets.values()) if (!best || e.n > best.n) best = e;
    const bg = best ? [best.r / best.n, best.g / best.n, best.b / best.n] : [255, 255, 255];
    const dist = (c) => Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]);
    const inside = [];
    const sx = Math.max(1, Math.floor((b.x1 - b.x0) / 60)), sy = Math.max(1, Math.floor((b.y1 - b.y0) / 20));
    for (let y = Math.floor(b.y0); y < b.y1; y += sy) for (let x = Math.floor(b.x0); x < b.x1; x += sx) inside.push(at(x, y));
    inside.sort((a, c) => dist(c) - dist(a));
    const top = inside.slice(0, Math.max(1, Math.floor(inside.length * 0.08)));
    let fg = top.reduce((s, c) => [s[0] + c[0], s[1] + c[1], s[2] + c[2]], [0, 0, 0]).map((v) => v / top.length);
    const lum = (c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
    if (!top.length || Math.abs(lum(fg) - lum(bg)) < 0.25) fg = lum(bg) > 0.55 ? [20, 20, 20] : [250, 250, 250];
    const css = (c) => `rgb(${c.map((v) => Math.round(v)).join(',')})`;
    // How flat is the ring? A busy photo behind the text needs a solid card.
    const spread = ring.reduce((s, c) => s + Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]), 0) / (ring.length || 1);
    return { bg: css(bg), fg: css(fg), busy: spread > 60 };
  }

  // Which edge do the lines share? Arabic paragraphs usually line up on the right.
  function alignOf(lines) {
    if (lines.length < 2) return null;
    const spread = (vals) => Math.max(...vals) - Math.min(...vals);
    const l = spread(lines.map((b) => b.x0)), r = spread(lines.map((b) => b.x1));
    const c = spread(lines.map((b) => (b.x0 + b.x1) / 2));
    const m = Math.min(l, r, c);
    return m === c ? 'center' : m === r ? 'right' : 'left';
  }

  const HAS_LETTER = /\p{L}/u;

  async function read(url, langs, base) {
    const bmp = await loadBitmap(url);
    const s = scaleFor(bmp.width, bmp.height);
    const W = Math.round(bmp.width * s), H = Math.round(bmp.height * s);
    const canvas = new OffscreenCanvas(W, H);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(bmp, 0, 0, W, H);
    const px = ctx.getImageData(0, 0, W, H).data; // true colours, for the cards
    // A grey, higher-contrast copy reads better (light text on dark too).
    const ocrCanvas = new OffscreenCanvas(W, H);
    const octx = ocrCanvas.getContext('2d');
    octx.filter = 'grayscale(1) contrast(1.6)';
    octx.drawImage(canvas, 0, 0);
    const blob = await ocrCanvas.convertToBlob({ type: 'image/png' });
    const worker = await workerFor(langs, base);
    const { data } = await worker.recognize(blob, {}, { blocks: true, text: false });

    const found = [];
    for (const block of data.blocks || []) {
      for (const para of block.paragraphs || []) {
        for (const ln of para.lines || []) {
          const good = (ln.words || []).filter((w) => w.confidence >= MIN_CONF && HAS_LETTER.test(w.text));
          if (!good.length || ln.confidence < MIN_CONF + 10) continue;
          const text = ln.text.replace(/\s+/g, ' ').trim();
          if (text.replace(/[^\p{L}]/gu, '').length < 2) continue;
          found.push({ ...ln, text });
        }
      }
    }
    const paras = [];
    {
      for (const lines of groupLines(found)) {
        const text = lines.map((ln) => ln.text).join(' ').trim();
        if (!text || !HAS_LETTER.test(text) || text.replace(/\s/g, '').length < 2) continue;
        const b = {
          x0: Math.min(...lines.map((ln) => ln.bbox.x0)), y0: Math.min(...lines.map((ln) => ln.bbox.y0)),
          x1: Math.max(...lines.map((ln) => ln.bbox.x1)), y1: Math.max(...lines.map((ln) => ln.bbox.y1)),
        };
        const heights = lines.map((ln) => ln.bbox.y1 - ln.bbox.y0).sort((a, c) => a - c);
        paras.push({
          text,
          box: boxOf(b, s),
          lines: lines.map((ln) => boxOf(ln.bbox, s)),
          lineHeight: heights[Math.floor(heights.length / 2)] / s,
          align: alignOf(lines.map((ln) => ln.bbox)),
          ...colorsFor(px, W, H, b),
        });
      }
    }
    return { width: bmp.width, height: bmp.height, paras };
  }

  self.WT_OCR = { read };
})();
