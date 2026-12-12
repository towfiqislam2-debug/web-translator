"""Builds the Web Translator and Premiere Pro Shortcuts product pages (run: python3 build_pages.py) for
towfiqislam.com from the Layerize page's styles, so every product page looks alike."""
import html
import json

SITE = "/Users/towfiq/Documents/Websites source files /Website towfiq islam"
import os
STYLE = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "product-style.css")).read()
STYLE = STYLE.replace(".got[hidden],.dl-count[hidden]{display:none}", ".get[hidden],.got[hidden],.dl-count[hidden]{display:none}")
EXTRA_CSS = """
    /* before / after */
    .ba{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:0}
    .ba figure{margin:0;border:1px solid var(--line);border-radius:20px;overflow:hidden;background:var(--panel)}
    .ba img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover}
    .ba figcaption{padding:12px 16px;color:var(--muted)}
    .ba figcaption b{color:var(--text);font-weight:500}
    @media (max-width:760px){.ba{grid-template-columns:1fr}}
    /* key list */
    .keys{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 28px;margin:0;padding:0;list-style:none}
    .keys li{display:flex;align-items:baseline;gap:14px;padding:10px 0;border-bottom:1px solid var(--line);color:rgba(245,242,237,.85);font-size:.95rem}
    .keys kbd{flex:none;min-width:34px;padding:4px 0;border-radius:8px;text-align:center;font:600 .85rem/1.2 "JetBrains Mono",monospace;color:#C9B8FF;background:rgba(139,108,255,.12);border:1px solid rgba(139,108,255,.35)}
    @media (max-width:620px){.keys{grid-template-columns:1fr}}
    /* more tools */
    .more{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
    .more a{display:flex;flex-direction:column;gap:6px;padding:18px;border:1px solid var(--line);border-radius:18px;background:var(--panel);text-decoration:none;transition:border-color .25s,transform .25s}
    .more a:hover{border-color:rgba(255,138,61,.5);transform:translateY(-3px)}
    .more b{font-weight:600}
    .more span{color:var(--muted);font-size:.88rem;line-height:1.5}
    @media (max-width:900px){.more{grid-template-columns:repeat(2,minmax(0,1fr))}}
    @media (max-width:520px){.more{grid-template-columns:1fr}}
    /* web translator colours */
    .wt{--lz1:#48CBE4;--lz2:#0277B6}
    .wt .p-side{background:linear-gradient(180deg,rgba(72,203,228,.12),rgba(2,119,182,.06) 60%,transparent)}
    .wt .brand img{box-shadow:0 12px 32px rgba(72,203,228,.3)}
    .btn-wt{background:linear-gradient(120deg,#CBF0F8,#48CBE4 45%,#0277B6);color:#03045E;box-shadow:0 12px 30px rgba(72,203,228,.3)}
    .btn-wt:hover{transform:translateY(-2px);box-shadow:0 16px 38px rgba(72,203,228,.45)}
  </style>"""
STYLE = STYLE.replace("  </style>", EXTRA_CSS)

TOOLS = [
    ("layerize", "/layerize", "Layerize", "Turn HTML motion videos into editable After Effects layers."),
    ("web-translator", "/web-translator", "Web Translator", "Read Arabic pages and Canva designs in English or Bangla."),
    ("premiere-shortcuts", "/premiere-shortcuts", "Premiere Pro Shortcuts", "Edit with single keys. Mac and Windows files."),
    ("framework", "/framework", "Performance Framework kit", "A playbook, worksheet and prompt pack for ads that sell."),
    ("claude-prompts", "/blog/claude-video-effects-prompts", "36 Claude video effects", "The prompts behind 36 motion effects, as a free PDF."),
]


def more_tools(current):
    cards = "\n".join(
        f'          <a href="{url}"><b>{name}</b><span>{line}</span></a>'
        for key, url, name, line in TOOLS if key != current)
    return f"""      <section class="block" aria-labelledby="more-tools">
        <div class="sh"><h2 id="more-tools">More free tools</h2><a class="mono" href="/shop" style="color:var(--muted)">See the shop →</a></div>
        <nav class="more" aria-label="More free tools">
{cards}
        </nav>
      </section>"""


def faq_html(faq):
    return "\n".join(
        f'            <details><summary>{html.escape(q)}</summary><div class="acc-body"><p>{html.escape(a)}</p></div></details>'
        for q, a in faq)


def faq_ld(faq):
    return {"@type": "FAQPage", "mainEntity": [
        {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": a}} for q, a in faq]}


def crumbs_ld(name, url):
    return {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "Home", "item": "https://towfiqislam.com/"},
        {"@type": "ListItem", "position": 2, "name": "Shop", "item": "https://towfiqislam.com/shop"},
        {"@type": "ListItem", "position": 3, "name": name, "item": url}]}


def page(*, slug, title, description, og_title, og_description, og_image, ld, body):
    url = f"https://towfiqislam.com/{slug}"
    ld_json = json.dumps({"@context": "https://schema.org", "@graph": ld}, ensure_ascii=False)
    e = html.escape
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{e(title)}</title>
  <meta name="description" content="{e(description)}">
  <meta name="robots" content="index, follow">
  <meta name="theme-color" content="#0B0B0C">
  <link rel="canonical" href="{url}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Towfiq Islam · FilmsByTowfiq">
  <meta property="og:title" content="{e(og_title)}">
  <meta property="og:description" content="{e(og_description)}">
  <meta property="og:url" content="{url}">
  <meta property="og:image" content="https://towfiqislam.com/{og_image}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="{e(og_title)}">
  <meta name="twitter:description" content="{e(og_description)}">
  <meta name="twitter:image" content="https://towfiqislam.com/{og_image}">
  <link rel="icon" type="image/png" sizes="32x32" href="assets/favicon-32.png">
  <link rel="icon" type="image/png" sizes="48x48" href="assets/favicon-48.png">
  <link rel="icon" type="image/png" sizes="96x96" href="assets/favicon-96.png">
  <link rel="icon" type="image/png" sizes="192x192" href="assets/favicon-192.png">
  <link rel="shortcut icon" href="favicon.ico">
  <link rel="apple-touch-icon" sizes="180x180" href="assets/apple-touch-icon.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://api.fontshare.com/v2/css?f[]=clash-display@600,700&display=swap" rel="stylesheet">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400&display=swap" rel="stylesheet">
  <script type="application/ld+json">
  {ld_json}
  </script>
{STYLE}
</head>
<body>
  <div class="wrap">
    <header>
      <a class="logo" href="/">FilmsBy<b>Towfiq</b></a>
      <nav aria-label="Main">
        <a href="/#about">About</a>
        <a href="/#works">Works</a>
        <a href="/shop" aria-current="page">Shop</a>
        <a href="/blog">Blog</a>
        <a href="/#contact" class="btn btn-accent" style="padding:12px 22px">Let's talk</a>
      </nav>
    </header>

    <main>
{body}

      <section class="cta">
        <div>
          <h2>Need something made?</h2>
          <p>A custom tool, preset or a full video. Message me and I reply within 24 hours.</p>
        </div>
        <a class="btn btn-light" href="https://wa.me/8801778250304?text=Hi%20Towfiq%2C%20I%27d%20like%20to%20talk%20about%20a%20project." target="_blank" rel="noopener">Chat on WhatsApp <span aria-hidden="true">→</span></a>
      </section>
    </main>

    <footer class="mono">
      <span>© 2026 Towfiq Islam</span>
      <a href="/shop">← Back to the shop</a>
    </footer>
  </div>
  <script src="shop.js?v=20261026b" defer></script>
</body>
</html>
"""


# ---------------------------------------------------------------- Web Translator
WT_FAQ = [
    ("How do I translate an Arabic Canva design into English?",
     "Install Web Translator, open the design in Canva, click the extension icon and choose AR to EN. Every Arabic line in the design shows in English in the same place. Click Original, or press Option + Shift + T, to see the Arabic again."),
    ("Does Web Translator change my Canva file?",
     "No. On Canva it draws the translation on top of the design and never edits the text, so nothing is saved into your file. Turn it off and the design looks exactly as before."),
    ("Is Web Translator free?",
     "Yes. It's free to download. You enter your email to get the download link."),
    ("Which languages does it translate?",
     "18 languages. Arabic, English and Bangla have one-click pairs (Arabic to English, Arabic to Bangla, English to Arabic), and it also covers Hindi, Urdu, Persian, Turkish, French, Spanish, German, Italian, Portuguese, Indonesian, Malay, Russian, Chinese, Japanese and Korean."),
    ("Can it translate Arabic to Bangla?",
     "Yes. Pick AR to BN in the extension. Bangla runs longer than Arabic, so a long line may shrink a little or take a second line to fit."),
    ("Is the text I translate private?",
     "With the default Online engine, the text you translate is sent to Google Translate. Switch the engine to On-device and Chrome translates on your computer instead, after a one-time download."),
    ("Does it work on other websites?",
     "Yes. On normal websites it swaps the words in place, so links and buttons keep working. You can also select any sentence for a quick translation card with a Copy button."),
    ("Which browser does it need?",
     "Google Chrome on Mac or Windows. You install it from the downloaded folder with Load unpacked on the chrome://extensions page. It takes about two minutes."),
]

WT_BODY = f"""      <section class="intro">
        <p class="crumbs mono"><a href="/">Home</a> / <a href="/shop">Shop</a> / Web Translator</p>
        <h1>Web Translator <em>for Chrome.</em></h1>
        <p class="lead">A free Chrome extension that shows Arabic pages and Canva designs in English or Bangla, right where the original text sits.</p>
      </section>

      <section class="block" aria-labelledby="see-it">
        <div class="sh"><h2 id="see-it">See it on a Canva slide</h2><span class="mono">Arabic to English</span></div>
        <div class="ba">
          <figure>
            <img src="assets/web-translator/canva-before.webp" width="1600" height="900" alt="A Canva slide in Arabic: a content plan heading, a short paragraph, a numbered list and a special offer box" loading="eager" decoding="async">
            <figcaption><b>Before.</b> The slide as the client sent it.</figcaption>
          </figure>
          <figure>
            <img src="assets/web-translator/canva-after.webp" width="1600" height="900" alt="The same Canva slide with Web Translator on: every line in English, in the same place, size and alignment" loading="eager" decoding="async">
            <figcaption><b>After.</b> Web Translator on. Same layout, nothing changed in the file.</figcaption>
          </figure>
        </div>
      </section>

      <section class="block">
        <article class="product wt" id="web-translator">
          <div class="p-top">
            <div class="p-main">
              <div class="brand">
                <img src="assets/web-translator/icon-256.png" width="72" height="72" alt="Web Translator icon">
                <div>
                  <h2 class="lz-name">Web Translator</h2>
                  <p>Read Arabic pages and Canva designs in English or Bangla</p>
                </div>
              </div>
              <ul class="chips mono">
                <li class="free">Free</li><li>Chrome extension</li><li>Canva</li><li>18 languages</li>
              </ul>
              <p class="desc">Clients in Saudi Arabia send me their decks in Arabic, so I built a Chrome extension that shows them in English right inside Canva. Each line appears where the original sat, in the same size and alignment, and one click brings the Arabic back.</p>
              <ul class="feats">
                <li><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M7 10h7M7 14h10"/></svg><span>Translates <b>Canva designs</b> on the canvas. Every line keeps its place, size and alignment</span></li>
                <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/></svg><span><b>Never changes your file.</b> The translation sits on top, so nothing gets saved into a client's design</span></li>
                <li><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h11M15 7l-3-3M15 7l-3 3M20 17H9M9 17l3-3M9 17l3 3"/></svg><span>One-click pairs: <b>Arabic to English</b>, Arabic to Bangla, English to Arabic, or any language to English</span></li>
                <li><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/></svg><span>Works on <b>any website</b> too. Select a sentence for a quick translation, or hover a line to see the original</span></li>
              </ul>
            </div>

            <aside class="p-side" aria-label="Download Web Translator">
              <div class="price"><b>Free</b><span>just your email</span></div>
              <div class="side-actions">
                <form class="get" data-product="Web Translator" data-file="downloads/Web-Translator-v1.4.0.zip" novalidate>
                  <label class="get-l">Enter your email to get the download</label>
                  <input class="get-i" name="email" type="email" inputmode="email" autocomplete="email" placeholder="you@email.com" aria-label="Your email" required>
                  <input class="hp" name="website" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">
                  <button class="btn btn-wt" type="submit">Get Web Translator free <span aria-hidden="true">↓</span></button>
                  <p class="get-m" role="status" aria-live="polite">I’ll only email you about Web Translator updates and new tools. Unsubscribe any time.</p>
                </form>
                <div class="got" hidden>
                  <p class="got-t">Thanks! Your download is starting.</p>
                  <a class="btn btn-wt" href="downloads/Web-Translator-v1.4.0.zip" download>Download v1.4.0 again <span aria-hidden="true">↓</span></a>
                </div>
                <p class="dl-count" hidden><b>0</b> creators have downloaded Web Translator</p>
                <a class="btn btn-ghost" href="https://wa.me/8801778250304?text=Hi%20Towfiq%2C%20I%20have%20a%20question%20about%20Web%20Translator." target="_blank" rel="noopener">Ask a question</a>
              </div>
              <dl class="specs">
                <div><dt>Version</dt><dd>1.4.0</dd></div>
                <div><dt>File size</dt><dd>61 KB</dd></div>
                <div><dt>Works in</dt><dd>Google Chrome</dd></div>
                <div><dt>Languages</dt><dd>18</dd></div>
              </dl>
              <p class="fine">Includes the extension and an install guide.</p>
            </aside>
          </div>

          <div class="acc">
            <details open>
              <summary>How to install</summary>
              <div class="acc-body">
                <ol>
                  <li>Unzip the download. You get a folder called <b>Web Translator</b>. Keep it somewhere it won’t be deleted.</li>
                  <li>In Chrome, open <b>chrome://extensions</b> and turn on <b>Developer mode</b> (top right).</li>
                  <li>Click <b>Load unpacked</b> and choose the <b>Web Translator</b> folder.</li>
                  <li>Click the puzzle icon in the toolbar and pin Web Translator so it stays in view.</li>
                </ol>
              </div>
            </details>
            <details>
              <summary>How to use it</summary>
              <div class="acc-body">
                <ol>
                  <li>Open a website or a Canva design and click the Web Translator icon.</li>
                  <li>Pick a pair, like <b>AR → EN</b>. The page changes language in a second or two.</li>
                  <li><b>Option + Shift + T</b> (Alt + Shift + T on Windows) turns it on and off. The small control in the corner shows the original again.</li>
                  <li>Select any sentence and click the round button next to it for a quick translation with a Copy button.</li>
                  <li>Tick <b>Always translate this site</b> and Canva translates itself every time you open a design.</li>
                </ol>
              </div>
            </details>
            <details>
              <summary>How it works</summary>
              <div class="acc-body">
                <ul>
                  <li>It reads the text on the page, sends it to Google Translate and puts the result back. Text you’ve translated before comes from a saved copy, so it shows up instantly.</li>
                  <li>On normal websites it swaps the words in place. Links, bold text and buttons keep working.</li>
                  <li>On Canva it never touches the file. It draws each translated line over the original, in the same spot, size, alignment and background colour. English lines in the design stay exactly as they are.</li>
                  <li>When the English runs longer than the Arabic, it first uses empty space next to the line and stops before photos, lines and other text. Then it shrinks the text a little. Only then does it wrap to a new line.</li>
                  <li>Hold <b>Option</b> (Alt) to peek at the original underneath. Turn it off and the page is exactly as it was.</li>
                </ul>
              </div>
            </details>
            <details>
              <summary>Good to know</summary>
              <div class="acc-body">
                <ul>
                  <li>The online engine sends the text you translate to Google. For private files, switch the engine to <b>On-device</b> and Chrome translates on your computer after a one-time download.</li>
                  <li>Google sometimes misreads marketing words in short headings. Have a native speaker check anything that goes to a client.</li>
                  <li>Chrome doesn’t let extensions run on chrome:// pages, the Chrome Web Store or the built-in PDF viewer.</li>
                  <li>Text inside photos and videos stays as it is.</li>
                  <li>To update, replace the folder with the new download and click the reload arrow on Web Translator’s card in chrome://extensions.</li>
                </ul>
              </div>
            </details>
          </div>
        </article>
      </section>

      <section class="block about" aria-labelledby="what">
        <div class="sh"><h2 id="what">What is Web Translator?</h2></div>
        <p>Web Translator is a free Chrome extension for reading pages in another language. Turn it on and the Arabic on a website or in a Canva design shows in English or Bangla, sitting where the original text was. Turn it off and everything is back the way it was.</p>
        <p>I built it for my own work. Clients send me marketing decks in Arabic, and I needed to read them inside Canva without copying every line into a translator. On Canva it never edits the design. The translation is drawn on top, matching each line’s font size, alignment and background colour, so nothing English can end up saved in a client’s file.</p>
        <p>It works the other way round too. Set it to English to Arabic and an English page reads in Arabic. Made by <a href="/" style="color:var(--accent)">Towfiq Islam</a>, a filmmaker and video editor from Dhaka.</p>
      </section>

      <section class="block" aria-labelledby="faq">
        <div class="sh"><h2 id="faq">Questions</h2></div>
        <div class="faq">
{faq_html(WT_FAQ)}
        </div>
      </section>

{more_tools("web-translator")}"""

WT_LD = [
    {"@type": "SoftwareApplication", "name": "Web Translator", "alternateName": "Web Translator Chrome extension",
     "url": "https://towfiqislam.com/web-translator", "image": "https://towfiqislam.com/assets/web-translator/icon-256.png",
     "screenshot": "https://towfiqislam.com/assets/web-translator/canva-after.webp",
     "applicationCategory": "BrowserApplication", "applicationSubCategory": "Chrome extension",
     "operatingSystem": "Google Chrome on macOS and Windows", "softwareVersion": "1.4.0", "fileSize": "61KB",
     "downloadUrl": "https://towfiqislam.com/web-translator",
     "description": "A free Chrome extension that shows Arabic pages and Canva designs in English or Bangla, and English pages in Arabic, in the same place, size and alignment as the original, without changing the file.",
     "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
     "author": {"@type": "Person", "name": "Towfiq Islam", "url": "https://towfiqislam.com"}},
    faq_ld(WT_FAQ),
    crumbs_ld("Web Translator", "https://towfiqislam.com/web-translator"),
]

open(f"{SITE}/web-translator.html", "w").write(page(
    slug="web-translator",
    title="Web Translator: Translate Arabic Canva Designs to English",
    description="Free Chrome extension that shows Arabic Canva designs and web pages in English or Bangla, in the same place and size, without changing your file.",
    og_title="Web Translator: read Arabic Canva designs in English",
    og_description="A free Chrome extension that translates Arabic pages and Canva designs into English or Bangla, right where the text sits.",
    og_image="assets/web-translator/og-web-translator.jpg",
    ld=WT_LD, body=WT_BODY))
print("wrote web-translator.html")

# ---------------------------------------------------------------- Premiere Pro Shortcuts
KEYS = [
    ("W", "Add edit"), ("A", "Selection tool"), ("S", "Clear the selected clip"), ("D", "Ripple delete"),
    ("R", "Rate tool"), ("T", "Slip tool"), ("C", "Razor tool"), ("F", "Linked selection"),
    ("G", "Hand tool"), ("L", "Loop playback"), ("M", "Add marker"), ("K", "Keyboard shortcuts"),
    ("X", "Mark clip (in and out points)"), ("V", "Enable or disable a clip"), ("Z", "Move playhead to cursor"),
    ("Q", "Ripple trim previous edit to playhead"), ("E", "Ripple trim next edit to playhead"),
    ("I", "Mark in"), ("O", "Mark out"), ("P", "Selection (shows the clip's properties)"),
]
keys_html = "\n".join(f"          <li><kbd>{k}</kbd><span>{html.escape(v)}</span></li>" for k, v in KEYS)

KB_FAQ = [
    ("How do I import keyboard shortcuts into Premiere Pro?",
     "Open Keyboard Shortcuts (Premiere Pro menu on Mac, Edit menu on Windows), click Load or Import, pick the .kys file for your computer and press OK."),
    ("Does it work on Mac and Windows?",
     "Yes. The download has one file for Mac and one for Windows, plus a PDF cheat sheet."),
    ("Will it replace my current shortcuts?",
     "It loads as a separate layout. Your old layout stays in the list, so you can switch back any time from the same menu."),
    ("Is it free?",
     "Yes. Enter your email and the download starts."),
    ("Why single keys?",
     "The keys you use most sit under your left hand: W adds an edit, D ripple deletes, Q and E ripple trim to the playhead. Your right hand stays on the mouse, so you cut faster."),
]

KB_BODY = f"""      <section class="intro">
        <p class="crumbs mono"><a href="/">Home</a> / <a href="/shop">Shop</a> / Premiere Pro Shortcuts</p>
        <h1>Premiere Pro <em>shortcuts.</em></h1>
        <p class="lead">The keyboard layout I edit with every day. Cut, ripple delete, slip and mark with single keys, for Mac and Windows.</p>
      </section>

      <section class="block" aria-labelledby="tutorial">
        <div class="sh"><h2 id="tutorial">Watch the tutorial</h2><span class="mono">YouTube</span></div>
        <a class="vid" href="https://youtu.be/Si8gG-CV1hw" target="_blank" rel="noopener" aria-label="Watch the Premiere Pro shortcuts tutorial on YouTube">
          <img src="https://i.ytimg.com/vi/Si8gG-CV1hw/maxresdefault.jpg" width="1280" height="720" alt="Premiere Pro shortcuts tutorial video" decoding="async">
          <span class="vid-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span>
          <span class="vid-cap mono">Watch on YouTube</span>
        </a>
      </section>

      <section class="block">
        <article class="product kb" id="shortcuts">
          <div class="p-top">
            <div class="p-main">
              <div class="brand">
                <div class="kb-ico" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h1M10 10h1M14 10h1M18 10h.01M7 14h10"/></svg></div>
                <div>
                  <h2 class="lz-name" style="font-size:clamp(1.6rem,3vw,2.1rem)">Premiere Pro Shortcuts</h2>
                  <p>Keyboard layout</p>
                </div>
              </div>
              <ul class="chips mono">
                <li class="free">Free</li><li>Premiere Pro</li><li>Mac &amp; Windows</li>
              </ul>
              <p class="desc">The layout I edit with every day. Cut, ripple delete, slip and mark with single keys, and spend less time on the mouse.</p>
              <a class="sheet" href="assets/shortcuts/cheatsheet.jpg" target="_blank" rel="noopener"><img src="assets/shortcuts/cheatsheet.jpg" width="850" height="1100" alt="Cheat sheet of the Premiere Pro keyboard shortcuts in this layout" loading="lazy" decoding="async"><span class="mono">Open the cheat sheet</span></a>
            </div>

            <aside class="p-side" aria-label="Download Premiere Pro shortcuts">
              <div class="price"><b>Free</b><span>just your email</span></div>
              <div class="side-actions">
                <form class="get" data-product="Premiere Shortcuts" data-file="downloads/Premiere-Pro-Shortcuts.zip" novalidate>
                  <label class="get-l">Enter your email to get the download</label>
                  <input class="get-i" name="email" type="email" inputmode="email" autocomplete="email" placeholder="you@email.com" aria-label="Your email" required>
                  <input class="hp" name="website" type="text" tabindex="-1" autocomplete="off" aria-hidden="true">
                  <button class="btn btn-kb" type="submit">Get the shortcuts free <span aria-hidden="true">↓</span></button>
                  <p class="get-m" role="status" aria-live="polite">I’ll only email you about Premiere Shortcuts updates and new tools. Unsubscribe any time.</p>
                </form>
                <div class="got" hidden>
                  <p class="got-t">Thanks! Your download is starting.</p>
                  <a class="btn btn-kb" href="downloads/Premiere-Pro-Shortcuts.zip" download>Download again <span aria-hidden="true">↓</span></a>
                </div>
                <p class="dl-count" hidden><b>0</b> creators have downloaded Premiere Shortcuts</p>
                <a class="btn btn-ghost" href="https://wa.me/8801778250304?text=Hi%20Towfiq%2C%20I%20have%20a%20question%20about%20your%20Premiere%20Pro%20shortcuts." target="_blank" rel="noopener">Ask a question</a>
              </div>
              <dl class="specs">
                <div><dt>Files</dt><dd>Mac .kys · Windows .kys</dd></div>
                <div><dt>File size</dt><dd>156 KB</dd></div>
                <div><dt>Works in</dt><dd>Premiere Pro</dd></div>
                <div><dt>Extra</dt><dd>PDF cheat sheet</dd></div>
              </dl>
              <p class="fine">Your old layout stays safe. Switch back any time.</p>
            </aside>
          </div>

          <div class="acc">
            <details open>
              <summary>How to install</summary>
              <div class="acc-body">
                <ol>
                  <li>Download and unzip the file.</li>
                  <li>In Premiere Pro open <b>Keyboard Shortcuts</b> (Mac: Premiere Pro menu. Windows: Edit menu).</li>
                  <li>Click <b>Load</b> or <b>Import</b> and pick the file for your computer: <b>Premiere Pro - Mac.kys</b> or <b>Premiere Pro - Windows.kys</b>.</li>
                  <li>Press <b>OK</b>. You’re set. Open the PDF cheat sheet to learn the keys.</li>
                </ol>
              </div>
            </details>
          </div>
        </article>
      </section>

      <section class="block about" aria-labelledby="keys">
        <div class="sh"><h2 id="keys">The main keys</h2><span class="mono">Single key, no modifiers</span></div>
        <ul class="keys">
{keys_html}
        </ul>
        <p style="margin-top:18px">The cheat sheet in the download also lists the Shift, Control and Option combinations for rendering, adjustment layers, multicam and zooming the timeline.</p>
      </section>

      <section class="block" aria-labelledby="faq">
        <div class="sh"><h2 id="faq">Questions</h2></div>
        <div class="faq">
{faq_html(KB_FAQ)}
        </div>
      </section>

{more_tools("premiere-shortcuts")}"""

KB_LD = [
    {"@type": "SoftwareApplication", "name": "Premiere Pro Shortcuts", "alternateName": "Premiere Pro keyboard shortcut layout",
     "url": "https://towfiqislam.com/premiere-shortcuts", "image": "https://towfiqislam.com/assets/shortcuts/og-premiere-shortcuts.jpg",
     "screenshot": "https://towfiqislam.com/assets/shortcuts/cheatsheet.jpg",
     "applicationCategory": "MultimediaApplication", "applicationSuite": "Adobe Premiere Pro",
     "operatingSystem": "macOS, Windows", "fileSize": "156KB", "downloadUrl": "https://towfiqislam.com/premiere-shortcuts",
     "description": "A free Premiere Pro keyboard shortcut layout for Mac and Windows: cut, ripple delete, slip and mark with single keys. Includes a PDF cheat sheet.",
     "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
     "author": {"@type": "Person", "name": "Towfiq Islam", "url": "https://towfiqislam.com"}},
    faq_ld(KB_FAQ),
    crumbs_ld("Premiere Pro Shortcuts", "https://towfiqislam.com/premiere-shortcuts"),
]

open(f"{SITE}/premiere-shortcuts.html", "w").write(page(
    slug="premiere-shortcuts",
    title="Free Premiere Pro Keyboard Shortcuts for Mac and Windows",
    description="Download my free Premiere Pro keyboard shortcut layout for Mac and Windows. Cut, ripple delete, slip and mark with single keys. Includes a PDF cheat sheet.",
    og_title="Free Premiere Pro keyboard shortcuts",
    og_description="The layout I edit with every day: cut, ripple delete, slip and mark with single keys. Mac and Windows files plus a cheat sheet.",
    og_image="assets/shortcuts/og-premiere-shortcuts.jpg",
    ld=KB_LD, body=KB_BODY))
print("wrote premiere-shortcuts.html")
