// Das Ende am GEGENSTAND in der Kind→Verwalter-Bridge (1874 G, Card 0.80).
//
// WAS ER ERSETZT. Diese Warteschlange hatte gar kein Ende: gemessen (1874c) lag
// dieselbe Meldung nach zehn Jahren und zwei echten Laeufen unveraendert da.
// Eine UHR bekommt sie bewusst nicht — der Grund steht als `GUARDIAN_RELAY_EXPIRY`
// im Quelltext, in demselben Typ, in dem jede Sorte der Zustell-Tabelle ihre
// Frist traegt. Was sie bekommen hat, ist das Ende, das zu ihr passt: faellt weg,
// WORUM eine Meldung bittet, geht die Meldung mit.
//
// DIE ZUSICHERUNGEN:
//
//  1. **Jede Sorte ist beantwortet.** Die Sorten werden aus `parent-inbox.ts` und dem Kern (`parent_inbox.rs`)
//     ABGELEITET, nicht abgeschrieben; jede muss in `relayObjectGone` vorkommen
//     — als eigener Fall oder namentlich in der Begruendung, warum sie behalten
//     wird. Eine neue Sorte, die niemand einordnet, macht diesen Lauf rot statt
//     still im `default` zu verschwinden.
//  2. **Die echten Enden werden GEFAHREN**, am echten Flush: eine
//     zurueckgezogene Haus-Bitte verschwindet, und eine alte Stufen-Bitte (es
//     gibt sie seit 2990 nicht mehr) und eine alte Kalender-Bitte (seit 3791)
//     gehen mit.
//  3. **Die Gegenproben, ohne die 2 nichts hiesse:** eine laufende Bitte bleibt,
//     eine Bitte OHNE Wunsch-Eintrag bleibt (das ist auch der Fall „der Speicher
//     hat den Wunsch nicht angenommen"), und eine reine Meldung bleibt immer.
//  4. **Die Frist-Aussage selbst**: beide Bridge-Richtungen sagen `ends:
//     "event"` und nennen das Ereignis — ein „keine Frist" ohne Grund waere
//     keine Antwort (**P14**).
//
// Laeuft als:  npx tsx tests/guardian-relay-gegenstand.smoke.mjs
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const __dirname = dirname(fileURLToPath(import.meta.url));
const LIB = resolve(__dirname, "../src/app/lib");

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const KIND = "c1c1c1c1c1c1c1c1c1c1c1c1";
const VERWALTER = "dddddddddddddddddddddddd";
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: KIND, keyType: "jwk", guardians: [VERWALTER] }));

const relay = await import("../src/app/lib/guardian-relay-outbox.ts");
const wuensche = await import("../src/app/lib/space-join-guardian.ts");

// ── 1) Jede Sorte ist beantwortet — abgeleitet, nicht abgeschrieben ─────────
{
  // 4456aa–ad: the reports are built in the core now (`parent_inbox.rs`,
  // `o.set("t", Jv::s("…"))`); what is still built on the web stays in
  // `parent-inbox.ts` (`t: "…"`). Both are read, so no kind drops out unseen.
  const inbox = readFileSync(resolve(LIB, "parent-inbox.ts"), "utf8");
  const kern = readFileSync(resolve(__dirname, "../core/src/cards/account/parent_inbox.rs"), "utf8");
  const sorten = new Set([
    ...[...inbox.matchAll(/\bt:\s*"([a-z_]+)"/g)].map((m) => m[1]),
    ...[...kern.matchAll(/set\("t", Jv::s\("([a-z_]+)"\)\)/g)].map((m) => m[1]),
  ]);
  warnPoint(sorten.size >= 6, `Vorbedingung: die Sorten sind gefunden (${[...sorten].sort().join(", ")})`);
  warnPoint(sorten.has("space_join_request"),
     "Anker: die Sorte mit echtem Ende ist darunter — sonst misst Teil 2 nichts");

  // 4456ao: the rule per kind and its reasons stand in the core
  // (`guardian_relay.rs`, `fn gone` with the doc comment above it).
  const quelle = readFileSync(resolve(__dirname, "../core/src/cards/account/guardian_relay.rs"), "utf8");
  const ab = quelle.indexOf("fn gone(p: &Jv");
  warnPoint(ab > 0, "Vorbedingung: die Frage steht im Quelltext");
  // Der Block der Funktion samt der Begruendung, die ueber ihr steht.
  const kopfAb = quelle.lastIndexOf("/// TS `relayObjectGone`", ab);
  const bis = quelle.indexOf("\n}", ab);
  const block = quelle.slice(kopfAb, bis);
  // 1885: KEINE AUSNAHME MEHR. Bis dahin stand `stranger_request` hier aussen
  // vor, weil sie gar nicht durch diese Warteschlange lief. Sie laeuft jetzt
  // durch sie wie jede andere Meldung, also wird sie wie jede andere beantwortet.
  const fehlen = [...sorten].filter((t) => !block.includes(t)).sort();
  warnPoint(fehlen.length === 0,
     `jede Sorte ist beantwortet — als Fall oder mit Grund${fehlen.length ? " — OFFEN: " + fehlen.join(", ") : ""}`);
  warnPoint(sorten.has("stranger_request"),
     "Anker: die Fremd-Anfrage ist unter den abgeleiteten Sorten — sonst misst die Zeile darueber sie nicht");
  // Gegenprobe auf die Ableitung: eine erfundene Sorte wuerde auffallen.
  warnPoint(!block.includes("gibtesnicht"), "Gegenprobe: die Suche findet nicht einfach alles");
}

// ── 2/3) Die echten Enden, gefahren ────────────────────────────────────────
const wartet = (t) => relay.loadGuardianRelays().some((i) => i.payload?.t === t);

{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: KIND, keyType: "jwk", guardians: [VERWALTER] }));
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6 }));

  // a) Haus-Bitte mit laufendem Wunsch — bleibt.
  wuensche.addSpaceJoinWish("haus-1");
  relay.enqueueGuardianRelay({ t: "space_join_request", space_id: "haus-1", sealed: "x" });
  await relay.flushGuardianRelayOutbox();
  ok(wartet("space_join_request"), "eine laufende Haus-Bitte bleibt liegen");

  // b) … zurueckgezogen — geht mit.
  ok(wuensche.withdrawSpaceJoinWish("haus-1") === true, "Vorbedingung: der Wunsch ist zurueckgezogen");
  await relay.flushGuardianRelayOutbox();
  ok(!wartet("space_join_request"),
     "DIE ZURUECKGEZOGENE HAUS-BITTE GEHT MIT — faellt weg, worum sie bittet, geht sie mit");

  // c) Gegenprobe: gar kein Wunsch-Eintrag → bleibt. Das ist auch der Fall
  //    „voller Speicher, `addSpaceJoinWish` hat `false` gegeben".
  relay.enqueueGuardianRelay({ t: "space_join_request", space_id: "haus-ohne-wunsch", sealed: "x" });
  await relay.flushGuardianRelayOutbox();
  ok(wartet("space_join_request"),
     "eine Bitte OHNE Wunsch-Eintrag bleibt — im Zweifel behalten (**P16**)");
}

{
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: KIND, keyType: "jwk", guardians: [VERWALTER] }));
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6 }));

  // 2990: Die Stufen-Bitte gibt es nicht mehr (der Verwalter setzt nur 0/6,
  // 12+ schaltet das Kind selbst frei). Eine, die von davor noch wartet, geht
  // mit dem naechsten Lauf — sie bittet um nichts mehr.
  relay.enqueueGuardianRelay({ t: "fsk_request", level: 12 });
  await relay.flushGuardianRelayOutbox();
  ok(!wartet("fsk_request"), "EINE ALTE STUFEN-BITTE GEHT MIT");
}

{
  // d) Eine reine Meldung bleibt immer — sie bittet um nichts.
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: KIND, keyType: "jwk", guardians: [VERWALTER] }));
  relay.enqueueGuardianRelay({ t: "child_cloud_service_added", provider: "webdav" });
  await relay.flushGuardianRelayOutbox();
  ok(wartet("child_cloud_service_added"),
     "Meldungen ueber Geschehenes bleiben — was geschehen ist, hoert nicht auf, geschehen zu sein");
}

{
  // e) 3023: Die beiden Meldungen ueber ein Kind ab 12 gibt es nicht mehr. Eine,
  // die von davor noch wartet, geht mit dem naechsten Lauf — sie ginge sonst
  // doch noch an den Verwalter.
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: KIND, keyType: "jwk", guardians: [VERWALTER] }));
  relay.enqueueGuardianRelay({ t: "child_request_decision", from_device_id: "x", decision: "accepted" });
  relay.enqueueGuardianRelay({ t: "child_calendar_subscription", space_id: "s1", action: "subscribed" });
  await relay.flushGuardianRelayOutbox();
  ok(!wartet("child_request_decision") && !wartet("child_calendar_subscription"),
     "ALTE MELDUNGEN UEBER EIN KIND AB 12 GEHEN MIT (3023)");
}

{
  // f) 3791: Kalender-Abos in der App gibt es nicht mehr. Eine Kalender-Bitte,
  // die von davor noch wartet, geht mit dem naechsten Lauf — sie bittet um
  // nichts mehr.
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: KIND, keyType: "jwk", guardians: [VERWALTER] }));
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6 }));
  relay.enqueueGuardianRelay({ t: "calendar_subscription_request", space_id: "haus-kal", space_name: "Haus" });
  await relay.flushGuardianRelayOutbox();
  ok(!wartet("calendar_subscription_request"), "EINE ALTE KALENDER-BITTE GEHT MIT (3791)");
}

// ── 4) Die Frist-Aussage beider Richtungen ─────────────────────────────────
{
  const verwalter = await import("../src/app/lib/guardian-delivery-outbox.ts");
  for (const [name, regel] of [
    ["Kind→Verwalter", relay.GUARDIAN_RELAY_EXPIRY],
    ["Verwalter→Kind", verwalter.GUARDIAN_DELIVERY_EXPIRY],
  ]) {
    ok(regel?.ends === "event", `${name}: sagt „das Ende ist ein Ereignis“`);
    ok(typeof regel?.by === "string" && regel.by.trim().length >= 40,
       `${name}: … und nennt das Ereignis`);
    ok(typeof regel?.why === "string" && regel.why.trim().length >= 40,
       `${name}: … und den Grund, warum keine Uhr (**P14**)`);
  }
}

console.log(failed === 0 ? "\nAlle Pruefungen gruen" : `\n${failed} FEHLER`);
process.exit(failed === 0 ? 0 : 1);
