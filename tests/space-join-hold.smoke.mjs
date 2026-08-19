// Zurückgehaltene Beitritts-Zusagen — die Kehrseite des Empfangs-Riegels.
//
// Der Riegel im `join_response`-Handler nimmt eine Zusage nur an, wenn auf
// diesem Gerät die Marke einer eigenen Anfrage liegt (`aregoland_pending_join_
// requests`). Beim Kind unter FSK 12 entsteht diese Marke aber erst, wenn die
// signierte Verwalter-Zustimmung ankommt — beim Server steht die Anfrage schon,
// seit der Verwalter zugestimmt hat. In diesem Fenster trifft eine ECHTE Zusage
// ein Gerät ohne Marke. Sie wird darum gehalten statt verworfen und mit der
// Zustimmung eingelöst.
//
// Der Test sichert ab:
//   • Der Halte-Speicher: Rundlauf, Herausnehmen räumt weg, je Haus nur die
//     jüngste, Deckel, Frist, unlesbarer Speicher.
//   • Die Frist RELATIV gerechnet (kein festes Datum im Test — das stürbe auf
//     den Tag genau, an dem die TTL es einholt).
//   • Als Quell-Prüfung, weil der Zweig in einem React-Hook sitzt: gehalten wird
//     nur mit eigenem Beitritts-Wunsch, aufgeschlossen wird NUR mit der
//     Zustimmung (`loadPendingRequests`), und der Zweig räumt nach.
//
// Läuft als:  npx tsx tests/space-join-hold.smoke.mjs

// ── Browser-Globals + localStorage-Shim (vor den Imports) ────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

import { readFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const src = (rel) => readFileSync(path.join(root, rel), "utf8");

const { holdJoinResponse, takeHeldJoinResponse } = await import("../src/app/lib/spaces-api.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

const HELD_KEY = "aregoland_held_join_responses";
const DAY = 24 * 60 * 60 * 1000;
const resp = (spaceId, extra = {}) => ({ type: "join_response", space_id: spaceId, action: "approve", ...extra });

// ── Rundlauf ────────────────────────────────────────────────────────────────
store.clear();
holdJoinResponse("haus-a", resp("haus-a", { sealed: "enc:pw1:abc" }));
const back = takeHeldJoinResponse("haus-a");
ok(back !== null && back.space_id === "haus-a", "gehaltene Zusage kommt zurück");
ok(back?.sealed === "enc:pw1:abc", "sie kommt UNVERÄNDERT zurück (der versiegelte Blob bleibt dran)");
ok(takeHeldJoinResponse("haus-a") === null, "Herausnehmen räumt sie weg — kein zweites Einlösen");

// ── Fremdes Haus ────────────────────────────────────────────────────────────
store.clear();
holdJoinResponse("haus-a", resp("haus-a"));
ok(takeHeldJoinResponse("haus-b") === null, "ein anderes Haus löst die gehaltene Zusage nicht ein");
ok(takeHeldJoinResponse("haus-a") !== null, "und sie liegt danach noch da");

// ── Je Haus nur die jüngste ─────────────────────────────────────────────────
store.clear();
holdJoinResponse("haus-a", resp("haus-a", { marke: "alt" }));
holdJoinResponse("haus-a", resp("haus-a", { marke: "neu" }));
ok(JSON.parse(store.get(HELD_KEY)).length === 1, "zweimal dasselbe Haus legt keinen zweiten Eintrag an");
ok(takeHeldJoinResponse("haus-a")?.marke === "neu", "die jüngste Antwort gewinnt (die ältere ist überholt)");

// ── Deckel ──────────────────────────────────────────────────────────────────
store.clear();
for (let i = 0; i < 20; i++) holdJoinResponse(`haus-${i}`, resp(`haus-${i}`));
const gedeckelt = JSON.parse(store.get(HELD_KEY));
ok(gedeckelt.length === 8, `der Deckel greift (${gedeckelt.length} statt 20 Einträge)`);
ok(takeHeldJoinResponse("haus-19") !== null, "die jüngsten bleiben liegen");
ok(takeHeldJoinResponse("haus-0") === null, "die ältesten fallen heraus");

// ── Frist: relativ gerechnet, nie gegen ein festes Datum ────────────────────
store.clear();
const stale = Date.now() - 31 * DAY;
store.set(HELD_KEY, JSON.stringify([{ space_id: "haus-alt", held_at: stale, msg: resp("haus-alt") }]));
ok(takeHeldJoinResponse("haus-alt") === null, "eine Zusage älter als die Frist wird nicht mehr eingelöst");
ok(!store.has(HELD_KEY), "und sie wird dabei von der Platte geräumt, nicht nur übersprungen");

store.clear();
const frisch = Date.now() - 29 * DAY;
store.set(HELD_KEY, JSON.stringify([{ space_id: "haus-jung", held_at: frisch, msg: resp("haus-jung") }]));
ok(takeHeldJoinResponse("haus-jung") !== null, "knapp innerhalb der Frist zählt sie noch");

// ── Unlesbarer / verbogener Speicher ────────────────────────────────────────
store.clear();
store.set(HELD_KEY, "{kein json");
ok(takeHeldJoinResponse("haus-a") === null, "unlesbarer Speicher wirft nicht, er liefert nichts");
store.set(HELD_KEY, JSON.stringify({ nicht: "eine Liste" }));
ok(takeHeldJoinResponse("haus-a") === null, "ein Objekt statt einer Liste ebenfalls nicht");
store.set(HELD_KEY, JSON.stringify([{ space_id: "haus-a" }, null, "text", { space_id: "haus-a", held_at: "gestern", msg: {} }]));
ok(takeHeldJoinResponse("haus-a") === null, "Einträge ohne Zeitstempel/Inhalt zählen nicht als gehaltene Zusage");

// ── Quell-Prüfung: der Zweig im Hook ────────────────────────────────────────
// Der `join_response`-Handler ist ein React-Hook und hier nicht fahrbar. Diese
// Prüfungen halten fest, WORAN der Riegel hängt — damit ein Entfernen auffällt,
// statt still zu regressieren.
const hook = src("src/app/hooks/use-inbox-listener.ts");

const haltezweig = hook.match(/if \(!loadPendingRequests\(\)\.some\(r => r\.space_id === msg\.space_id\)\) \{[\s\S]{0,400}?\n\s*\}/);
ok(!!haltezweig, "der Empfangs-Riegel prüft weiterhin die Marke (`loadPendingRequests`)");
ok(!!haltezweig && /hasSpaceJoinWish\(msg\.space_id\)/.test(haltezweig[0]),
  "ohne Marke wird nur gehalten, wenn ein EIGENER Beitritts-Wunsch dieses Geräts vorliegt");
ok(!!haltezweig && /holdJoinResponse\(/.test(haltezweig[0]) && /\breturn\b/.test(haltezweig[0]),
  "gehalten heißt gehalten: der Zweig steigt danach aus, das Haus wird NICHT angelegt");

// Aufschließen: `takeHeldJoinResponse` darf nur hinter der Marke stehen — der
// Wunsch allein überlebt eine Ablehnung des Verwalters und wäre sonst der Weg
// an dessen „nein" vorbei.
const einloeser = hook.match(/const held = loadPendingRequests\(\)[\s\S]{0,200}?takeHeldJoinResponse\(/);
ok(!!einloeser, "eingelöst wird nur, wenn die Marke liegt — die setzt allein die geprüfte Zustimmung");
ok(!/hasSpaceJoinWish[\s\S]{0,200}?takeHeldJoinResponse\(/.test(hook),
  "der Beitritts-Wunsch schließt NIRGENDS eine gehaltene Zusage auf");

const zustimmung = hook.match(/handleChildSpaceJoinApproved\(msg\)\.then\([\s\S]*?\)\.catch\(/);
ok(!!zustimmung && /\n\s*if \(alreadyMember\) \{/.test(zustimmung[0]),
  "eine erneut zugestellte Zustimmung für ein Haus, in dem das Kind schon ist, wird erkannt");
ok(!!zustimmung && /removePendingRequest\(approvedSpaceId\)/.test(zustimmung[0]),
  "und räumt die Marke ab, statt eine Anfrage-Anzeige zu hinterlassen, die nie auflöst");

// ── Die Marke gehört in die Sicherung, die gehaltene Zusage nicht ───────────
const backup = src("src/app/lib/cloud-backup-engine.ts");
const spacesGruppe = backup.match(/^ {2}spaces: \{ keys: \[[^\]]*\]/m);
ok(!!spacesGruppe && spacesGruppe[0].includes("'aregoland_pending_join_requests'"),
  "die Marke liegt in der Cloud-Sicherung (sonst verliert ein neu aufgesetzter Browser die Zusage still)");
ok(!backup.includes("aregoland_held_join_responses"),
  "die gehaltene Zusage bleibt draußen — Laufzeit-Zustand mit eigener Frist");

console.log(failed === 0 ? "\nALLE TESTS GRÜN" : `\n${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
