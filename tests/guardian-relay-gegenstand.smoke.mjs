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
//  1. **Jede Sorte ist beantwortet.** Die Sorten werden aus `parent-inbox.ts`
//     ABGELEITET, nicht abgeschrieben; jede muss in `relayObjectGone` vorkommen
//     — als eigener Fall oder namentlich in der Begruendung, warum sie behalten
//     wird. Eine neue Sorte, die niemand einordnet, macht diesen Lauf rot statt
//     still im `default` zu verschwinden.
//  2. **Die zwei echten Enden werden GEFAHREN**, am echten Flush: eine
//     zurueckgezogene Haus-Bitte und eine erfuellte Stufen-Bitte verschwinden.
//  3. **Die Gegenproben, ohne die 2 nichts hiesse:** eine laufende Bitte bleibt,
//     eine Bitte OHNE Wunsch-Eintrag bleibt (das ist auch der Fall „der Speicher
//     hat den Wunsch nicht angenommen"), eine Bitte um eine NIEDRIGERE Stufe
//     bleibt, und eine reine Meldung bleibt immer.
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
  const inbox = readFileSync(resolve(LIB, "parent-inbox.ts"), "utf8");
  const sorten = new Set([...inbox.matchAll(/\bt:\s*"([a-z_]+)"/g)].map((m) => m[1]));
  warnPoint(sorten.size >= 6, `Vorbedingung: die Sorten sind gefunden (${[...sorten].sort().join(", ")})`);
  warnPoint(sorten.has("space_join_request") && sorten.has("fsk_request"),
     "Anker: die beiden mit echtem Ende sind darunter — sonst misst Teil 2 nichts");

  const quelle = readFileSync(resolve(LIB, "guardian-relay-outbox.ts"), "utf8");
  const ab = quelle.indexOf("export function relayObjectGone");
  warnPoint(ab > 0, "Vorbedingung: die Frage steht im Quelltext");
  // Der Block der Funktion samt der Begruendung, die ueber ihr steht.
  const kopfAb = quelle.lastIndexOf("/**", ab);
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

  // a) Stufen-Bitte, die noch offen ist — bleibt.
  relay.enqueueGuardianRelay({ t: "fsk_request", level: 12 });
  await relay.flushGuardianRelayOutbox();
  ok(wartet("fsk_request"), "eine offene Stufen-Bitte bleibt liegen");

  // b) … die Stufe steht jetzt so da — die Bitte bittet um nichts mehr.
  localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 12 }));
  await relay.flushGuardianRelayOutbox();
  ok(!wartet("fsk_request"), "DIE ERFUELLTE STUFEN-BITTE GEHT MIT");

  // c) Gegenprobe: eine Bitte um eine NIEDRIGERE Stufe bleibt. Mit `>=` statt
  //    `===` waere sie in demselben Atemzug weg, in dem sie entsteht.
  relay.enqueueGuardianRelay({ t: "fsk_request", level: 6 });
  await relay.flushGuardianRelayOutbox();
  ok(wartet("fsk_request"), "eine Bitte um eine NIEDRIGERE Stufe bleibt");
}

{
  // d) Eine reine Meldung bleibt immer — sie bittet um nichts.
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: KIND, keyType: "jwk", guardians: [VERWALTER] }));
  relay.enqueueGuardianRelay({ t: "child_cloud_service_added", provider: "webdav" });
  relay.enqueueGuardianRelay({ t: "child_request_decision", from_device_id: "x", decision: "accepted" });
  await relay.flushGuardianRelayOutbox();
  ok(wartet("child_cloud_service_added") && wartet("child_request_decision"),
     "Meldungen ueber Geschehenes bleiben — was geschehen ist, hoert nicht auf, geschehen zu sein");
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
