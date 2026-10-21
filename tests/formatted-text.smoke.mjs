// Smoke-Test für den Anzeige-Baustein (src/app/components/FormattedText.tsx,
// 0 App Module.md 0.1.28). Prüft am ECHTEN Render-Ergebnis, was der Baustein zusagt:
//
//   • EAA: echte Überschriften/Listen/Tabellen (nicht gemalt), kein zweites h1,
//     scope=col, Links unterstrichen statt nur farbig, scrollbare Bereiche per
//     Tastatur erreichbar und benannt.
//   • Aussehen nur aus den Theme-Rollen (0.1.2) — keine harten Farb-Literale.
//   • Die zwei Dichten sind unabhängig voneinander (kein geteilter Zustand).
//
// Läuft als:  npx tsx tests/formatted-text.smoke.mjs
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import FormattedText from "../src/app/components/FormattedText.tsx";

// i18n stumm stellen: t(key) -> key reicht, wir prüfen nur DASS ein Name da ist.
import { Lookup } from "../src/i18n/lookup.ts";
import { setLookupForTests } from "../src/i18n/react.tsx";
const i18n = new Lookup();
await i18n.init({
  lng: "de", resources: { de: { translation: { format: {
    tableAria: "Tabelle, seitlich verschiebbar", codeBlockAria: "Code, seitlich verschiebbar" } } } },
});
setLookupForTests(i18n);

const probe = [
  "# Titel", "## Zweite", "### Dritte",
  "Ein **fetter** und *kursiver* Absatz mit `Code` und [Link](https://aregoland.eu).",
  "- Punkt eins\n- Punkt zwei",
  "> Ein Zitat",
  "```\ncode block\n```",
  "| Kopf A | Kopf B |\n| --- | --- |\n| 1 | 2 |",
  "---",
].join("\n\n");

// 838b: FormattedText fragt den „Links erlauben"-Schalter (useLinksAllowed →
// areLinksAllowed → localStorage). Für die Link-Prüfungen unten den Schalter AN
// stellen (Selbst-Wert); der AUS-Fall wird eigens geprüft (Abschnitt 3b).
const _ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (_ls.has(k) ? _ls.get(k) : null),
  setItem: (k, v) => _ls.set(k, String(v)),
  removeItem: (k) => _ls.delete(k),
};
localStorage.setItem("aregoland_allow_links", "1"); // Links AN

const html = renderToStaticMarkup(React.createElement(FormattedText, { text: probe, variant: "reader" }));

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

// 1. Überschriften: echte Elemente, und KEIN h1 (der Seitentitel im AppHeader ist das h1)
ok(!/<h1[\s>]/.test(html), "kein zweites h1 auf der Seite — Text beginnt bei h2");
ok(/<h2[\s>]/.test(html) && /<h3[\s>]/.test(html) && /<h4[\s>]/.test(html), "Überschriften sind echte h2/h3/h4-Elemente");

// 2. Struktur ist echt, nicht gemalt
ok(/<ul[\s>]/.test(html) && /<li[\s>]/.test(html), "Liste ist eine echte Liste");
ok(/<blockquote[\s>]/.test(html), "Zitat ist ein echtes Zitat-Element");
ok(/<table[\s>]/.test(html) && /<thead[\s>]/.test(html), "Tabelle ist eine echte Tabelle mit Kopf");
ok(/<th [^>]*scope="col"/.test(html), "Kopfzellen tragen scope=col");
ok(/<strong[\s>]/.test(html) && /<em[\s>]/.test(html), "fett und kursiv sind echte Elemente");

// 3. Links: unterstrichen (Farbe nie das einzige Merkmal) + sicher geöffnet
const link = html.match(/<a [^>]*>/)?.[0] ?? "";
ok(/underline/.test(link), "Link ist unterstrichen, nicht nur farbig");
// `noopener` kam mit der zentralen Link-Fläche (ContentLink, 866b) dazu: der
// neue Tab darf nicht per `window.opener` auf unsere Seite zurückgreifen.
ok(/rel="[^"]*noreferrer/.test(link), "Link öffnet mit rel=noreferrer");
ok(/rel="[^"]*noopener/.test(link), "Link öffnet ohne Rückgriff (noopener)");
ok(/target="_blank"/.test(link), "Link öffnet in neuem Tab");
ok(/href="https:\/\/aregoland\.eu"/.test(link), "Link trägt sein geprüftes Ziel");

// 3b. 838b: Ist „Links erlauben" AUS, wird der Link als reiner Text gezeigt —
// nicht klickbar, kein <a>, keine Link-Farbe/Unterstreichung.
localStorage.removeItem("aregoland_allow_links");
const htmlOff = renderToStaticMarkup(React.createElement(FormattedText, { text: probe, variant: "reader" }));
ok(!/<a[\s>]/.test(htmlOff), "Links aus → kein anklickbarer <a>-Link");
ok(!/underline/.test(htmlOff), "Links aus → keine Link-Unterstreichung/-Optik");
ok(/>Link</.test(htmlOff), "Links aus → der Link-Text bleibt sichtbar (reiner Text)");
localStorage.setItem("aregoland_allow_links", "1"); // wiederherstellen

// 4. Scrollbare Bereiche per Tastatur erreichbar + benannt
const pre = html.match(/<pre [^>]*>/)?.[0] ?? "";
ok(/tabindex="0"/.test(pre), "Code-Block ist per Tastatur erreichbar");
ok(/aria-label="[^"]+"/.test(pre), "Code-Block hat einen Namen für den Screenreader");
ok(/focus-visible:ring/.test(pre), "Code-Block zeigt einen Fokus-Ring");
const tw = html.match(/<div [^>]*aria-label="Tabelle[^"]*"[^>]*>/)?.[0] ?? "";
ok(/tabindex="0"/.test(tw), "Tabelle ist per Tastatur erreichbar");
ok(/focus-visible:ring/.test(tw), "Tabelle zeigt einen Fokus-Ring");

// 5. Keine harten Farb-Literale — alles aus den Theme-Rollen (0.1.2)
const hart = html.match(/(?:bg|text|border)-(?:red|blue|green|gray|slate|zinc|emerald|amber)-\d{2,3}/g) ?? [];
ok(hart.length === 0, `keine harten Farben (gefunden: ${hart.join(", ") || "keine"})`);
ok(!/#[0-9a-fA-F]{6}/.test(html), "keine Farb-Codes im Markup");

// 6. Beide Dichten funktionieren unabhängig voneinander (kein geteilter Zustand)
const a = renderToStaticMarkup(React.createElement(FormattedText, { text: "`x`", variant: "reader" }));
const b = renderToStaticMarkup(React.createElement(FormattedText, { text: "`x`", variant: "compact" }));
ok(a !== b, "reader und compact liefern verschiedene Dichte");
ok(/px-1\.5/.test(a) && /px-1[^.]/.test(b), "jede Dichte nutzt ihre eigenen Abstände");

// 7. 3400da — der Kern für die Haus-Seite: Kasten im NoticeBox-Aussehen, ohne
//    den Wortschatz-Apparat (0.39: das öffentliche Bündel bricht sonst ab).
{
  const { default: FormattedTextCore } = await import("../src/app/components/FormattedTextCore.tsx");
  const { readFileSync } = await import("node:fs");
  const env = { labels: { codeBlock: "C", table: "T" }, renderLink: (_h, c, k) => React.createElement("span", { key: k }, c) };
  const haus = { boxes: true, keepBreaks: true, links: false };
  const k = renderToStaticMarkup(React.createElement(FormattedTextCore, {
    text: "> [rot] **Achtung** heute zu\n\n> [haus] *Willkommen*", parse: haus, env,
  }));
  ok(/bg-danger-soft/.test(k) && /bg-accent-soft/.test(k), "rote und Hausfarben-Kästen tragen ihre Töne");
  ok(/rounded-lg border p-3 my-3/.test(k), "Kasten im NoticeBox-Aussehen");
  ok(/<strong class="font-semibold">Achtung<\/strong>/.test(k), "fett im Kasten behält die Kasten-Farbe (kein text-fg)");
  const z = renderToStaticMarkup(React.createElement(FormattedTextCore, { text: "Zeile 1\nZeile 2", parse: haus, env }));
  ok(/Zeile 1<br\/>Zeile 2/.test(z), "Haus-Seite: Zeilenumbruch bleibt");
  const src = readFileSync(new URL("../src/app/components/FormattedTextCore.tsx", import.meta.url), "utf8");
  const importe = src.match(/^import[\s\S]*?from\s+["'][^"']+["'];?$/gm) ?? [];
  ok(importe.length > 0 && !importe.some((i) => /@\/i18n|ContentLink/.test(i)), "der Kern holt keinen Wortschatz und keinen App-Link");
}

console.log(`\n${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
