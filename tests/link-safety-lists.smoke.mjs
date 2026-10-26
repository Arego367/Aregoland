// Aufgabe 866 — Link-Sicherheitsprüfung: das lokale Listen-Feld.
//
// Zwei Dinge stehen hier auf dem Spiel:
//
//  1) KEIN HOCHROLLEN AUF DIE ELTERN-DOMAIN. Die Quell-Listen führen einzelne
//     HOSTS, und darunter sind auch stark missbrauchte Gemeinschafts-Hoster
//     (`sites.google.com`). Würde ein Treffer auf die Eltern-Domain hochgerollt,
//     wäre plötzlich jede google.com-Adresse „gefährlich" — die Warnung wäre
//     Lärm und niemand nähme sie noch ernst. Verglichen wird darum der Host
//     exakt; nur `www.` wird auf BEIDEN Seiten abgestreift.
//
//  2) KEINE FALSCHEN TREFFER AUS DEM STREUWERT-FELD. Gespeichert werden nicht
//     die Adressen, sondern zwei Streuwerte je Host (Platz + Fingerabdruck) in
//     einem Feld mit offener Adressierung. Ist das Suchen darin falsch gebaut
//     (falscher Abbruch beim freien Platz, falsche Maske), meldet die App
//     harmlose Adressen als gefährlich — schlimmer als gar keine Prüfung.
//
// Reine Rechen-Seite, kein Browser nötig (Netz/IndexedDB liegen in denselben
// Datei, werden hier aber nicht angefasst).
//
// Lauf:  npx tsx tests/link-safety-lists.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// 3642t: the rules and the field run in the core's cards module (card 7,
// part `links`) — under node it starts on first use, once awaited.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

const {
  normalizeHost,
  parseHostLine,
  hostOfUrl,
  createLinkListBuilder,
  indexHasHost,
  LINK_SAFETY_SOURCES,
} = await import("../src/app/lib/link-safety-lists.ts");

/** Baut ein Feld aus einer Host-Liste. */
const indexOf = (hosts) => {
  const b = createLinkListBuilder();
  for (const h of hosts) b.addLine(h);
  return b.finish();
};

// ── 1) Zeilen aus den Quell-Dateien ─────────────────────────────────────────
// Die URLhaus-Ausgabe beginnt mit `#`-Kopfzeilen, Phishing.Database ist nackt.
ok("Kopfzeile wird verworfen", parseHostLine("# Title: Online Malicious Domains") === null);
ok("Leerzeile wird verworfen", parseHostLine("   ") === null);
ok("Adblock-Zeile wird verworfen", parseHostLine("||boese.example^") === null);
ok("Zeile mit Pfad wird verworfen", parseHostLine("boese.example/login.php") === null);
ok("normaler Host kommt durch", parseHostLine("boese.example") === "boese.example");
ok("IPv4-Zeile kommt durch", parseHostLine("101.126.11.168") === "101.126.11.168");
ok("Ein-Wort-Zeile ohne Punkt wird verworfen", parseHostLine("localhost") === null);

// ── 2) Vergleichsform ───────────────────────────────────────────────────────
ok("Großschreibung egal", normalizeHost("Boese.Example") === "boese.example");
ok("Wurzel-Punkt fällt weg", normalizeHost("boese.example.") === "boese.example");
ok("führendes www. fällt weg", normalizeHost("www.boese.example") === "boese.example");
ok("IPv6-Klammern fallen weg", normalizeHost("[2001:db8::1]") === "2001:db8::1");

// ── 3) Host einer angezeigten Adresse ───────────────────────────────────────
ok("volle Adresse", hostOfUrl("https://boese.example/login?a=1") === "boese.example");
ok("ohne Schema", hostOfUrl("boese.example/login") === "boese.example");
ok("www. wird abgestreift", hostOfUrl("http://www.boese.example") === "boese.example");
ok("mailto wird nicht geprüft", hostOfUrl("mailto:wer@boese.example") === null);
ok("javascript wird nicht geprüft", hostOfUrl("javascript:alert(1)") === null);
ok("Leerstring", hostOfUrl("   ") === null);

// ── 4) Treffer und Nicht-Treffer ────────────────────────────────────────────
const idx = indexOf([
  "boese.example",
  "phish.beispiel.de",
  "sites.google.com",
  "101.126.11.168",
]);
ok("gelisteter Host trifft", indexHasHost(idx, hostOfUrl("https://boese.example/a/b")));
ok("harmloser Host trifft nicht", indexHasHost(idx, hostOfUrl("https://tagesschau.de")) === false);
ok("www-Form der gelisteten Adresse trifft", indexHasHost(idx, hostOfUrl("https://www.boese.example")));
ok("gelistete IP trifft", indexHasHost(idx, hostOfUrl("http://101.126.11.168:8080/x")));

// DER Punkt aus dem Kopf: kein Hochrollen, in KEINE Richtung.
ok("Geschwister-Host trifft NICHT", indexHasHost(idx, hostOfUrl("https://docs.google.com/x")) === false);
ok("Eltern-Domain trifft NICHT", indexHasHost(idx, hostOfUrl("https://google.com")) === false);
ok("Unter-Host eines gelisteten Hosts trifft NICHT", indexHasHost(idx, hostOfUrl("https://a.sites.google.com")) === false);
ok("Eltern-Domain von phish.beispiel.de trifft NICHT", indexHasHost(idx, hostOfUrl("https://beispiel.de")) === false);

// ── 5) Doppelte Zeilen fallen zusammen ──────────────────────────────────────
const dup = indexOf(["a.example", "a.example", "b.example", "www.a.example"]);
ok("Doppelte zählen einmal (auch die www-Form)", dup.count === 2);

// ── 6) Leeres Feld meldet nie einen Treffer ─────────────────────────────────
const leer = indexOf(["# nur eine Kopfzeile"]);
ok("leeres Feld: kein Treffer", indexHasHost(leer, "boese.example") === false);

// ── 7) Großer Bestand: alle Treffer da, keine falschen ──────────────────────
// Das Feld muss bei realistischer Größe (rund 400.000 Hosts liefert die echte
// Liste) sowohl vollständig als auch still sein.
const N = 60_000;
const drin = [];
for (let i = 0; i < N; i++) drin.push(`host-${i}.gefahr-${i % 977}.example`);
const gross = indexOf(drin);
ok(`großes Feld zählt ${N} Hosts`, gross.count === N);

let fehlend = 0;
for (const h of drin) if (!indexHasHost(gross, h)) fehlend++;
ok("großes Feld: kein gelisteter Host fehlt", fehlend === 0);

let falsch = 0;
for (let i = 0; i < N; i++) {
  if (indexHasHost(gross, `sauber-${i}.harmlos-${i % 977}.example`)) falsch++;
}
ok(`großes Feld: keine falschen Treffer (${falsch} von ${N})`, falsch === 0);

// ── 8) Quellen bleiben schlüsselfrei ────────────────────────────────────────
// Freigegeben sind genau zwei Quellen, und beide müssen OHNE eingebauten
// Schlüssel/Konto erreichbar sein — sonst ist die Bauart aus 838k gebrochen.
ok("genau zwei Quellen", LINK_SAFETY_SOURCES.length === 2);
ok(
  "keine Quelle trägt einen Schlüssel in der Adresse",
  LINK_SAFETY_SOURCES.every(s => !/[?&](key|auth|token|api)/i.test(s.upstream)),
);
ok(
  "alle Anbieter über https",
  LINK_SAFETY_SOURCES.every(s => s.upstream.startsWith("https://")),
);
// 3410: das Gerät lädt über unseren EU-Server (link-lists-proxy.js), nie direkt
// beim Anbieter — sonst sähen GitHub/GitLab (USA) IP, Gerätekennung und Zeit.
ok(
  "jede Quelle lädt über /lists/<id> bei uns",
  LINK_SAFETY_SOURCES.every(s => s.url.endsWith(`/lists/${s.id}`) && !/githubusercontent|gitlab\.io/.test(s.url)),
);

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
