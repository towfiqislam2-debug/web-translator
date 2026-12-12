// Runs in the hidden offscreen page: background.js hands it a picture,
// it answers with the text it found and where.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen' || msg.type !== 'ocr') return false;
  WT_OCR.read(msg.url, msg.langs, chrome.runtime.getURL(''))
    .then((result) => sendResponse({ ok: true, result }))
    .catch((e) => sendResponse({ ok: false, error: e.message || String(e) }));
  return true;
});
