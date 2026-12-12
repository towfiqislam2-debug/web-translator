<p align="center"><img src="docs/icon-256.png" width="96" alt="Web Translator icon"></p>

# Web Translator

**A free Chrome extension that translates any web page between Arabic, English and Bangla, works inside Canva without breaking your design, and even translates the text inside pictures.**

Made for designers, marketers, video editors and agencies who work with Arabic clients but read English or Bangla. Open a client's Arabic Canva deck, flip one switch, and read every slide in your language. The layout, alignment and photos stay exactly where they were. Turn it off and the page is back to the original, untouched.

| Before | After |
| --- | --- |
| ![Arabic slide in Canva](docs/canva-before.webp) | ![Same slide translated to English](docs/canva-after.webp) |

## Features

* **Arabic, English and Bangla** in every direction, plus quick pairs: AR → EN, AR → BN, EN → AR and ANY → EN. Many more languages are in the list.
* **Works on Canva and other editors.** Overlay mode draws each translated line exactly over its original line, with the same alignment, size and page colour, and never types anything into your design. Your client's file can't be changed by accident.
* **Keeps the layout.** Right aligned Arabic stays right aligned, list numbers are kept, headings stay the same size as each other, and longer translations use empty space first, then shrink a little, never covering photos, lines or other text.
* **Text inside pictures.** Posters, menus, screenshots, social posts: right click a picture → **Translate text in this picture**, or hover it while the page is translated and press **Translate picture**. Each paragraph is redrawn in its own place, colour and alignment. A picture opened on its own in a tab translates by itself, and an option does every picture automatically. The reading (OCR) runs on your computer, so the picture itself is never uploaded.
* **Replace mode for normal websites.** Articles, dashboards and email read as if they were written in your language. Hover any line to see the original.
* **Peek at the original** any time: hold Option (Alt), use the floating pill, or press Option + Shift + O.
* **Translate a selection.** Select any text for a small translate button, or right click → Translate. You get a card with a Copy button.
* **Always translate a site.** Tick it once and that site (for example canva.com) translates by itself every time.
* **Live updates.** Edit a text box or scroll to new content and the translation follows.
* **Two engines.** Online (Google Translate, best quality) or On-device (Chrome's built-in translator, text never leaves your computer).
* **Fast.** Translations are saved on your computer, so pages you've seen before translate instantly.
* **Keyboard shortcuts:** Option + Shift + T turns it on or off.
* **Free and open source** under the MIT license. No account and no ads, and the extension collects nothing about you.

## Download

* **Easiest:** download the ready zip from [towfiqislam.com/web-translator](https://towfiqislam.com/web-translator).
* **From GitHub:** click the green **Code** button → **Download ZIP**, then unzip it.

## Install (2 minutes, one time)

1. Open Chrome and go to `chrome://extensions`
2. Switch on **Developer mode** (top right corner).
3. Click **Load unpacked** and choose the unzipped `web-translator` folder.
4. Click the puzzle icon in the toolbar and pin **Web Translator**, so its icon stays visible.

If you edit any file later, press the round **reload** arrow on the extension's card in `chrome://extensions`, then reload the pages you had open.

## Everyday use

* **Click the icon, flip the switch.** The page turns into your language.
* **Quick pairs:** AR → EN, AR → BN, EN → AR, or ANY → EN. One click picks the pair and starts translating.
* **Keyboard:** `Option + Shift + T` turns translation on or off. `Option + Shift + O` flips between the translation and the original. You can change these in `chrome://extensions/shortcuts`.
* **Floating control:** while a page is translated, a small pill sits in the bottom right corner. It shows the language pair, has a button to see the original, and an × to turn it off. Drag it anywhere; it remembers the spot.
* **Select any text** and a small round button appears next to it. Click it to get that text translated on a card, with a Copy button. Right click a selection and pick **Translate “…”** to do the same.
* **Pictures:** right click any picture and pick **Translate text in this picture**. While a page is translated, hovering a picture shows a **Translate picture** button. Open a picture on its own (for example **Open image in new tab**) and switch the extension on: it reads it by itself. Hold **Option (Alt)** to peek at the original picture, and press the round **×** on it to put the original back. To do every picture on every page, tick **Translate text in pictures automatically** under More options. The first picture takes a few seconds while the reader starts; after that each picture takes about a second or two.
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
* Picture reading works best on clear printed text: posters, menus, screenshots, slides. Handwriting, very decorative or curved Arabic lettering and tiny text may come out wrong or be skipped. Text in videos and canvas-drawn apps (Figma, Google Docs pages, Miro boards) isn't read.
* Pictures are read in Arabic and English by default (Bangla and English when the source is set to Bangla, English and Bangla when translating into Arabic). Set the source language in the popup if a picture isn't read.
* If a site won't let the extension load a picture file, it reads the picture as it shows on your screen instead, so scroll it into view first.

## Files

| File | What it is |
| --- | --- |
| `manifest.json` | Extension setup: permissions, shortcuts, icons |
| `background.js` | Talks to Google Translate, keeps the saved translations, right click menu, shortcuts |
| `content.js` | Runs in each page: finds the text, translates it, Replace and Overlay modes, the pill, hover and selection cards |
| `images.js` | Runs in each page: text in pictures. Finds the picture, asks for it to be read, translates each paragraph and draws it over the picture |
| `ocr.js` | Reads the text in a picture with Tesseract and groups the lines into paragraphs, with their colours and alignment |
| `offscreen.html` / `.js` | Hidden page Chrome opens when a picture needs reading (Tesseract needs a web worker, which the background can't start) |
| `vendor/` | [Tesseract.js](https://github.com/naptha/tesseract.js) 7 (Apache 2.0): the OCR engine, its WebAssembly core and the Arabic, English and Bangla language data. Nothing is downloaded at run time |
| `languages.js` | Language list and the script detection (Arabic, Bangla, Latin and more) |
| `popup.html` / `.css` / `.js` | The panel that opens from the toolbar icon |
| `icons/` | Toolbar and store icons. Sources are in `design/` |
| `test/` | Test pages: an Arabic article, a demo slide and a page with a picture poster (`images.html`, made from `poster-source.html`), with a stand-in for Chrome's extension APIs (`shim.js`). The Canva copies of client decks used during development are kept out of this repository. |
| `site/` | Builds the product pages on towfiqislam.com |

To run the tests, serve this folder (for example `python3 -m http.server 8792` inside it) and open `http://localhost:8792/test/demo-slide.html` or `/test/article.html`. In the browser console, `__shim.send({type:'setActive', on:true})` turns translation on, and `__shim.set({source:'ar', target:'bn'})` changes languages.

Picture reading needs the real extension: load this folder unpacked, serve it the same way, open `http://localhost:8792/test/images.html`, then right click the poster and pick **Translate text in this picture**.


## License

MIT. Free to use, change and share. Made by [Towfiq Islam](https://towfiqislam.com/web-translator).
