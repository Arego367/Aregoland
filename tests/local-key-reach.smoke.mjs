// Riegel an der SPEICHER-TÜR (1685): jeder Schlüssel sagt, ob er reist.
//
// Der Anlass: seit 1662 kann eine Funktion, die den Geräte-Verteiler ANFASST,
// die Frage „reist das auf meine anderen Geräte, oder bleibt es hier?" nicht
// mehr offen lassen. Wer ihn gar nicht rief und still in seinen eigenen
// Speicher schrieb, kam an allen Netzen vorbei — gemessen blieben so Daten eines
// Menschen auf dem Gerät liegen, auf dem sie entstanden, darunter Schutz-Schalter
// wie „nicht auffindbar", die nur dort galten, wo man sie umgelegt hatte.
//
// Die harte Hälfte ist der ÜBERSETZER: `writeLocal` nimmt nur einen `LocalKey`,
// und den gibt es allein über `localKey`/`localKeyFamily` mit Reichweite
// (`src/app/lib/local-store.ts`). Ein roher Text übersetzt nicht — das fängt
// Phase 0 (`pnpm typecheck`).
//
// DIESER Lauf fängt, was ein Typ nicht verlangen kann:
//   1. Die Tür ist wirklich zu: die Schreibwege nehmen die Marke, und niemand
//      schmiedet sie sich (`as LocalKey`, `as any` am Schreibaufruf,
//      `@ts-ignore`), und ausser den benannten Stellen schreibt niemand am
//      Speicher vorbei (`.setItem`).
//   2. Die Antwort ist nicht leer: ein „bleibt hier" trägt einen Satz, ein
//      „reist über …" sagt wie. Eine erzwungene Marke ohne Grund wäre eine
//      erzwungene Leerstelle.
//   3. Jeder Name hat EINE Antwort: zwei Deklarationen desselben Schlüssels
//      sind zwei Antworten, und dann gilt keine.
//   4. Der Umzugs-Griff `movedLocalKey` (der einzige Weg, auf dem ein Text zur
//      Marke wird) steht nur dort, wo er mit Grund und Bauform-Bedingung erlaubt
//      ist.
//   5. Die Schutz-Schalter sind auf „reist" gelandet — dort ist eine falsche
//      Antwort teurer als gar keine (P16: sonst bliebe der freiere Zustand
//      stehen, nicht der sichere).
//
// Was er NICHT prüft (P14):
//   • Ob ein Topf, auf den ein Schlüssel zeigt, angemeldet ist — das machte ein
//     Smoke, der eine `travels: "pot"`-Angabe als Benutzung des Topfes zählte
//     (im Schnitt 2870a69d gelöscht).
//   • Ob die Antwort STIMMT. Er liest, dass eine dasteht und dass sie etwas
//     sagt; ob der Grund wahr ist, ist Urteil.
//   • `sessionStorage` (eine Sitzung, per Bauart dieses Geräts) und IndexedDB
//     (Medien-Speicher) sind andere Speicher und nicht hinter dieser Tür.
//
// Läuft als:  npx tsx tests/local-key-reach.smoke.mjs

import fs from "node:fs";
import path from "node:path";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const WURZEL = path.resolve(new URL("..", import.meta.url).pathname);
const SRC = path.join(WURZEL, "src");
const LOCAL_STORE = "src/app/lib/local-store.ts";

let pass = 0;
const fehler = [];
const ok = (cond, msg) => { if (cond) pass++; else fehler.push(msg); };

// Gründe unter dieser Länge sagen nichts („lokal", „bleibt hier").
const MIN_GRUND = 25;

// ── Wo der Umzugs-Griff stehen darf ─────────────────────────────────────────
// Jede Stelle legt FREMDE, schon vorhandene Schlüssel unverändert zurück. Die
// Bedingung (`verlangt`) hält die Bauform fest, die das wahr macht: fällt sie
// weg, wird dieser Lauf rot, statt dass die Ausnahme ihren Grund überlebt.
const UMZUG_ERLAUBT = [
  {
    datei: "src/app/lib/core/app-core.ts",
    grund:
      "3642n: die Tür des Kerns (WebAssembly) in den Speicher. Der Kern kennt nur die " +
      "Schlüssel der erzeugten Liste (doors/local-keys.json, aus genau diesen Deklarationen " +
      "gebaut) — ein Name ohne Reichweite kompiliert dort nicht. Hier wird nur weitergereicht.",
    verlangt: ["put: (name: string, value: string): boolean => writeLocal(movedLocalKey(name), value)"],
  },
  {
    datei: "src/app/lib/cloud-backup-engine.ts",
    grund:
      "Zurückholen aus der eigenen Wolke-Sicherung: geschrieben wird nur, was die " +
      "Erlaubnis-Liste der Sicherung kennt — also Schlüssel, die diese App selbst " +
      "gesammelt hat. Die Liste ist seit 3835ay die des Kerns (backup_sources.rs), " +
      "die Stelle hier folgt seinem Plan je Schlüssel.",
    verlangt: ["if (plan[i] === 'drop') { dropped.push(k); return; }"],
  },
  {
    datei: "src/app/lib/native/storage-mirror-boot.ts",
    grund:
      "Rückholung aus dem nativen Spiegel beim Start: legt den Stand zurück, den " +
      "dieses Gerät vorher selbst im Speicher hatte.",
    verlangt: ["window.__aregolandRestoreFailed = true"],
  },
  {
    datei: "src/app/lib/legacy-storage-migration.ts",
    grund: "Umbenennen alter Schlüssel beim Start — der Wert zieht unverändert unter den neuen Namen.",
    verlangt: ["const renameKey = (oldKey: string, newKey: string)"],
  },
  {
    datei: "src/app/lib/profiles.ts",
    grund:
      "Profil-Wechsel: der Stand des aktiven Profils wird unter einem Präfix " +
      "weggelegt und beim Zurückwechseln wieder hingelegt.",
    verlangt: ["isProfileScopedKey(k)"],
  },
  {
    datei: "src/app/lib/identities/profile-merge.ts",
    grund:
      "3301 (H5): der weggelegte Stand eines Profils geht in die eine Ansicht — jeder " +
      "Wert zieht in den Schlüssel zurück, den sein eigenes Modul angelegt hat, oder " +
      "wird aufgehoben. Kein eigener Schlüssel: geschrieben wird nur, was im Stand lag.",
    verlangt: ["const cls = classifyStandKey(key);"],
  },
  {
    datei: "src/app/auth/account-deletion.ts",
    grund:
      "Löschen des lokalen Kontos: einzelne Werte werden über das `localStorage.clear()` " +
      "hinweg aufgehoben und unverändert zurückgelegt.",
    verlangt: ["localStorage.clear();"],
  },
  {
    datei: "src/app/lib/space-purge.ts",
    grund:
      "Ein Haus verschwindet vom Gerät: aus FREMDEN Haus-Töpfen werden seine Einträge " +
      "genommen und der Rest zurückgelegt. Die Schlüssel gehören den Dateien, die sie anlegen.",
    verlangt: ["export async function purgeSpaceData("],
  },
  {
    datei: "src/app/lib/chat-media.ts",
    grund:
      "Einmal-Umzug der Medien-Bytes aus bestehenden Verläufen in den Medien-Speicher: der " +
      "Schlüssel bleibt, nur der Inhalt wird ausgelagert.",
    verlangt: ["export async function migrateInlineChatMedia()"],
  },
  {
    datei: "src/app/lib/gdpr-export.ts",
    grund:
      "Einspielen eines eigenen Datenexports: nur Schlüssel aus der Liste der " +
      "bekannten Kategorie-Schlüssel, der Rest wird ausgeschlossen und benannt.",
    verlangt: ["GDPR_IMPORT_EXCLUDED"],
  },
];

// ── Schlüssel, deren Antwort feststeht ──────────────────────────────────────
// Ein Schutz-Schalter, der nur auf dem Gerät gilt, auf dem man ihn umlegt, ist
// keiner: das andere Gerät bliebe auf dem offenen Zustand stehen (P16). Die
// vier sind in 1685 gemessen und vom CEO festgeschrieben (Schritt F); der
// vierte, „Öffentlich auffindbar", ging mit dem öffentlichen Verzeichnis.
const MUSS_REISEN = [
  "aregoland_contact_request_policy",
  "aregoland_unknown_policy",
  "aregoland_privacy_visibility",
];

// ── Quellen einlesen ─────────────────────────────────────────────────────────
// Über `fs`, nicht `rg`: mehrere Quelldateien tragen NUL-Bytes, und ein
// baumweites `rg` schneidet dort still ab.
const dateien = [];
(function lauf(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) lauf(p);
    else if (/\.tsx?$/.test(e.name)) dateien.push(p);
  }
})(SRC);
const rel = (p) => path.relative(WURZEL, p);
const quelle = new Map(dateien.map((f) => [rel(f), fs.readFileSync(f, "utf8")]));
warnPoint(quelle.size > 300, `Quellen gefunden: ${quelle.size} (erwartet: mehrere hundert)`);

/**
 * Kommentare wegschneiden, Zeichenketten stehen lassen. Zeichenweise statt mit
 * einem Block-Muster: ein Glob wie `'**\/x'` in einer Zeichenkette sähe für ein
 * Muster wie ein Kommentar-Ende aus. Zeilenumbrüche bleiben, damit Positionen
 * zu Zeilen passen.
 */
function ohneKommentare(s) {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    const n = s[i + 1];
    if (c === "/" && n === "/") {
      while (i < s.length && s[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) { if (s[i] === "\n") out += "\n"; i++; }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      const q = c;
      out += c; i++;
      while (i < s.length && s[i] !== q) {
        if (s[i] === "\\") { out += s[i] + (s[i + 1] ?? ""); i += 2; continue; }
        out += s[i]; i++;
      }
      out += q; i++;
      continue;
    }
    out += c; i++;
  }
  return out;
}

const code = new Map([...quelle].map(([f, s]) => [f, ohneKommentare(s)]));

/** Argumente eines Aufrufs ab `i` (Index hinter der offenen Klammer). */
function argumente(s, i) {
  const args = [];
  let tiefe = 0;
  let start = i;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (c === '"' || c === "'" || c === "`") {
      const q = c; k++;
      while (k < s.length && s[k] !== q) { if (s[k] === "\\") k++; k++; }
      continue;
    }
    if (c === "(" || c === "{" || c === "[") tiefe++;
    else if (c === ")" || c === "}" || c === "]") {
      if (tiefe === 0) { args.push(s.slice(start, k).trim()); return args.filter((a) => a !== ""); }
      tiefe--;
    } else if (c === "," && tiefe === 0) { args.push(s.slice(start, k).trim()); start = k + 1; }
  }
  return null;
}

/** `"text"` oder ein `const NAME = "text"` in derselben Datei → der Text. */
function textWert(datei, ausdruck) {
  const a = ausdruck.trim();
  const lit = a.match(/^(["'])([\s\S]*)\1$/);
  if (lit) return lit[2];
  // Zusammengesetzt aus Literalen: "a" + "b"
  if (/^(["'][^"']*["']\s*\+\s*)+["'][^"']*["']$/.test(a)) {
    return [...a.matchAll(/["']([^"']*)["']/g)].map((m) => m[1]).join("");
  }
  if (/^[A-Za-z_$][\w$]*$/.test(a)) {
    const m = code.get(datei).match(new RegExp(`\\bconst\\s+${a.replace(/\$/g, "\\$")}\\s*(?::[^=\\n]+)?=\\s*([^;\\n]+)`));
    if (m && m[1].trim() !== a) return textWert(datei, m[1]);
  }
  return null;
}

/** Ein Objekt-Literal `{ a: x, b: y }` in seine Felder (flach, reicht hier). */
function felder(datei, ausdruck) {
  let a = ausdruck.trim();
  if (/^[A-Za-z_$][\w$]*$/.test(a)) {
    const s = code.get(datei);
    const m = s.match(new RegExp(`\\bconst\\s+${a.replace(/\$/g, "\\$")}\\s*(?::[^=\\n]+)?=\\s*\\{`));
    if (!m) return null;
    const auf = m.index + m[0].length;
    const args = argumente(s, auf);
    if (!args) return null;
    a = `{${args.join(",")}}`;
  }
  if (!a.startsWith("{") || !a.endsWith("}")) return null;
  const inner = argumente(a + ")", 1);
  if (!inner) return null;
  const out = {};
  for (const teil of inner) {
    const m = teil.match(/^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]+)$/);
    if (!m) return null;
    out[m[1]] = m[2].trim();
  }
  return out;
}

// ── 1. Die Tür selbst ────────────────────────────────────────────────────────
// Gefragt wird nach der FORM, nicht nach Namen: welche Funktionen eine Marke
// herstellen und welche sie verlangen, liest dieser Lauf aus `local-store.ts`
// selbst ab. Eine durchgängige Umbenennung darf ihn nicht rot machen — sonst
// hielte er einen Umbau auf, bei dem nichts kaputt ist.
const LS = code.get(LOCAL_STORE) ?? "";
const MARKE = LS.match(/declare const (\w+): unique symbol;\s*export type (\w+) = string & \{ readonly \[\1\]: true \};/);
const TYP = MARKE?.[2] ?? "LocalKey";
const REACH_TYP = (LS.match(/export type (\w+) =\s*\|\s*\{ readonly travels: "pot"/) ?? [])[1] ?? "LocalReach";
/** Hersteller: (name, Reichweite) → Marke. */
const HERSTELLER = [...LS.matchAll(new RegExp(`export function (\\w+)\\(\\w+: string, \\w+: ${REACH_TYP}\\): ${TYP} \\{`, "g"))].map((m) => m[1]);
/** Familien: (Präfix, Reichweite) → (Teil) → Marke. */
const FAMILIEN = [...LS.matchAll(new RegExp(`export function (\\w+)\\(\\w+: string, \\w+: ${REACH_TYP}\\): \\(\\w+: string\\) => ${TYP} \\{`, "g"))].map((m) => m[1]);
/** Umzug: (name) → Marke, OHNE Reichweite. */
const UMZUG = [...LS.matchAll(new RegExp(`export function (\\w+)\\(\\w+: string\\): ${TYP} \\{`, "g"))].map((m) => m[1]);
/** Schreibwege: alles, dessen ERSTER Parameter die Marke ist. */
const SCHREIBER = [...LS.matchAll(new RegExp(`export function (\\w+)\\(\\w+: ${TYP},`, "g"))].map((m) => m[1]);
const aufruf = (namen) => new RegExp(`\\b(${namen.join("|")})\\s*\\(`, "g");

// ── 1a. Die Griffe heissen nicht überall gleich (1685l) ─────────────────────
// Die Namen oben liest dieser Lauf aus `local-store.ts` ab, die AUFRUFE sucht er
// als Text. Dazwischen sitzt der Import, und der darf umbenennen:
// `import { localKey as x }` und dann `x(…)` ist eine gültige Deklaration, die ein
// wörtliches `localKey(` nie trifft. Der Übersetzer stört das nicht (TypeScript
// kennt keine Aliase auf Werteebene — die Antwort bleibt erzwungen, ein roher Text
// bleibt rot). Vorbei kämen die Querchecks, die er gar nicht leisten kann: Grund
// vorhanden, Topf angemeldet, Name nur einmal, und vor allem die `unserved`-Ratsche.
// Ein Riegel, an dem ein Schalter klebt, ist keiner (**S12**).
//
// Darum wird der Alias AUFGELÖST statt verboten. Der Lauf liest je Datei, unter
// welchem Namen die Griffe dort ankommen, und sucht zusätzlich nach diesem Namen.
// Aufgelöst statt verboten ist die haltbarere Antwort: eine Umbenennung ist nichts
// Verbotenes, sie darf nur nicht unsichtbar machen.
//
// **Die Menge wächst nur.** Gesucht wird immer nach dem Export-Namen UND nach den
// Aliasen — nie nur nach den Aliasen. Fällt das Auflösen aus (eine Import-Form, die
// hier niemand schreibt), sieht dieser Lauf also nicht WENIGER als vorher, sondern
// genau so viel. Was er dann nicht mehr sähe, fängt der Blind-Riegel darunter.
const LS_IMPORT = String.raw`["'][^"']*local-store(?:\.ts)?["']`;

/** Unter welchen Namen kommen die Griffe in DIESER Datei an? Export → [lokal]. */
function bindungen(datei) {
  const c = code.get(datei) ?? "";
  const map = new Map();
  const merken = (exportName, lokal) => {
    if (!map.has(exportName)) map.set(exportName, new Set());
    map.get(exportName).add(lokal);
  };
  // `import { a, b as c, type T } from "…/local-store"`
  const spezifizierer = [
    ...c.matchAll(new RegExp(String.raw`\bimport\s*\{([^}]*)\}\s*from\s*` + LS_IMPORT, "g")),
    // `const { a, b: c } = await import("…/local-store")`
    ...c.matchAll(new RegExp(String.raw`\{([^}]*)\}\s*=\s*await\s+import\s*\(\s*` + LS_IMPORT, "g")),
  ];
  for (const block of spezifizierer) {
    for (const teil of block[1].split(",")) {
      const t = teil.trim().replace(/^type\s+/, "");
      if (!t) continue;
      const m = t.match(/^([A-Za-z_$][\w$]*)\s*(?:as|:)\s*([A-Za-z_$][\w$]*)$/);
      if (m) merken(m[1], m[2]);
      else if (/^[A-Za-z_$][\w$]*$/.test(t)) merken(t, t);
    }
  }
  return map;
}

/** Die Namen, unter denen `exportNamen` in dieser Datei aufgerufen werden können. */
function namenIn(datei, exportNamen) {
  const b = bindungen(datei);
  const out = new Set(exportNamen); // immer auch der Export-Name selbst — die Menge schrumpft nie
  for (const n of exportNamen) for (const lokal of b.get(n) ?? []) out.add(lokal);
  return [...out];
}

/** Wie {@link aufruf}, aber mit den Namen, die in DIESER Datei gelten. */
const aufrufIn = (datei, exportNamen) => aufruf(namenIn(datei, exportNamen));

/** Export-Name zu einem lokal aufgerufenen Namen (für „ist das eine Familie?"). */
function exportNameVon(datei, lokal) {
  for (const [exportName, lokale] of bindungen(datei)) if (lokale.has(lokal)) return exportName;
  return lokal;
}

{
  // Was das Auflösen oben NICHT lesen kann, ist rot statt still übersehen
  // (**P14**: der Grund steht in der Meldung, nicht nur das Nein). Zwei Sorten:
  //
  // 1. **Der Namensraum-Import** (`import * as LS`, danach `LS.localKey(…)`).
  //    Er bindet keinen lokalen Namen, den `bindungen` sähe — eine Schreibweise,
  //    die es genau einmal gibt, darum hier wörtlich.
  //
  // 2. **Der gebundene Griff verlässt seine Datei.** Das ist die Frage nach der
  //    WIRKUNG, nicht nach der Schreibweise (1685o), und sie ersetzt das frühere
  //    Re-Export-Muster. Jenes verlangte die `from`-Klausel und traf darum nur
  //    eine der zwei üblichen Schreibweisen: schlicht importieren und danach
  //    separat `export { localKey };` fiel still durch (gemessen). Eine dritte
  //    Schreibweise nachzulegen wäre die Bauform, vor der **A20** warnt — die
  //    nächste desselben Gedankens kommt bestimmt. Gefragt wird stattdessen, was
  //    `bindungen` ohnehin weiss: WELCHE lokalen Namen sind hier an die Tür
  //    gebunden? Taucht einer davon in irgendeiner `export`-Anweisung derselben
  //    Datei auf, kommt der Griff anderswo unter einem Namen an, den dieser Lauf
  //    nicht kennt — gleich, wie die Weitergabe geschrieben ist.
  //
  // **Was das ausdrücklich NICHT ist: ein Riegel gegen den Entschlossenen.**
  // Dieser Lauf fängt das Vergessene, nicht das Verkleidete. Wer wirklich vorbei
  // will, hat den kürzeren Weg — er schreibt seinen Schlüssel in
  // `local-key-unserved.json`, und der Lauf ist grün. Das ist die Reichweite
  // jedes Riegels, der im selben Baum liegt wie das, was er bewacht.
  for (const [datei, c] of code) {
    if (datei === LOCAL_STORE) continue;
    warnPoint(!new RegExp(String.raw`\bimport\s*\*\s*as\s+[A-Za-z_$][\w$]*\s*from\s*` + LS_IMPORT).test(c),
      `${datei}: holt die Speicher-Tür über einen Namensraum-Import. Dieser Lauf liest Deklarationen als Text ` +
        "und sieht dahinter nicht mehr, wo ein Griff benutzt wird — die Querchecks (Grund, Topf, `unserved`-Ratsche) " +
        "fielen für diese Datei still aus. Die Griffe einzeln importieren.");
    // Die kombinierte Form bindet nichts lokal — `bindungen` sieht sie nicht,
    // darum steht sie weiter für sich da.
    warnPoint(!new RegExp(String.raw`\bexport\s*(?:\{[^}]*\}|\*)\s*from\s*` + LS_IMPORT).test(c),
      `${datei}: reicht die Speicher-Tür weiter (Re-Export). Dann kommt der Griff anderswo unter einem Namen an, ` +
        "den dieser Lauf nicht kennt, und die Querchecks fallen dort still aus. Aus `local-store` importieren.");
    // Und die Klasse: ein gebundener Griff wird GERUFEN, sonst nichts.
    // Er ist eine Funktion — jedes Vorkommen ausserhalb seiner Bindung, dem
    // keine Klammer folgt, gibt ihn als WERT weiter: `export { localKey }`,
    // `export default localKey`, `export const tuer = localKey`, und ebenso das
    // reine Umhängen im Haus (`const mk = localKey;` und danach `mk(…)`), das
    // `bindungen` genauso wenig sähe. Eine Frage statt einer Musterliste.
    // Genau die Griffe, deren Aufrufstellen dieser Lauf per Text sucht — nur für
    // die schadet ein Weiterreichen. Gefragt sind die Namen, die DIESE Datei
    // wirklich gebunden hat; Typ-Namen (`LocalKey`) sind keine Griffe und
    // stehen darum nicht in diesen Listen.
    const b = bindungen(datei);
    const gebunden = new Set();
    for (const griff of [...HERSTELLER, ...FAMILIEN, ...UMZUG, ...SCHREIBER]) {
      for (const lokal of b.get(griff) ?? []) gebunden.add(lokal);
    }
    const bindeStellen = [
      ...c.matchAll(new RegExp(String.raw`\bimport\s*\{[^}]*\}\s*from\s*` + LS_IMPORT, "g")),
      ...c.matchAll(new RegExp(String.raw`\{[^}]*\}\s*=\s*await\s+import\s*\(\s*` + LS_IMPORT, "g")),
    ].map((m) => [m.index, m.index + m[0].length]);
    for (const n of gebunden) {
      for (const m of c.matchAll(new RegExp(String.raw`\b${n.replace(/\$/g, "\\$")}\b`, "g"))) {
        if (bindeStellen.some(([a, b]) => m.index >= a && m.index < b)) continue;
        const danach = c.slice(m.index + n.length);
        if (/^\s*(?:<[^<>()]*>\s*)?\(/.test(danach)) continue; // Aufruf, auch mit Typ-Argumenten
        const zeile = c.slice(0, m.index).split("\n").length;
        warnPoint(false,
          `${datei}:${zeile}: der Griff „${n}" der Speicher-Tür steht hier als WERT, nicht als Aufruf ` +
            `(\`${c.split("\n")[zeile - 1].trim().slice(0, 70)}\`). So kommt er anderswo — oder hier unter einem ` +
            "anderen Namen — an, den dieser Lauf nicht kennt, und die Querchecks (Grund, Topf, `unserved`-Ratsche) " +
            "fallen dort still aus. Ein gebundener Griff wird gerufen; wer ihn braucht, importiert ihn selbst " +
            "aus `local-store`.");
      }
    }
  }
}
{
  warnPoint(LS !== "", `${LOCAL_STORE} fehlt.`);
  warnPoint(MARKE != null, "local-store.ts: es gibt keinen gebrandeten Schlüssel-Typ mehr — die Tür ist offen.");
  warnPoint(HERSTELLER.length === 1 && FAMILIEN.length === 1 && UMZUG.length === 1,
    `local-store.ts: erwartet je EINEN Hersteller, eine Familie, einen Umzugs-Griff — gefunden ${HERSTELLER.length}/${FAMILIEN.length}/${UMZUG.length}. ` +
      "Ein zweiter Weg zur Marke ist ein Weg an der Antwort vorbei.");
  // Die bekannten Schreibwege gibt es, und sie nehmen die Marke. Gezählt wird
  // gegen die Menge oben, damit ein Schreibweg, der auf `string` zurückfällt,
  // aus ihr herausfällt und hier auffällt.
  warnPoint(SCHREIBER.length >= 3, `local-store.ts: nur ${SCHREIBER.length} Funktionen nehmen die Marke als ersten Parameter (erwartet: mindestens 3 Schreibwege).`);
  for (const sig of LS.matchAll(/export function (\w+)\((\w+): (\w+), (\w+): (string|readonly unknown\[\])\): boolean \{/g)) {
    warnPoint(sig[3] === TYP, `local-store.ts: ${sig[1]} nimmt „${sig[3]}" statt der Marke „${TYP}" — ein roher Text geht wieder durch.`);
  }
  // Die Marke darf nur an den Herstellern entstehen.
  const casts = [...LS.matchAll(new RegExp(`as ${TYP}\\b`, "g"))].length;
  warnPoint(casts === 3, `local-store.ts: ${casts} Stellen machen einen Text zur Marke (erwartet 3: je Hersteller, Familie, Umzug eine).`);

  // Niemand schmiedet sie sich woanders.
  for (const [datei, c] of code) {
    if (datei === LOCAL_STORE) continue;
    warnPoint(!new RegExp(`\\bas\\s+(?:unknown\\s+as\\s+)?${TYP}\\b|<${TYP}>`).test(c),
      `${datei}: macht einen Text per Typ-Umwandlung zur Marke „${TYP}" — das ist die Tür ohne Antwort. ${HERSTELLER[0]}/${FAMILIEN[0]} benutzen.`);
    for (const m of c.matchAll(aufrufIn(datei, SCHREIBER))) {
      const args = argumente(c, m.index + m[0].length);
      const erstes = args?.[0] ?? "";
      warnPoint(!/\bas\s+(any|never|unknown)\b/.test(erstes),
        `${datei}: ${m[1]}(${erstes.slice(0, 60)}…) umgeht die Marke mit einer Typ-Umwandlung.`);
    }
  }
  for (const [datei, s0] of quelle) {
    const zeilen = s0.split("\n");
    zeilen.forEach((z, idx) => {
      if (/@ts-(ignore|expect-error|nocheck)/.test(z)) {
        const naechste = zeilen.slice(idx, idx + 3).join("\n");
        warnPoint(!aufrufIn(datei, SCHREIBER).test(naechste),
          `${datei}:${idx + 1}: ein Schreibaufruf steht hinter einer Typ-Unterdrückung.`);
      }
    });
  }
}

// ── 1b. Niemand schreibt am Speicher vorbei ─────────────────────────────────
// Der Linter (`eslint.config.js`, no-restricted-properties) hält das schon —
// mit einer Ausnahme-Liste. Hier steht, was danach noch `.setItem` rufen darf,
// damit eine neue Ausnahme nicht still dazukommt.
{
  const erlaubt = [
    { datei: LOCAL_STORE, muster: /localStorage\.setItem\(/g, grund: "die Tür selbst" },
    // Der Geräte-Tresor (0.88) liegt UNTER der Tür: er ersetzt
    // `Storage.prototype.setItem` durch die versiegelnde Fassung, hält die
    // Original-Methode fest und legt Kopf und Übernahme selbst roh ab. Jeder
    // App-Schreibvorgang kommt schon deklariert durch die Tür bei ihm an.
    { datei: "src/app/lib/vault/local-vault.ts", muster: /\.setItem\b/g, grund: "die Schicht unter der Tür (Geräte-Tresor)" },
    { datei: "src/app/lib/cloud-backup-engine.ts", muster: /\bstore\.setItem\(/g, grund: "KVStore.setItem nimmt selbst die Marke" },
    { datei: "src/i18n/i18n.ts", muster: /sessionStorage\.setItem\(/g, grund: "sessionStorage" },
    { datei: "src/app/hooks/use-child-actions.ts", muster: /sessionStorage\.setItem\(/g, grund: "sessionStorage" },
    { datei: "src/app/screen-chunks.ts", muster: /sessionStorage\.setItem\(/g, grund: "sessionStorage" },
    { datei: "src/app/lib/ui-restore.ts", muster: /sessionStorage\.setItem\(/g, grund: "sessionStorage (Lauf-Zeichen, 4872)" },
  ];
  let direkt = 0;
  for (const [datei, c] of code) {
    const alle = [...c.matchAll(/\.setItem\b/g)].length;
    if (!alle) continue;
    const regel = erlaubt.find((e) => e.datei === datei);
    const gedeckt = regel ? [...c.matchAll(regel.muster)].length : 0;
    direkt += alle;
    warnPoint(alle <= gedeckt,
      `${datei}: ${alle - gedeckt} Aufruf(e) von \`.setItem\` ausserhalb der Speicher-Tür — ` +
        "writeLocal/writeLocalBackground mit einem deklarierten Schlüssel benutzen.");
  }
  warnPoint(direkt > 0, "Kein einziges `.setItem` gefunden — dann misst dieser Abschnitt nichts.");
  const kv = code.get("src/app/lib/cloud-backup-engine.ts") ?? "";
  warnPoint(/setItem\(key:\s*LocalKey,/.test(kv), "cloud-backup-engine.ts: KVStore.setItem nimmt keinen LocalKey mehr — die Sicherung schriebe an der Tür vorbei.");
}

// ── 2./3. Die Deklarationen ──────────────────────────────────────────────────
const deklariert = new Map(); // Name/Präfix → [{datei, reach, family}]
let geprueft = 0;
for (const [datei, c] of code) {
  if (datei === LOCAL_STORE) continue;
  for (const m of c.matchAll(aufrufIn(datei, [...HERSTELLER, ...FAMILIEN]))) {
    // `import { localKey }` und Typ-Stellen haben keine Klammer dahinter.
    const args = argumente(c, m.index + m[0].length);
    const wo = `${datei}:${c.slice(0, m.index).split("\n").length}`;
    warnPoint(args && args.length === 2, `${wo}: ${m[1]}(…) mit ${args?.length ?? "?"} Argumenten — erwartet Name und Reichweite.`);
    if (!args || args.length !== 2) continue;
    geprueft++;
    const name = textWert(datei, args[0]);
    warnPoint(name != null && name.length >= 4,
      `${wo}: der Schlüssel-Name „${args[0].slice(0, 60)}" lässt sich nicht auf einen festen Text zurückführen — dieser Lauf kann für ihn nichts zusagen.`);
    const f = felder(datei, args[1]);
    warnPoint(f != null, `${wo}: die Reichweite „${args[1].slice(0, 60)}" ist kein lesbares Objekt.`);
    if (!f || !name) continue;
    const art = f.stays ? "stays" : f.travels ? "travels" : null;
    warnPoint(art != null, `${wo} (${name}): Reichweite ohne \`stays\` oder \`travels\`.`);
    const wert = f[art] ? textWert(datei, f[art]) : null;
    let satz = null;
    if (art === "stays") satz = f.why ? textWert(datei, f.why) : null;
    else if (wert === "pot") satz = f.pot ? textWert(datei, f.pot) : null;
    else satz = f.how ? textWert(datei, f.how) : null;
    if (art === "travels" && wert === "pot") {
      warnPoint(satz != null && /^[a-z][a-z0-9_]*$/.test(satz), `${wo} (${name}): „reist per Topf" ohne lesbaren Topf-Namen.`);
    } else {
      warnPoint(satz != null && satz.trim().length >= MIN_GRUND,
        `${wo} (${name}): die Antwort „${art}: ${wert}" trägt keinen Satz (mind. ${MIN_GRUND} Zeichen) — ` +
          "eine erzwungene Marke ohne Grund ist eine erzwungene Leerstelle.");
    }
    if (!deklariert.has(name)) deklariert.set(name, []);
    deklariert.get(name).push({ datei: wo, art, wert, family: FAMILIEN.includes(exportNameVon(datei, m[1])) });
  }
}

warnPoint(geprueft >= 200, `Deklarationen gefunden: ${geprueft} (erwartet: mehrere hundert) — sonst misst der Rest nichts.`);

for (const [name, stellen] of deklariert) {
  warnPoint(stellen.length === 1,
    `Schlüssel „${name}" ist ${stellen.length}-mal deklariert (${stellen.map((s) => s.datei).join(", ")}) — ` +
      "zwei Antworten auf dieselbe Frage. Einmal deklarieren und die Konstante importieren.");
}

// Eine Familie darf keinen einzeln deklarierten Schlüssel verschlucken, der
// anders antwortet — sonst hängt die Antwort davon ab, wer zuerst fragt.
const familien = [...deklariert].filter(([, s]) => s[0].family);
for (const [praefix, [fam]] of familien) {
  for (const [name, [st]] of deklariert) {
    if (name === praefix || !name.startsWith(praefix)) continue;
    // Eine längere FAMILIE in einer kürzeren ist erlaubt: `localKeyReach` nimmt
    // den längsten passenden Anfang, die Antwort ist also eindeutig
    // (`aregoland_room_tasks_pending_` in `aregoland_room_tasks_`).
    if (st.family) continue;
    warnPoint(st.art === fam.art && st.wert === fam.wert,
      `„${name}" (${st.art}: ${st.wert}) liegt in der Familie „${praefix}" (${fam.art}: ${fam.wert}) und antwortet anders.`);
  }
}

// ── `unserved`: ein Bestand, der nur schrumpfen darf ────────────────────────
// Die ehrliche Antwort „gehört einem Menschen, aber nichts trägt es". Ohne diese
// Liste wäre sie der bequeme Ausweg für jede neue Funktion: die Frage wäre
// beantwortet und die Lücke trotzdem neu. Mit ihr gilt: was hier steht, ist
// gemessener Bestand (1685, einzeln belegt in Card 2.7.12); was dazukommt, wird
// rot. Wird eine Lücke geschlossen, fällt ihr Eintrag hier weg — steht er noch
// da, obwohl der Schlüssel inzwischen reist, wird der Lauf ebenfalls rot, damit
// die Liste nicht still veraltet.
const UNBEDIENT_BESTAND = new Set(JSON.parse(fs.readFileSync(new URL("./local-key-unserved.json", import.meta.url), "utf8")));
warnPoint(UNBEDIENT_BESTAND.size > 0, "Die Bestands-Liste der unbedienten Schlüssel ist leer oder fehlt — dann misst dieser Abschnitt nichts.");
if (process.env.LOCAL_KEY_LIST_UNSERVED) {
  console.log(JSON.stringify([...deklariert].filter(([, [st]]) => st.art === "stays" && st.wert === "unserved").map(([n]) => n).sort(), null, 2));
}
for (const [name, [st]] of deklariert) {
  if (st.art !== "stays" || st.wert !== "unserved") continue;
  warnPoint(UNBEDIENT_BESTAND.has(name),
    `${st.datei} (${name}): antwortet „gehört einem Menschen, aber nichts trägt es". Das ist für den BESTAND ` +
      "gedacht, nicht für eine neue Funktion — bau den Weg (einen Topf), oder begründe, warum es auf dem Gerät bleibt.");
}
for (const name of UNBEDIENT_BESTAND) {
  const st = deklariert.get(name)?.[0];
  warnPoint(st != null && st.art === "stays" && st.wert === "unserved",
    `local-key-unserved.json nennt „${name}", der Schlüssel antwortet aber nicht mehr „unserved" (${st ? `${st.art}: ${st.wert}` : "nicht deklariert"}). ` +
      "Ist die Lücke geschlossen: Eintrag streichen.");
}

for (const name of MUSS_REISEN) {
  const st = deklariert.get(name)?.[0];
  warnPoint(st != null, `Schutz-Schalter „${name}" ist nirgends deklariert — Name geändert? Dann hier nachziehen.`);
  if (st) warnPoint(st.art === "travels",
    `Schutz-Schalter „${name}" ist als „${st.art}: ${st.wert}" deklariert. Ein Schutz, der nur auf einem ` +
      "Gerät gilt, ist keiner — das andere bliebe auf dem offenen Zustand stehen (P16).");
}

// ── 4. Der Umzugs-Griff ──────────────────────────────────────────────────────
{
  let umzuege = 0;
  for (const [datei, c] of code) {
    if (datei === LOCAL_STORE) continue;
    const n = [...c.matchAll(aufrufIn(datei, UMZUG))].length;
    if (!n) continue;
    umzuege += n;
    const e = UMZUG_ERLAUBT.find((x) => x.datei === datei);
    warnPoint(e != null,
      `${datei}: benutzt movedLocalKey — der Griff legt FREMDE, vorhandene Schlüssel zurück. ` +
        "Für einen eigenen Schlüssel localKey/localKeyFamily mit Reichweite nehmen; ist es wirklich ein Umzug, " +
        "mit Grund in UMZUG_ERLAUBT eintragen.");
  }
  warnPoint(umzuege >= UMZUG_ERLAUBT.length, `Der Umzugs-Griff steht ${umzuege}-mal im Baum — weniger als Einträge in UMZUG_ERLAUBT.`);
  for (const e of UMZUG_ERLAUBT) {
    const c = quelle.get(e.datei);
    warnPoint(c != null, `UMZUG_ERLAUBT nennt ${e.datei} — die Datei gibt es nicht (mehr).`);
    if (!c) continue;
    warnPoint(aufrufIn(e.datei, UMZUG).test(code.get(e.datei)), `UMZUG_ERLAUBT nennt ${e.datei}, dort steht aber kein Umzugs-Griff mehr — Eintrag entfernen.`);
    for (const v of e.verlangt) {
      warnPoint(c.includes(v), `Die Umzugs-Ausnahme für ${e.datei} steht auf „${v}" — das ist dort weg. Der Grund („${e.grund}") trägt nicht mehr.`);
    }
  }
}

// ── 5. Und das VERHALTEN der Tür ─────────────────────────────────────────────
{
  const speicher = new Map();
  let setzen = 0;
  let voll = false;
  globalThis.localStorage = {
    getItem: (k) => (speicher.has(k) ? speicher.get(k) : null),
    setItem: (k, v) => { setzen++; if (voll) { const e = new Error("quota"); e.name = "QuotaExceededError"; throw e; } speicher.set(k, String(v)); },
    removeItem: (k) => speicher.delete(k),
    clear: () => speicher.clear(),
    key: (i) => Array.from(speicher.keys())[i] ?? null,
    get length() { return speicher.size; },
  };
  const ls = await import("../src/app/lib/local-store.ts");

  const k = ls.localKey("aregoland_probe_reach", { stays: "cache", why: "Probe dieses Prüflaufs, nie im Baum." });
  ok(k === "aregoland_probe_reach", "localKey gibt zur Laufzeit nicht den Namen zurück — lesen und löschen gingen daneben.");
  ok(ls.writeLocal(k, "1") === true && speicher.get("aregoland_probe_reach") === "1", "writeLocal legt über einen deklarierten Schlüssel nichts ab.");
  ok(ls.localKeyReach("aregoland_probe_reach")?.stays === "cache", "localKeyReach kennt die eben deklarierte Reichweite nicht.");

  const fam = ls.localKeyFamily("aregoland_probe_fam_", { travels: "pot", pot: "probe" });
  ok(fam("r1") === "aregoland_probe_fam_r1", "localKeyFamily baut den vollen Schlüssel nicht.");
  ok(ls.localKeyReach("aregoland_probe_fam_r1")?.travels === "pot", "localKeyReach findet ein Familien-Mitglied nicht.");

  // Zwei verschiedene Antworten auf denselben Namen sind laut.
  const echteAusgabe = console.error;
  let laut = 0;
  console.error = () => { laut++; };
  ls.localKey("aregoland_probe_reach", { stays: "device", why: "absichtlich widersprüchliche Probe." });
  ls.localKey("aregoland_probe_reach", { stays: "device", why: "absichtlich widersprüchliche Probe." });
  console.error = echteAusgabe;
  ok(laut === 1, `Eine widersprüchliche zweite Deklaration meldet sich ${laut}-mal (erwartet: 1, die gleichlautende dritte schweigt).`);

  // Der Hintergrund-Weg bewegt den Zähler des Verteilers NICHT — dafür gibt es ihn.
  voll = true;
  const vor = ls.localWriteRejections();
  const bg = ls.writeLocalBackground(k, "2");
  ok(bg === false, "writeLocalBackground meldet eine Ablehnung nicht.");
  ok(ls.localWriteRejections() === vor, "writeLocalBackground zählt eine Ablehnung mit — ein Wetter-Abruf verfälschte dann einen Abgleich.");
  ok(ls.localWriteFailure(k) === null, "writeLocalBackground setzt den Merker für die Status-Karte.");
  // Gegenprobe: der ehrliche Weg zählt sehr wohl.
  ok(ls.writeLocal(k, "3") === false && ls.localWriteRejections() === vor + 1, "Gegenprobe: writeLocal zählt die Ablehnung nicht — dann misst die Zeile darüber nichts.");
  voll = false;
  ok(setzen >= 3, "Der Probe-Speicher wurde gar nicht angefasst.");
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
for (const f of fehler) console.error("FAIL:", f);
const arten = {};
for (const [, [s]] of deklariert) { const k = `${s.art}:${s.wert}`; arten[k] = (arten[k] ?? 0) + 1; }
console.log(`\nlocal-key-reach: ${pass} ok, ${fehler.length} Fehler`);
console.log(`  deklariert: ${deklariert.size} Namen (${familien.length} Familien) · ${Object.entries(arten).sort().map(([k, n]) => `${k} ${n}`).join(" · ")}`);
process.exit(fehler.length ? 1 : 0);
