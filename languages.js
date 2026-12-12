// Shared by the content script, the popup and the background worker.
// `script` is the writing system, used to decide which text on a page
// still needs translating (Arabic letters with target English, and so on).
(function (root) {
  const LANGUAGES = [
    { code: 'en', name: 'English', native: 'English', script: 'latin', dir: 'ltr' },
    { code: 'bn', name: 'Bangla', native: 'বাংলা', script: 'bengali', dir: 'ltr' },
    { code: 'ar', name: 'Arabic', native: 'العربية', script: 'arabic', dir: 'rtl' },
    { code: 'hi', name: 'Hindi', native: 'हिन्दी', script: 'devanagari', dir: 'ltr' },
    { code: 'ur', name: 'Urdu', native: 'اردو', script: 'arabic', dir: 'rtl' },
    { code: 'fa', name: 'Persian', native: 'فارسی', script: 'arabic', dir: 'rtl' },
    { code: 'tr', name: 'Turkish', native: 'Türkçe', script: 'latin', dir: 'ltr' },
    { code: 'fr', name: 'French', native: 'Français', script: 'latin', dir: 'ltr' },
    { code: 'es', name: 'Spanish', native: 'Español', script: 'latin', dir: 'ltr' },
    { code: 'de', name: 'German', native: 'Deutsch', script: 'latin', dir: 'ltr' },
    { code: 'it', name: 'Italian', native: 'Italiano', script: 'latin', dir: 'ltr' },
    { code: 'pt', name: 'Portuguese', native: 'Português', script: 'latin', dir: 'ltr' },
    { code: 'id', name: 'Indonesian', native: 'Bahasa Indonesia', script: 'latin', dir: 'ltr' },
    { code: 'ms', name: 'Malay', native: 'Bahasa Melayu', script: 'latin', dir: 'ltr' },
    { code: 'ru', name: 'Russian', native: 'Русский', script: 'cyrillic', dir: 'ltr' },
    { code: 'zh-CN', name: 'Chinese', native: '中文', script: 'han', dir: 'ltr' },
    { code: 'ja', name: 'Japanese', native: '日本語', script: 'japanese', dir: 'ltr' },
    { code: 'ko', name: 'Korean', native: '한국어', script: 'hangul', dir: 'ltr' },
  ];

  const BY_CODE = Object.fromEntries(LANGUAGES.map((l) => [l.code, l]));

  // Letter ranges for each writing system.
  const SCRIPT_RANGES = {
    arabic: /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/g,
    bengali: /[ঀ-৿]/g,
    devanagari: /[ऀ-ॿ]/g,
    cyrillic: /[Ѐ-ӿ]/g,
    hebrew: /[֐-׿]/g,
    thai: /[฀-๿]/g,
    greek: /[Ͱ-Ͽ]/g,
    japanese: /[぀-ヿ]/g,
    hangul: /[가-힯ᄀ-ᇿ]/g,
    han: /[一-鿿㐀-䶿]/g,
    latin: /[A-Za-zÀ-ɏ]/g,
  };

  // Which language a script most likely is, for the on-device engine
  // (it needs an explicit source language).
  const SCRIPT_TO_LANG = {
    arabic: 'ar', bengali: 'bn', devanagari: 'hi', cyrillic: 'ru', hebrew: 'he',
    thai: 'th', greek: 'el', japanese: 'ja', hangul: 'ko', han: 'zh', latin: 'en',
  };

  const HAS_LETTER = /\p{L}/u;

  function detectScript(text) {
    let best = null;
    let bestCount = 0;
    for (const [script, re] of Object.entries(SCRIPT_RANGES)) {
      re.lastIndex = 0;
      const m = text.match(re);
      const n = m ? m.length : 0;
      if (n > bestCount) { best = script; bestCount = n; }
    }
    // Japanese text mixes kana with Han characters.
    if (best === 'han') {
      SCRIPT_RANGES.japanese.lastIndex = 0;
      if (SCRIPT_RANGES.japanese.test(text)) best = 'japanese';
    }
    return best;
  }

  function scriptOf(code) {
    const l = BY_CODE[code];
    if (l) return l.script;
    return SCRIPT_TO_LANG[code] ? code : 'latin';
  }

  function scriptCounts(text) {
    const out = {};
    for (const [script, re] of Object.entries(SCRIPT_RANGES)) {
      re.lastIndex = 0;
      const m = text.match(re);
      if (m) out[script] = m.length;
    }
    return out;
  }

  // Should this piece of text be sent for translation? Mixed lines count:
  // "الهيكلة البيعية | PRODUCT ARCHITECTURE" has more English letters than
  // Arabic, but its Arabic half still needs translating.
  function needsTranslation(text, source, target) {
    if (!text || !HAS_LETTER.test(text)) return false;
    const counts = scriptCounts(text);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    if (!total) return false;
    const enough = (script) => (counts[script] || 0) >= 2 && (counts[script] || 0) / total >= 0.2;
    if (source && source !== 'auto') {
      if (source === target) return false;
      return enough(scriptOf(source));
    }
    const own = scriptOf(target);
    return Object.keys(counts).some((s) => s !== own && !(own === 'japanese' && s === 'han') && enough(s));
  }

  function langName(code) {
    if (code === 'auto') return 'Auto-detect';
    return BY_CODE[code] ? BY_CODE[code].name : code;
  }

  function shortCode(code) {
    if (code === 'auto') return 'AUTO';
    return code.split('-')[0].toUpperCase();
  }

  function dirOf(code) {
    return BY_CODE[code] ? BY_CODE[code].dir : 'ltr';
  }

  // Settings, kept in chrome.storage.sync under these keys.
  const DEFAULTS = {
    source: 'auto',
    target: 'en',
    mode: 'smart', // smart | replace | overlay
    engine: 'google', // google | device
    hoverOriginal: true,
    selectionBubble: true,
    showPill: true,
    autoImages: false, // read and translate pictures by themselves
    sites: {}, // hostname -> { auto: true }
  };

  // Apps where people edit the text they are looking at. Smart mode lays
  // the translation over the page here instead of changing the page's text,
  // so nothing translated can end up saved into a design or document.
  const EDITOR_HOSTS = ['canva.com', 'notion.so', 'notion.site', 'figma.com', 'miro.com', 'docs.google.com'];

  function isEditorHost(hostname) {
    return EDITOR_HOSTS.some((h) => hostname === h || hostname.endsWith('.' + h));
  }

  const api = {
    DEFAULTS, EDITOR_HOSTS, isEditorHost,
    LANGUAGES, BY_CODE, SCRIPT_TO_LANG,
    detectScript, scriptOf, needsTranslation, langName, shortCode, dirOf,
  };
  root.WT_LANG = api;
})(typeof self !== 'undefined' ? self : this);
