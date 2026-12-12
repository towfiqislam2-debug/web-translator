# Web Translator

A Chrome extension that lets you read any page in English, Bangla or Arabic, Canva designs included. Turn it on and the text on the page switches to your language. Turn it off and everything goes back exactly as it was.

## Install (2 minutes, one time)

1. Open Chrome and go to `chrome://extensions`
2. Switch on **Developer mode** (top right corner).
3. Click **Load unpacked** and choose this folder: `web-translator` (on GitHub: **Code → Download ZIP**, unzip it, then pick the unzipped folder)
4. Click the puzzle icon in the toolbar and pin **Web Translator**, so its icon stays visible.

If you edit any file later, press the round **reload** arrow on the extension's card in `chrome://extensions`, then reload the pages you had open.

## Everyday use

* **Click the icon, flip the switch.** The page turns into your language.
* **Quick pairs:** AR → EN, AR → BN, EN → AR, or ANY → EN. One click picks the pair and starts translating.
* **Keyboard:** `Option + Shift + T` turns translation on or off. `Option + Shift + O` flips between the translation and the original. You can change these in `chrome://extensions/shortcuts`.
* **Floating control:** while a page is translated, a small pill sits in the bottom right corner. It shows the language pair, has a button to see the original, and an × to turn it off. Drag it anywhere; it remembers the spot.
* **Select any text** and a small round button appears next to it. Click it to get that text translated on a card, with a Copy button. Right click a selection and pick **Translate “…”** to do the same.
* **Always translate this site:** tick it once (for example on canva.com) and that site translates by itself every time you open it.

## How it shows the translation

| Mode | What it does | Best for |
| --- | --- | --- |
| **Smart** (default) | Uses Overlay on editors like Canva and Notion, and Replace text everywhere else. | Leave it on Smart. |
| **Replace text** | Swaps the words inside the page, so the page reads like it was written in your language. Hover any line for a second to see the original. | Websites, articles, dashboards, email. |
| **Overlay** | Never touches the page. Each translated line is drawn where its original line was, with the same alignment, size and page colour; lines that didn't need translating stay exactly as they were. A longer translation first uses empty page space beside it (never covering photos, lines or other text), then shrinks a little, then takes an extra line. Hold **Option (Alt)** to peek at the original underneath. | Canva and other editors. |

**Why Overlay on Canva:** the translation is never typed into your design, so nothing English or Bangla can be saved into a client's Arabic file by accident. You can keep editing as normal. Cards hide while you edit a text box, and also when a Canva menu opens over them. Canva's own buttons and menus are left alone; only the design text is translated.

## Engines

* **Online (default, best quality):** uses Google Translate. Text you translate is sent to Google.
* **On-device (private):** uses the translator built into Chrome, so text never leaves your Mac. Each language pair needs a one-time download: pick On-device in the popup and press **Download model**.

Translations are saved on your computer, so pages you've seen before translate instantly. **More options → Clear saved translations** empties that store.

## Good to know

* Google Translate sometimes misreads marketing loanwords in short headings. For example it reads **البريف** (brief) as "countryside", and **فقرات السناب** (Snap segments) as something medical. For anything that goes to a client, check those words with a native speaker.
* Chrome doesn't let extensions run on `chrome://` pages, the Chrome Web Store or the built-in PDF viewer.
* Text in pictures, videos or canvas-drawn apps (Figma, Google Docs pages, Miro boards) can't be read by any extension, so it stays as it is.

## Files

| File | What it is |
| --- | --- |
| `manifest.json` | Extension setup: permissions, shortcuts, icons |
| `background.js` | Talks to Google Translate, keeps the saved translations, right click menu, shortcuts |
| `content.js` | Runs in each page: finds the text, translates it, Replace and Overlay modes, the pill, hover and selection cards |
| `languages.js` | Language list and the script detection (Arabic, Bangla, Latin and more) |
| `popup.html` / `.css` / `.js` | The panel that opens from the toolbar icon |
| `icons/` | Toolbar and store icons. Sources are in `design/` |
| `test/` | Test pages: an Arabic article and a demo slide, with a stand-in for Chrome's extension APIs (`shim.js`). The Canva copies of client decks used during development are kept out of this repository. |
| `site/` | Builds the product pages on towfiqislam.com |

To run the tests, serve this folder (for example `python3 -m http.server 8792` inside it) and open `http://localhost:8792/test/demo-slide.html` or `/test/article.html`. In the browser console, `__shim.send({type:'setActive', on:true})` turns translation on, and `__shim.set({source:'ar', target:'bn'})` changes languages.


## License

MIT. Free to use, change and share. Made by [Towfiq Islam](https://towfiqislam.com/web-translator).
