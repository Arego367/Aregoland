// Smoke-Test für den Hilfe-Verweis (src/app/components/HelpLink.tsx,
// 0 App Module.md 0.1.34) und den Kapitel-Sprung, an dem er hängt. Prüft am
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
//   • Und er nennt beides WÖRTLICH: ein Ziel aus einer Variablen oder einem
//     Spread ist nicht statisch prüfbar und wird darum rot, statt still
//     übersprungen oder ungeprüft mitgezählt zu werden.
//
// Läuft als:  npx tsx tests/help-link.smoke.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Lookup } from "../src/i18n/lookup.ts";
import { setLookupForTests } from "../src/i18n/react.tsx";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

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
    warnPoint(!marks.has(mark), `${file}: „${m[1]}" und „${marks.get(mark)}" ergäben dieselbe Sprungmarke`);
    marks.set(mark, m[1]);
  }
  chapters.set(file, new Set(marks.keys()));
}

// … und zwar in dem, was WIRKLICH ausgeliefert wird. Die App liest nicht die
// Dateien in public/bedienung, sondern den gebündelten Index. Er ist nicht
// eingecheckt (2458); dieser Lauf rechnet ihn mit derselben Rechnung wie der Bau.
// Seit 2941ab trägt der Index nur die Titel; der Text steht im Kapitel-Modul,
// das die App nachlädt — gelesen wird darum genau dieses Modul.
// 2941ag: Teile über der Kapitel-Stufe stehen in eigenen Modulen; für die
// Sprungmarken zählt der ganze Text, also alle Teile eingesetzt.
const { schreiben: schreibeBedienungIndex, kapitelModul, bauen: baueBedienungIndex, partPlaceholder } = await import("../scripts/gen-bedienung-index.ts");
schreibeBedienungIndex(path.resolve(import.meta.dirname, ".."));
const { BEDIENUNG_SECTIONS } = await import("../src/app/lib/bedienung-sections.ts");
const { FSK_REQUIRED } = await import("../src/app/lib/fsk-catalog.ts");
for (const sec of BEDIENUNG_SECTIONS) {
  ok(Object.hasOwn(FSK_REQUIRED, sec.feature), `BEDIENUNG_SECTIONS: Merkmal „${sec.feature}" steht im Katalog`);
}
// Ein Abschnitt, der nicht mehr gefunden wird, bleibt im Kapitel — also wieder
// für jede Stufe geladen. Die Doku ist CEO-Zone, darum warnt das nur.
for (const m of baueBedienungIndex(path.resolve(import.meta.dirname, "..")).missing) {
  warnPoint(false, `BEDIENUNG_SECTIONS findet nicht mehr: ${m}`);
}
const bundled = new Map();
for (const entry of (await import("../src/app/data/bedienung-index.generated.ts")).default) {
  // 2941ab: der Index selbst trägt keinen Kapitel-Text — sonst käme ein Kapitel
  // über der Stufe doch mit aufs Gerät.
  ok(!("body" in entry), `Index trägt für „${entry.file}" nur den Titel, keinen Text`);
  const chapter = await import(`../src/app/data/bedienung/${kapitelModul(entry.file)}`);
  let body = chapter.default;
  for (const [i, part] of chapter.parts.entries()) {
    ok(body.includes(partPlaceholder(i)), `${entry.file}: Platzhalter für Teil ${i} steht im Kapitel`);
    body = body.replace(partPlaceholder(i), () => "");
    body += "\n" + (await part.load()).default;
  }
  const marks = new Set();
  for (const line of body.split("\n")) {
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

// Das öffnende Tag bis zu dem `>`, das wirklich schließt: eines in einem
// Ausdruck (`onOpenHelp={() => …}`) oder in einem Text-Wert zählt nicht.
// Bis 1714kn lief hier ein Muster, das am ERSTEN `>` stoppte — ein Pfeil vor
// `section` schnitt das Tag ab, das Kapitel verschwand aus dem Blick, und der
// Verweis zählte trotzdem als geprüft (gemessen am selben Tag, beim
// Nachlesen der Lücke, die der Designer in 1714kn gefunden hat).
function openingTags(src) {
  const tags = [];
  let from = 0;
  for (;;) {
    const start = src.indexOf("<HelpLink", from);
    if (start < 0) return tags;
    const next = src[start + "<HelpLink".length];
    if (next !== undefined && !/[\s>/]/.test(next)) { from = start + 1; continue; }
    // Ein `<HelpLink` in einem Kommentar ist kein Verweis — sonst würde der
    // Riegel unten jede Erklärung wie „der `<HelpLink>` darunter" als
    // unprüfbaren Verweis rot machen. Zeilenweise entschieden, nicht mit einem
    // Block-Muster: `*/` steckt auch in Zeichenketten und Globs.
    // Übergangen wird nur eine Zeile, die als Kommentar ANFÄNGT. Bis 1714kp
    // stand das `//` hier unverankert — dann traf es jedes `//` vor dem Tag,
    // auch das in `href="https://…"`, und ein echter Verweis dahinter fiel
    // still aus der Zahl (Befund des Designers, 1714kp). Die Gegenrichtung
    // ist gewollt: ein `<HelpLink` in einem Kommentar HINTER Code auf derselben
    // Zeile wird jetzt gelesen und rot („nennt seine Datei wörtlich") — laut
    // statt still. Wer so einen Hinweis braucht, schreibt ihn in eine eigene
    // Kommentarzeile.
    const lineHead = src.slice(src.lastIndexOf("\n", start) + 1, start);
    if (/^\s*(?:\/\/|\*|\/\*|\{\/\*)/.test(lineHead)) { from = start + 1; continue; }
    let depth = 0, quote = null, i = start + 1;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) { if (c === "\\") i++; else if (c === quote) quote = null; continue; }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    tags.push(src.slice(start, i + 1));
    from = i + 1;
  }
}

// Ein Ziel ist nur prüfbar, wenn es wörtlich dasteht. Ein Wert aus einer
// Variablen oder einem Spread wurde bis 1714kn still übersprungen (`file`)
// bzw. als geprüft gezählt, ohne dass das Kapitel angesehen wurde
// (`section`, Befund des Designers, 1714kn). Heute hat es kein einziger
// Verweis — darum ist das hier ein Riegel und keine Einschränkung: wer einen
// braucht, bekommt den Grund genannt statt eines Grüns, das nichts misst.
const LITERAL = /^(?:"([^"]*)"|\{\s*"([^"]*)"\s*\}|\{\s*'([^']*)'\s*\})/;
function prop(tag, name) {
  const at = tag.search(new RegExp(`\\s${name}=`));
  if (at < 0) return { present: false };
  const rest = tag.slice(at).replace(/^\s+/, "").slice(name.length + 1);
  const m = rest.match(LITERAL);
  return { present: true, value: m ? (m[1] ?? m[2] ?? m[3]) : null };
}

let usages = 0;
let withSection = 0;
for (const p of sources) {
  const src = readFileSync(p, "utf-8");
  for (const tag of openingTags(src)) {
    const rel = path.relative(root, p);
    const file = prop(tag, "file");
    const section = prop(tag, "section");
    const spread = /\{\s*\.\.\./.test(tag);
    // 2729ap — THE ONE NAMED EXCEPTION. A support answer links to the manual
    // section it was written from: the target comes from CC (the agent's chosen
    // Bedienung heading), so it cannot stand literally here. It is no address
    // and never runs into nothing — a heading the bundled manual lacks opens the
    // file at the top, an unknown file the chapter list. Only exactly this
    // source and exactly the answer's field are let through.
    // 3295m: the answer card moved from the support window into the request's thread.
    if (rel === path.join("src", "app", "components", "SupportThreadTab.tsx")) {
      warnPoint(
        /file=\{ticket\.answer\.section\.file\}/.test(tag) && /section=\{ticket\.answer\.section\.heading\}/.test(tag),
        `${rel}: the support thread's help link takes its target only from the answer's manual section (2729ap)`,
      );
      continue;
    }
    warnPoint(
      !spread && file.value != null,
      `${rel}: Hilfe-Verweis nennt seine Datei wörtlich (sonst ist er nicht statisch prüfbar)`,
    );
    warnPoint(
      !section.present || section.value != null,
      `${rel}: Hilfe-Verweis nennt sein Kapitel wörtlich (sonst ist er nicht statisch prüfbar)`,
    );
    if (spread || file.value == null) continue;
    usages++;
    const target = file.value;
    warnPoint(chapters.has(target), `${rel}: Anleitungs-Datei „${target}" gibt es in public/bedienung`);
    warnPoint(bundled.has(target), `${rel}: Anleitungs-Datei „${target}" steckt auch im ausgelieferten Index`);
    if (section.value != null) {
      withSection++;
      const wanted = section.value;
      const mark = sectionAnchor(wanted);
      if (chapters.has(target)) {
        warnPoint(
          chapters.get(target).has(mark),
          `${rel}: Kapitel „${wanted}" steht als Überschrift in „${target}"`,
        );
      }
      if (bundled.has(target)) {
        warnPoint(
          bundled.get(target).has(mark),
          `${rel}: Kapitel „${wanted}" steht auch im ausgelieferten Index (Index neu ziehen?)`,
        );
      }
    }
  }
}
// Die Zahl nennt, was hinter ihr steht: ein Verweis ohne Kapitel ist erlaubt
// (er öffnet die Anleitung oben), aber er ist nicht gegen eine Überschrift
// geprüft — und das soll man der Ausgabe ansehen, nicht erst dem Quelltext.
const onlyFile = usages - withSection;
console.log(
  `  (${usages} Hilfe-Verweise mit festem Ziel geprüft — ` +
    `${withSection} davon mit Kapitel, ${onlyFile} nur mit Datei)`,
);

console.log(`\n${fail === 0 ? "OK" : "ROT"} — ${pass} bestanden, ${fail} gescheitert`);
process.exit(fail === 0 ? 0 : 1);
