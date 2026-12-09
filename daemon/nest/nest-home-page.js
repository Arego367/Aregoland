// The Nest's own page in the home network (5995o; sheet
// Designer/In-Bau/Nest-Heimnetz-Fassung2-5995.html, card „Was gebaut wird“).
//
// Opened at http://al-nest.local (or the Nest's IP) in any browser of the home
// network. Not linked: the Nest's name, „Mit Aregoland verbinden“, the QR code,
// the code large (6 – 6) and „In Aregoland öffnen“ — QR and button open the app
// on „Nest hinzufügen“ with the code, and the app connects at once (Aras Q1411:
// whoever comes first gets a fresh Nest). Linked: only „Verbunden mit {Name}
// ({AL-ID})“ — never a code again.
//
// Pure: state in, HTML out. No script on the page, nothing loaded from outside
// (no font, no image): colours are the app's tokens (src/styles/theme.css),
// light and dark by the browser's setting.

import { encodeQr, qrMatrixToPath } from './qr-encode.js';
import { HOME_TEXTS, RTL } from './home-texts.js';

/** Where QR and button lead: the app's own share-link host (share-link.ts, 3337). */
export const APP_LINK_BASE = 'https://app.aregoland.eu/';

/** The link that opens the app on „Nest hinzufügen“ with this code (5995p reads `?nest=`). */
export function nestAppLink(code) {
  return `${APP_LINK_BASE}?nest=${encodeURIComponent(code)}`;
}

/**
 * The name the Nest is shown under — the same rule as the app's
 * (core card 10 `nestCard` `shownName`, 5927n): „Nest (aregohome)“ → „aregohome“,
 * a name the person gave stays, without one the host.
 */
export function shownNestName(name, host = '') {
  const n = String(name ?? '').trim();
  if (n) {
    const m = /^Nest \((.+)\)$/.exec(n);
    const inner = m && !/[\n\r\u2028\u2029]/.test(m[1]) ? m[1].trim() : '';
    return inner || n;
  }
  return String(host ?? '').trim();
}

/** „K7P2QX9DMR4T“ → „K7P2QX – 9DMR4T“ (the terminal's and the app's way). */
export function spacedCode(code) {
  const c = String(code ?? '');
  return c.length === 12 ? `${c.slice(0, 6)} – ${c.slice(6)}` : c;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (_, k) => esc(values[k] ?? ''));
}

const STYLE = `
:root{--ink:0;color-scheme:light dark}
@media (prefers-color-scheme:dark){:root{--ink:1}}
:root{--bg:oklch(calc(0.985 - var(--ink)*0.815) 0 0);--surface:oklch(calc(1 - var(--ink)*0.795) 0 0);
--surface-2:oklch(calc(0.955 - var(--ink)*0.7) 0 0);--text:oklch(calc(0.20 + var(--ink)*0.76) 0 0);
--muted:oklch(calc(0.45 + var(--ink)*0.27) 0 0);--line:color-mix(in oklab,var(--text) 16%,transparent);
--accent:oklch(calc(0.47 + var(--ink)*0.24) 0.15 252);--accent-fg:oklch(calc(0.98 - var(--ink)*0.86) 0 0);
--accent-soft:color-mix(in oklab,var(--accent) 16%,transparent)}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,"Noto Sans",sans-serif}
main{max-width:28rem;margin:0 auto;padding:2rem 1rem}
header{margin-bottom:1.5rem}
.brand{font-size:.875rem;color:var(--muted);margin:0}
h1{font-size:1.5rem;font-weight:600;margin:.125rem 0 0;overflow-wrap:anywhere}
.card{background:var(--surface);border:1px solid var(--line);border-radius:1rem;padding:1.25rem;text-align:center}
h2{font-size:1.125rem;font-weight:600;margin:0 0 1rem}
.qr{display:inline-block;background:#fff;border-radius:.75rem;padding:.75rem;line-height:0}
.qr svg{width:12rem;height:12rem}
.hint{color:var(--muted);font-size:.875rem;margin:1rem 0 .25rem}
.code{font:600 1.75rem/1.3 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;letter-spacing:.06em;margin:0 0 1.25rem;direction:ltr}
.btn{display:block;background:var(--accent);color:var(--accent-fg);text-decoration:none;font-weight:600;border-radius:.75rem;padding:.75rem 1rem}
.notice{background:var(--accent-soft);color:var(--text);border-radius:.75rem;padding:.875rem 1rem;overflow-wrap:anywhere}
`;

/**
 * The page. `state`: { name, host, code (12 chars or null), linked: { name, alId } | null }.
 * `lang`: one of HOME_TEXTS (pickLanguage).
 */
export function renderHomePage(state, lang = 'en') {
  const t = HOME_TEXTS[lang] ?? HOME_TEXTS.en;
  const name = shownNestName(state?.name, state?.host);
  let body;
  if (state?.linked) {
    const who = String(state.linked.name ?? '').trim();
    const alId = String(state.linked.alId ?? '').trim();
    const line = who ? fill(t.linked, { name: who, alId }).replace(/ \(\)$/, '') : esc(t.linkedNoName);
    body = `<p class="notice" role="status">${line}</p>`;
  } else if (state?.code) {
    const link = nestAppLink(state.code);
    const modules = encodeQr(link, 'M');
    const n = modules.length + 8; // 4 modules quiet zone each side
    const qr = `<svg viewBox="-4 -4 ${n} ${n}" role="img" aria-label="QR"><path fill="#000" d="${qrMatrixToPath(modules)}"/></svg>`;
    body = `<section class="card"><h2>${esc(t.connect)}</h2>`
      + `<div class="qr">${qr}</div>`
      + `<p class="hint">${esc(t.scan)}</p>`
      + `<p class="code">${esc(spacedCode(state.code))}</p>`
      + `<a class="btn" href="${esc(link)}">${esc(t.open)}</a></section>`;
  } else {
    body = `<section class="card"><h2>${esc(t.connect)}</h2><p class="hint" role="status">${esc(t.waiting)}</p></section>`;
  }
  const dir = RTL.has(lang) ? ' dir="rtl"' : '';
  return '<!doctype html>'
    + `<html lang="${esc(lang)}"${dir}><head><meta charset="utf-8">`
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="referrer" content="no-referrer">'
    + `<title>Aregoland Nest${name ? ` · ${esc(name)}` : ''}</title><style>${STYLE}</style></head>`
    + `<body><main><header><p class="brand">Aregoland Nest</p>${name ? `<h1>${esc(name)}</h1>` : ''}</header>${body}</main></body></html>`;
}
