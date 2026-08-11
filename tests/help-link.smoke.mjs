// Smoke-Test für den Hilfe-Verweis (src/app/components/HelpLink.tsx,
// 0 App Modul.md 0.1.34) und den Kapitel-Sprung, an dem er hängt. Prüft am
// ECHTEN Render-Ergebnis bzw. am echten Quelltext, was der Baustein zusagt:
//
//   • dezente Zeile, Aussehen nur aus den Theme-Rollen (0.1.2) — keine harten
//     Farben; Touch-Ziel ≥ 44 px; Fokus sichtbar (EAA).
//   • Screenreader: der Knopf sagt, was er tut; das Symbol ist dekorativ.
//   • Kurz-Antwort ist zugeklappt der Default, damit die Seite ruhig bleibt.
//   • Sprungmarken: `sectionAnchor` ist stabil, und die Anzeige setzt sie NUR
//     in der Anleitung (sonst stünde dieselbe Kennung mehrfach im Dokument).
//   • Jeder gebaute Verweis zeigt auf eine Datei UND eine Überschrift, die es
//     in der Anleitung wirklich gibt — sonst landet der Nutzer am Dateianfang.
//
// Läuft als:  npx tsx tests/help-link.smoke.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Lookup } from "../src/i18n/lookup.ts";
import { setLookupForTests } from "../src/i18n/react.tsx";

// Eigenes Nachschlagewerk statt des App-weiten: hier zaehlt nur, DASS ein Name
// da ist, nicht welche der 27 Sprachdateien geladen wuerde.
const i18n = new Lookup();
await i18n.init({
  lng: "de",
  resources: {
    de: {
      translation: {
        help: {
          link: {
            openAria: "{{topic}} — in der Bedienungsanleitung nachlesen",
            readMore: "Ganzes Kapitel in der Bedienungsanleitung",
          },
        },
      },
    },
  },
});
setLookupForTests(i18n);

const HelpLink = (await import("../src/app/components/HelpLink.tsx")).default;
const FormattedText = (await import("../src/app/components/FormattedText.tsx")).default;
const { sectionAnchor } = await import("../src/app/lib/text-format.ts");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

const render = (props) => renderToStaticMarkup(React.createElement(HelpLink, props));

// ===== 1. Die schlichte Zeile =====
const plain = render({
  file: "2 Mein Konto Bedienung.md",
  section: "Profil bearbeiten",
  label: "Mehr zu Profilen",
  onOpenHelp: () => {},
});

ok(/<button[^>]*type="button"/.test(plain), "echter Knopf (Enter/Leertaste lösen aus, EAA)");
ok(plain.includes("Mehr zu Profilen"), "Beschriftung nennt das Thema");
ok(
  plain.includes('aria-label="Mehr zu Profilen — in der Bedienungsanleitung nachlesen"'),
  "Screenreader-Name beschreibt die Aktion, nicht nur das Thema",
);
ok(/<svg[^>]*aria-hidden="true"/.test(plain), "Symbol ist dekorativ (aria-hidden)");
ok(plain.includes("min-h-[44px]"), "Touch-Ziel ≥ 44 px");
ok(plain.includes("focus-visible:ring-2"), "Tastatur-Fokus sichtbar");
ok(/text-fg-muted/.test(plain), "gedämpfte Text-Rolle — dezent, wie zugesagt");

// Aussehen aus den Rollen: keine Hex-Werte, keine harten Tailwind-Paletten.
const hardColor = /#[0-9a-fA-F]{3,8}\b|(?:text|bg|border|ring)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}/;
ok(!hardColor.test(plain), "keine harten Farben — nur Theme-Rollen (0.1.2)");

// Ohne Weg zur Hilfe-Seite wäre die Zeile ein toter Knopf.
ok(
  render({ file: "2 Mein Konto Bedienung.md", label: "Mehr zu Profilen" }) === "",
  "ohne onOpenHelp zeigt der Verweis nichts an (kein toter Knopf)",
);

// ===== 2. Kurz-Antwort: zugeklappt der Default =====
const withSummary = render({
  file: "2 Mein Konto Bedienung.md",
  section: "Profil bearbeiten",
  label: "Mehr zu Profilen",
  onOpenHelp: () => {},
  children: "Ein Profil ist deine Visitenkarte.",
});
ok(withSummary.includes('aria-expanded="false"'), "Kurz-Antwort startet zugeklappt (Seite bleibt ruhig)");
ok(!withSummary.includes("Ein Profil ist deine Visitenkarte."), "zugeklappt steht die Kurz-Antwort nicht auf der Seite");
ok(/aria-controls="[^"]+"/.test(withSummary), "Aufklapp-Knopf benennt seinen Bereich (aria-controls)");
ok(!hardColor.test(withSummary), "auch aufklappbar: keine harten Farben");

// ===== 3. Sprungmarken =====
ok(sectionAnchor("Profil bearbeiten") === "kapitel-profil-bearbeiten", "Marke aus der Überschrift");
ok(sectionAnchor("Häuser & Räume") === "kapitel-haeuser-raeume", "Umlaute ausgeschrieben, Sonderzeichen zu Trennern");
ok(
  sectionAnchor("Gerät koppeln") === sectionAnchor("Gerät koppeln"),
  "zusammengesetzte und einzelne Umlaut-Zeichen ergeben dieselbe Marke",
);
ok(sectionAnchor("   ") === "", "Überschrift ohne Buchstaben ergibt keine Marke");

const reader = renderToStaticMarkup(
  React.createElement(FormattedText, { text: "## Profil bearbeiten\n\nText.", variant: "reader", anchors: true }),
);
ok(reader.includes('id="kapitel-profil-bearbeiten"'), "Anleitung: Überschrift trägt die Sprungmarke");
ok(
  /<h[1-6][^>]*id="kapitel-profil-bearbeiten"[^>]*tabindex="-1"/i.test(reader),
  "angesprungene Überschrift ist fokussierbar (EAA)",
);

const noAnchors = renderToStaticMarkup(
  React.createElement(FormattedText, { text: "## Profil bearbeiten\n\nText.", variant: "reader" }),
);
ok(!noAnchors.includes("id="), "sonst KEINE Marken — sonst stünde dieselbe Kennung mehrfach im Dokument");

// ===== 4. Jeder gebaute Verweis trifft ein echtes Kapitel =====
const root = path.resolve(import.meta.dirname, "..");
const bedienungDir = path.join(root, "public", "bedienung");

const chapters = new Map(); // Datei -> Set von Sprungmarken
for (const file of readdirSync(bedienungDir).filter((f) => f.endsWith(".md"))) {
  const body = readFileSync(path.join(bedienungDir, file), "utf-8");
  const marks = new Map(); // Marke -> erste Überschrift, die sie belegt
  for (const line of body.split("\n")) {
    const m = line.match(/^#{1,6}\s+(.+?)\s*$/);
    if (!m) continue;
    const mark = sectionAnchor(m[1]);
    if (!mark) continue;
    // Zwei Überschriften mit derselben Marke wären ein STILLER Fehltreffer: der
    // Sprung landet immer auf der ersten, der Nutzer im falschen Kapitel.
    ok(!marks.has(mark), `${file}: „${m[1]}" und „${marks.get(mark)}" ergäben dieselbe Sprungmarke`);
    marks.set(mark, m[1]);
  }
  chapters.set(file, new Set(marks.keys()));
}

// … und zwar in dem, was WIRKLICH ausgeliefert wird. Die App liest nicht die
// Dateien in public/bedienung, sondern den gebündelten Index — der wird beim
// Bauen daraus erzeugt und ist mit-eingecheckt. Läuft er hinterher (Kapitel
// umbenannt, Datei neu gespiegelt, Index nicht neu gezogen), findet der Verweis
// die Überschrift im Browser nicht, obwohl sie in der Quelle steht.
const bundled = new Map();
for (const entry of (await import("../src/app/data/bedienung-index.generated.ts")).default) {
  const marks = new Set();
  for (const line of entry.body.split("\n")) {
    const m = line.match(/^#{1,6}\s+(.+?)\s*$/);
    if (m) marks.add(sectionAnchor(m[1]));
  }
  bundled.set(entry.file, marks);
}

const sources = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith(".tsx")) sources.push(p);
  }
})(path.join(root, "src"));

let usages = 0;
for (const p of sources) {
  const src = readFileSync(p, "utf-8");
  // Öffnendes Tag bis zum ersten `>`, das nicht in einem Ausdruck steckt.
  for (const tag of src.match(/<HelpLink[\s>][^]*?\/?>/g) ?? []) {
    const file = tag.match(/\bfile=(?:"([^"]*)"|\{"([^"]*)"\})/);
    const section = tag.match(/\bsection=(?:"([^"]*)"|\{"([^"]*)"\})/);
    if (!file) continue; // aus einer Variablen gefüttert — nicht statisch prüfbar
    usages++;
    const target = file[1] ?? file[2];
    const rel = path.relative(root, p);
    ok(chapters.has(target), `${rel}: Anleitungs-Datei „${target}" gibt es in public/bedienung`);
    ok(bundled.has(target), `${rel}: Anleitungs-Datei „${target}" steckt auch im ausgelieferten Index`);
    if (section) {
      const wanted = section[1] ?? section[2];
      const mark = sectionAnchor(wanted);
      if (chapters.has(target)) {
        ok(
          chapters.get(target).has(mark),
          `${rel}: Kapitel „${wanted}" steht als Überschrift in „${target}"`,
        );
      }
      if (bundled.has(target)) {
        ok(
          bundled.get(target).has(mark),
          `${rel}: Kapitel „${wanted}" steht auch im ausgelieferten Index (Index neu ziehen?)`,
        );
      }
    }
  }
}
console.log(`  (${usages} Hilfe-Verweise mit festem Ziel geprüft)`);

console.log(`\n${fail === 0 ? "OK" : "ROT"} — ${pass} bestanden, ${fail} gescheitert`);
process.exit(fail === 0 ? 0 : 1);
