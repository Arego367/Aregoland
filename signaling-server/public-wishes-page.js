// 7240 — aregoland.de/wishes for everything that reads a page without running
// it (search engines, link previews): the public page's own HTML
// (`public.html` of the running release) with the wishes' words in it. A
// visitor's browser runs the page's script, which draws over them
// (src/app/components/WishesPage.tsx).

import { readFileSync, statSync } from 'node:fs';

export const WISHES_ADDRESS = 'https://aregoland.de/wishes';
const TITLE = 'Wünsche an Aregoland';
const DESCRIPTION = 'Was Menschen sich von Aregoland wünschen, und was daraus wird.';

let held = { file: '', at: 0, text: '' };
/** The page of the running release; read again when a delivery changed it. */
export function readShell(file) {
  try {
    const at = statSync(file).mtimeMs;
    if (held.file !== file || held.at !== at) held = { file, at, text: readFileSync(file, 'utf8') };
    return held.text;
  } catch { return ''; }
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const short = (s, max) => { const c = [...String(s).replace(/\s+/gu, ' ').trim()]; return c.length > max ? `${c.slice(0, max - 1).join('')}…` : c.join(''); };

const words = (wish) => [
  `<h1>${esc(wish.title)}</h1>`,
  wish.text ? `<p>${esc(wish.text)}</p>` : '',
  ...(wish.designs ?? []).map((d) => `<p>${esc(d.name)}</p>`),
  wish.answer ? `<p>${esc(wish.answer)}</p>` : '',
  ...wish.point_list.map((p) => `<p>${esc(p.text)}</p>`),
  ...wish.comment_list.map((c) => `<p>${esc(c.text)}</p>`),
].join('');

/** `{ list }` for the list, `{ wish }` for one of them. */
export function wishPageHtml(shell, { list, wish }) {
  const title = wish ? `${short(wish.title, 70)} · ${TITLE}` : TITLE;
  const description = wish ? short(wish.text || wish.title, 160) : DESCRIPTION;
  const url = wish ? `${WISHES_ADDRESS}/${wish.nr}` : WISHES_ADDRESS;
  const inside = wish
    ? `${words(wish)}<p><a href="/wishes">${TITLE}</a></p>`
    : `<h1>${TITLE}</h1><ul>${list.map((w) => `<li><a href="/wishes/${w.nr}">${esc(w.title)}</a></li>`).join('')}</ul>`;
  const named = (name, text) => (html) => html.replace(new RegExp(`(<meta (?:name|property)="${name}" content=")[^"]*(")`), (_, a, b) => `${a}${esc(text)}${b}`);
  let html = shell.replace(/<title>[^<]*<\/title>/, () => `<title>${esc(title)}</title>\n    <link rel="canonical" href="${url}" />`);
  for (const n of ['og:title', 'twitter:title']) html = named(n, title)(html);
  for (const n of ['description', 'og:description', 'twitter:description']) html = named(n, description)(html);
  return html.replace('<div id="root"></div>', () => `<div id="root">${inside}</div>`);
}

export function sitemapXml(list) {
  const urls = [WISHES_ADDRESS, ...list.map((w) => `${WISHES_ADDRESS}/${w.nr}`)];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${u}</loc></url>`).join('\n')}\n</urlset>\n`;
}
