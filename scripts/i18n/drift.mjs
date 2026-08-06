#!/usr/bin/env node
// drift.mjs — wiederholbare Drift-Prüfung einer Locale-Datei gegen de.json (Aufgabe 840, CEO-Auflage 840ao).
//
// Findet die Textsorte, die verify.mjs NICHT sehen kann: Werte, die sauber in der
// Zielsprache stehen, aber inhaltlich zu einem ALTEN de-Stand gehören (de wurde
// später umformuliert, die Übersetzung blieb).
//
//   node ${WORK}/drift.mjs <lang> [--chunks N] [--only-critical] [--quiet]
//
// Ausgabe:
//   ${WORK}/drift_<lang>_1..N.tsv   marker <TAB> key <TAB> de <TAB> loc   (Futter für die Prüf-Helfer)
//   ${WORK}/drift_<lang>.json       maschinenlesbarer Befund
// Rückgabe-Code 0 = nichts zu prüfen, 1 = Kandidaten vorhanden.
import fs from "fs";
import { DIR, flatten, WORK } from "./lib.mjs";

const [lang, ...argv] = process.argv.slice(2);
if (!lang) { console.error("Aufruf: node drift.mjs <lang> [--chunks N] [--only-critical] [--quiet]"); process.exit(2); }
const arg = (n, d) => { const i = argv.indexOf(n); return i < 0 ? d : argv[i + 1]; };
const CHUNKS = Number(arg("--chunks", 3));
const ONLY_CRIT = argv.includes("--only-critical");
const ALL = argv.includes("--all");
const QUIET = argv.includes("--quiet");

const de = flatten(JSON.parse(fs.readFileSync(`${DIR}/de.json`, "utf8")));
const en = flatten(JSON.parse(fs.readFileSync(`${DIR}/en.json`, "utf8")));
const loc = flatten(JSON.parse(fs.readFileSync(`${DIR}/${lang}.json`, "utf8")));

// ── Klasse KRITISCH: Texte, die eine Aussage über das Produkt machen ────────────
// Ein falscher Wolke-Begriff ist Kosmetik; ein falscher Datenschutz-Satz ist eine
// falsche Produkt-Aussage. Die hier gehen in JEDER Sprache in Block 1.
const CRIT_KEY = /Privacy|privacy|[Ii]mprint|gdpr|Gdpr|GDPR|dsgvo|Dsgvo|terms|Terms|legal|Legal|[Ss]upport|reset|Reset|deleteAccount|accountDelete|security|Security|encrypt|Encrypt|e2e|E2E|[Ss]ignature|checksum|Checksum|aregolandId|AregolandId|alId|AlId|fsk|Fsk|FSK|eudi|Eudi|EUDI|iban|Iban|IBAN|sub[A-Z]|[Pp]ayment|[Bb]illing|[Dd]ownload/;
// ACHTUNG: \b ist ASCII — „\böffentlich" matcht NIE (ö ist für \b kein Wortzeichen).
// Darum durchgehend Unicode-Lookarounds statt \b.
const W = (body) => new RegExp(`(?<!\\p{L})(?:${body})(?!\\p{L})`, "u");
const Wg = (body) => new RegExp(`(?<!\\p{L})(?:${body})(?!\\p{L})`, "gu");
const CRIT_TEXT = W("Server|Servern|speichert|gespeichert|speichern|verschlüsselt|Verschlüsselung|Ende-zu-Ende|anonym|öffentlich|Öffentlich|Dritte|weitergegeben|[Pp]rotokolle?|IP-Adressen?|unwiderruflich|endgültig|Kündigung|gekündigt|signiert|Signatur|Prüfsumme|Wallet|Hash|gelöscht|löscht");
const isProse = (s) => typeof s === "string" && s.trim().length >= 40;
const isCritical = (k) => (CRIT_KEY.test(k) && isProse(de[k])) || (isProse(de[k]) && CRIT_TEXT.test(de[k]));

// ── Signale, die Drift verraten, ohne die Zielsprache zu können ─────────────────
const tokens = (s) => (String(s).match(/\{\{[^}]+\}\}/g) || []).sort().join("|");
// Zahlen überleben jede Übersetzung: "max. 150 MB" bleibt 150. Fehlt die Zahl im
// Zielwert oder steht dort eine andere, ist der Text von einem anderen de-Stand.
const numbers = (s) => (String(s).match(/\d+(?:[.,]\d+)?/g) || []).filter((n) => n.length <= 6);
// Domains/URLs ebenso — "forgejo.aregoland.de" war der Beleg bei fi.
const domains = (s) => (String(s).match(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\.[a-z]{2,}\b/gi) || []).map((d) => d.toLowerCase());
// Lateinische Fremdwörter, die in KEINER Sprache Zielsprache sind (Marken raus).
const BRAND = /^(AL-ID|FSK|EUDI|P2P|PIN|IBAN|QR|S3|WebDAV|CORS|Hetzner|NextCloud|MLS|LiveKit|coturn|RFC|Nginx|Open-Meteo|WebRTC|AES-256-GCM|ECDH|GDPR|DSGVO|Nest|Petrol|Premium|Bucket|Co-Host|Shortcode|OGS|Hort|World|Aregoland|Arego|Android|iOS|Google|Apple|Play|Store|Forgejo|SHA256SUMS|APK|AAB|URL|VPN|NAT|TURN|ICE|JSON|ZIP|CSV|PDF|PNG|WEBP|MB|GB|KB|TB|km|kmh|hPa|UV|EAQI|DMI|ARD|ZDF|Podcast|Video|Audio|Chat|Online|Offline|Status|Admin|E-Mail|Wallet|Hash|Cert|Pinning|Integrity|Keystore|Channel|Info|Endpoint|Region|Backup|Nudge|Token|Signal|MFA|TOTP)$/i;
const ENGLISH_PROSE = Wg("the|and|with|will|your|you|this|that|from|have|been|are|can|not|for|please|when|which|there|they|would|should|could|about|into|only|also|more|than|other|each|every|is|it");
const GERMAN_PROSE = Wg("nicht|werden|wird|deine[nmrs]?|deiner|kannst|kann|können|oder|und|mit|für|von|dem|der|die|das|ist|sind|auf|beim|einen|eine[nmrs]?|wenn|dann|noch|schon|wie|hier|alle[nsr]?|bitte|über|für");

const isLatinScript = (() => {
  // Zielsprache lateinisch? Dann greifen die Prosa-Wortlisten nicht als Sprach-Test.
  let lat = 0, non = 0;
  for (const v of Object.values(loc)) {
    if (typeof v !== "string") continue;
    for (const ch of v) { if (/[a-zA-ZÀ-ÿĀ-ſ]/.test(ch)) lat++; else if (/[^\s\d\p{P}\p{S}]/u.test(ch)) non++; }
  }
  return lat > non;
})();

const findings = [];
for (const [k, dv] of Object.entries(de)) {
  const lv = loc[k], ev = en[k];
  if (typeof dv !== "string" || typeof lv !== "string" || !dv.trim() || !lv.trim()) continue;
  const sig = [];

  if (lv === dv) sig.push("gleich-de");
  if (ev !== undefined && lv === ev && ev !== dv) sig.push("gleich-en");
  if (tokens(lv) !== tokens(dv)) sig.push("token");

  const dn = numbers(dv), ln = numbers(lv);
  const missingNum = dn.filter((n) => !ln.includes(n));
  const extraNum = ln.filter((n) => !dn.includes(n));
  if (missingNum.length || extraNum.length) sig.push(`zahl(${missingNum.join(",") || "-"}≠${extraNum.join(",") || "-"})`);

  // Nur der starke Fall: die Übersetzung nennt eine Adresse, die im Deutschen gar
  // nicht vorkommt (fi trug „forgejo.aregoland.de", de nennt keine Adresse mehr).
  // Beispiel-Domains werden absichtlich lokalisiert (beispiel.de -> esimerkki.fi) —
  // die dürfen abweichen, solange de überhaupt eine nennt.
  const dd = domains(dv), ld = domains(lv);
  if (dd.length === 0 && ld.length) sig.push(`domain(${ld.join(",")})`);

  if (dv.length >= 25) { const r = lv.length / dv.length; if (r < 0.45 || r > 2.2) sig.push(`länge(${r.toFixed(2)})`); }

  // Fremdsprache im Wert
  if (!isLatinScript) {
    const latWords = (lv.match(/[A-Za-z][A-Za-z'’-]{2,}/g) || []).filter((w) => !BRAND.test(w));
    if (latWords.length >= 2) sig.push(`latein(${latWords.slice(0, 4).join(" ")})`);
  } else {
    const eh = (lv.match(ENGLISH_PROSE) || []).length, gh = (lv.match(GERMAN_PROSE) || []).length;
    // nur melden, wenn die Quelle das Wort NICHT selbst liefert (de-Text enthält dt. Wörter naturgemäß)
    if (eh >= 3 && (en[k] === undefined || lv !== en[k])) sig.push(`englisch(${eh})`);
    if (gh >= 3 && lv !== dv) sig.push(`deutsch(${gh})`);
  }

  const crit = isCritical(k);
  if (sig.length || crit) findings.push({ key: k, crit, sig, de: dv, loc: lv });
}

const critical = findings.filter((f) => f.crit);
const signalled = findings.filter((f) => !f.crit && f.sig.length);
// --all: auch die unauffälligen Werte mitgeben. Kurze Etiketten („Räume", „Nach
// Beitrittsdatum") driften genauso, liefern aber kein maschinelles Signal — die
// findet nur ein Helfer, der sie liest.
let rest = [];
if (ALL) {
  const seen = new Set([...critical, ...signalled].map((f) => f.key));
  rest = Object.entries(de)
    .filter(([k, dv]) => !seen.has(k) && typeof dv === "string" && dv.trim() && typeof loc[k] === "string" && loc[k].trim())
    .map(([k, dv]) => ({ key: k, crit: false, sig: [], de: dv, loc: loc[k] }));
}
const out = ONLY_CRIT ? critical : [...critical, ...signalled, ...rest];
const skipped = Object.keys(de).filter((k) => typeof de[k] === "string" && de[k].trim()).length - out.length;

fs.writeFileSync(`${WORK}/drift_${lang}.json`, JSON.stringify({ lang, critical: critical.length, signalled: signalled.length, rest: rest.length, findings: out }, null, 1));

const line = (f) => `${f.crit ? "KRITISCH" : f.sig.join("+")}\t${f.key}\t${f.de.replace(/\t/g, " ")}\t${f.loc.replace(/\t/g, " ")}`;
const per = Math.ceil(out.length / CHUNKS) || 1;
const files = [];
for (let i = 0; i < CHUNKS && i * per < out.length; i++) {
  const p = `${WORK}/drift_${lang}_${i + 1}.tsv`;
  fs.writeFileSync(p, out.slice(i * per, (i + 1) * per).map(line).join("\n") + "\n");
  files.push(p);
}

if (!QUIET) {
  console.log(`[${lang}] Schrift: ${isLatinScript ? "lateinisch" : "nicht-lateinisch"} | KRITISCH ${critical.length} | mit Signal ${signalled.length}${ALL ? ` | ohne Signal ${rest.length}` : ""} | Blöcke ${files.length}`);
  if (skipped > 0) console.log(`  NICHT geprüft: ${skipped} Schlüssel (mit --all einschließen)`);
  const byS = {};
  for (const f of signalled) for (const s of f.sig) { const t = s.replace(/\(.*/, ""); byS[t] = (byS[t] || 0) + 1; }
  console.log("  Signale:", Object.entries(byS).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s}=${n}`).join(" ") || "keine");
  files.forEach((p) => console.log("  →", p));
}
process.exit(out.length ? 1 : 0);
