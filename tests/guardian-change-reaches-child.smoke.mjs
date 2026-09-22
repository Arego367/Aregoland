// Verwalter ändert Name oder Altersfreigabe — kommt es beim Kind an, oder erfährt
// er es? (1601, Support #126)
//
// Aras' Fall im Wortlaut: „Ich habe meine Kinder neu eingefügt und Namen und FSK
// geändert aber das sind nicht an denn beiden angekommen." Frisch verknüpft heißt:
// der Verwalter kennt den Identitäts-Schlüssel des Kind-Geräts oft noch nicht (der
// Server liefert seit 374 keinen mehr, gelernt wird er, sobald beide einmal
// gleichzeitig online waren). Bis 1601 fiel so ein Gerät im Sende-Weg still heraus
// — kein Klartext-Rückfall (richtig), aber auch KEINE Vormerkung (falsch): die
// Änderung war weg, und niemand sagte es.
//
// Gemessen wird hier der Weg des VERWALTERS (die zwei Module, durch die er läuft),
// nicht die Oberfläche. Was die Oberfläche daraus meldet, hängt an genau den
// Zahlen, die Zusicherung 1 festnagelt.
//
// Zusicherungen:
//   1) Der Sende-Weg NENNT die Geräte, die er übersprungen hat (`keylessDevices`)
//      und wie viele Ziele es gab (`targets`) — ohne diese zwei Angaben kann kein
//      Aufrufer den Teil-Fall bemerken (**P16**).
//   2) Die Altersfreigabe läuft über denselben Weg wie jede andere Kategorie:
//      `fsk_level` als Klartext-Anker im POST, der Wert verschlossen im Payload,
//      Unterschrift + Zeitpunkt auch im Outbox-Paket (Verlaufs-Eintrag, 1375h).
//   3) Ein Gerät ohne Schlüssel wird VORGEMERKT statt vergessen — und bekommt
//      alles, sobald sein Schlüssel da ist.
//   4) Der Geräte-Merker (`dev:`) beliefert NUR dieses Gerät, nicht die Gruppe.
//   5) Die Altersfreigabe ist Teil dessen, was nachgeliefert wird — mit dem
//      Zeitstempel des SETZENS, nicht mit einem frischen (Stale-Schutz, 694).
//   6) Ein stummes Gerät fällt beim Gruppen-Nachliefern nicht durch: es bekommt
//      seinen eigenen Merker, auch wenn die Geschwister beliefert wurden.
//
// Verlaesslichkeit (gemessen, nicht geschaetzt — gegen 516b98dd, auf dem
// Bau-Server unter Node 22.23.2, wo das Deploy-Gate laeuft):
//   • heiler Baum: 5 von 5 gruen (auf AL unter 22.22.1 ebenfalls gruen)
//   • 9 Mutanten, jeder stirbt an SEINEM Halt — nicht zwei am selben:
//       M1 übersprungenes Gerät wieder still  → Halt „beim Namen genannt"
//       M2 `extra` nicht in den POST          → Halt „fsk_level im POST"
//       M3 FSK aus `buildSettingPayloads`     → Halt „Teil der Nachlieferung"
//       M4 `dev:`-Merker beliefert die Gruppe → Halt „und NUR es"
//       M5 kein eigener Merker fürs stumme G. → Halt „bekommt seinen eigenen Merker"
//       M6 frischer statt gehaltener ts       → Halt „Zeitpunkt des Setzens"
//       M7 Unterschrift raus aus dem Paket    → Halt „reisen MIT ans Kind"
//       M8 `resendChildProfile` weg           → Halt „Name im selben Zug"
//       M9 `targets: delivered`               → Halt „targets nennt beide"
//   • 1 Mutant muss GRUEN bleiben und tut es: das Format der Outbox-Schluessel
//     durchgaengig umbenannt (`setting:` → `verwalter-einstellung:`). Der Lauf
//     fragt ueber `settingDeliveryKey()`/`childProfileDeliveryKey()`, nicht ueber
//     die Zeichenkette — er zeigt also auf die Zusicherung, nicht auf einen Namen.
//
// Steht im Deploy-Gate (`tests/core-flows-gate.sh`, Phase 1) neben
// `guardian-settings-crypto`: der Rueckfall waere unsichtbar — alles meldet
// Erfolg, nur beim Kind steht das Alte.
//
// Lauf:  npx tsx tests/guardian-change-reaches-child.smoke.mjs

import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

class FakeWebSocket {
  constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send() {}
  close() { this.readyState = 3; }
}
FakeWebSocket.CONNECTING = 0; FakeWebSocket.OPEN = 1; FakeWebSocket.CLOSING = 2; FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;

const posted = [];
globalThis.fetch = async (url, opts) => {
  posted.push({ url: String(url), body: JSON.parse(opts?.body ?? "{}") });
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { sendGuardianSettingToChildDevices } = await import("../src/app/lib/guardian-settings-send.ts");
const { markChildDeviceForResend, markChildForSettingsResend, hasChildSettingsResend, flushChildSettingsResend } =
  await import("../src/app/lib/child-settings-resend.ts");
const { loadGuardianDeliveries, settingDeliveryKey, childProfileDeliveryKey } =
  await import("../src/app/lib/guardian-delivery-outbox.ts");
const { decryptGuardianSettingPayload } = await import("../src/app/lib/guardian-settings-crypto.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

/**
 * Die Merker-Liste, robust gelesen. Ist sie leer, steht der Schlüssel gar nicht
 * im Speicher — ein direktes `JSON.parse(getItem(...))` wirft dann, und ein
 * Mutant, der genau das auslöst, sähe aus wie ein kaputter Prüflauf statt wie
 * ein gefangener Rückfall.
 */
const merkerListe = () => {
  try { return JSON.parse(localStorage.getItem("aregoland_child_resend_pending") ?? "[]") ?? []; }
  catch { return []; }
};

async function makeIdentity() {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName: "x", publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString() };
}

const guardian = await makeIdentity();
const geraetA = await makeIdentity();  // Kind-Gerät, Schlüssel bekannt
const geraetB = await makeIdentity();  // Kind-Gerät, Schlüssel (noch) unbekannt
localStorage.setItem("aregoland_identity", JSON.stringify(guardian));
localStorage.setItem("aregoland_linked_children", JSON.stringify([
  { childId: geraetA.deviceId, displayName: "Kind", groupId: geraetA.deviceId, fsk_stufe: 0 },
  { childId: geraetB.deviceId, displayName: "Kind", groupId: geraetA.deviceId, fsk_stufe: 0 },
]));
const nurA = () => localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: geraetA.deviceId, name: "Kind", publicKeyJwk: geraetA.publicKeyJwk },
]));
const beide = () => localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: geraetA.deviceId, name: "Kind", publicKeyJwk: geraetA.publicKeyJwk },
  { deviceId: geraetB.deviceId, name: "Kind", publicKeyJwk: geraetB.publicKeyJwk },
]));

// ── 1) Der Sende-Weg nennt Ziele und Übersprungene ──────────────────────────
nurA();
posted.length = 0;
const setzZeit = "2026-09-06T10:00:00.000Z";
const res = await sendGuardianSettingToChildDevices(
  guardian,
  [geraetA.deviceId, geraetB.deviceId],
  "fsk", "update",
  JSON.stringify({ level: 6, ts: setzZeit }),
  { fsk_level: 6 },
);
ok(res.targets === 2, "targets nennt beide Ziel-Geräte");
ok(res.delivered === 1, "genau EIN Gerät wurde beliefert");
ok(res.keylessDevices.length === 1 && res.keylessDevices[0] === geraetB.deviceId,
   "das übersprungene Gerät wird beim Namen genannt statt still zu verschwinden");
ok(res.missingKey === false, "missingKey meint „von KEINEM ein Schlüssel\" — hier gab es einen");

// ── 2) FSK läuft über den gemeinsamen Weg ───────────────────────────────────
const fskPost = posted.find((p) => p.url.includes("/child-settings/update"));
ok(fskPost?.body.fsk_level === 6, "die blanke Stufe steht als Klartext-Anker im POST (fsk_level)");
ok(!!fskPost?.body.payload_encrypted && !fskPost.body.payload_encrypted.includes("level"),
   "der Wert selbst reist verschlossen — kein Klartext auf der Leitung");
ok(!!fskPost?.body.signature && !!fskPost?.body.timestamp, "der POST ist signiert");
const fskPaket = loadGuardianDeliveries().find((i) => i.key === settingDeliveryKey("fsk"));
ok(!!fskPaket, "die Stufe liegt in der Hold-und-Pull-Outbox");
ok(!!fskPaket?.message.signature && !!fskPaket?.message.timestamp,
   "Unterschrift und Zeitpunkt reisen MIT ans Kind — sonst gäbe es zur Altersfreigabe nie einen Verlaufs-Eintrag (1375h)");
ok(fskPaket?.childId === geraetA.deviceId, "gehalten wird für das Gerät, das den Schlüssel hat");

// ── 3) Vormerken statt vergessen ────────────────────────────────────────────
localStorage.setItem("aregoland_child_guardian_settings", JSON.stringify({
  [geraetA.deviceId]: { language: "de", fsk: { level: 6, ts: setzZeit } },
}));
localStorage.setItem("aregoland_child_profiles", JSON.stringify({
  [geraetA.deviceId]: { firstName: "Mia", lastName: "M", updatedAt: setzZeit },
}));
// 1979c: Der Sende-Weg merkt selbst vor — kein Aufrufer kann es vergessen
// (die Kalender-Liste hatte es vergessen, 1979b Abschnitt 3).
ok(merkerListe().includes(`dev:${geraetB.deviceId}`),
   "das stumme Gerät hat der Sende-Weg SELBST vorgemerkt, ohne Zutun des Aufrufers");
ok(!merkerListe().includes(`dev:${geraetA.deviceId}`), "das belieferte Gerät nicht");
posted.length = 0;
await flushChildSettingsResend();
ok(posted.length === 0, "solange sein Schlüssel fehlt, geht nichts raus (kein Klartext-Notweg)");
ok(hasChildSettingsResend(), "und der Merker bleibt stehen");

// ── 4) Der Geräte-Merker trifft NUR dieses Gerät ────────────────────────────
beide();
posted.length = 0;
await flushChildSettingsResend();
const ziele = new Set(posted.filter((p) => p.url.includes("/child-settings/update")).map((p) => p.body.child_id));
ok(ziele.has(geraetB.deviceId), "sobald der Schlüssel da ist, bekommt das Gerät alles nachgeliefert");
ok(!ziele.has(geraetA.deviceId),
   "und NUR es — ein `dev:`-Merker weckt nicht die Geschwister, die längst alles haben");
ok(!hasChildSettingsResend(), "danach ist der Merker weg");

// ── 5) Die Altersfreigabe wird mit-nachgeliefert, mit ihrem Setz-Zeitpunkt ──
const nachPosts = posted.filter((p) => p.url.includes("/child-settings/update"));
const nachFsk = nachPosts.find((p) => p.body.kategorie === "fsk");
ok(!!nachFsk, "die Altersfreigabe ist Teil der Nachlieferung (vor 1601 fehlte sie ganz)");
ok(nachFsk?.body.fsk_level === 6, "auch nachgeliefert trägt sie ihren Klartext-Anker");
const nachPaket = loadGuardianDeliveries().find(
  (i) => i.childId === geraetB.deviceId && i.key === settingDeliveryKey("fsk"),
);
ok(!!nachPaket, "und liegt für dieses Gerät in der Outbox");
const profilPaket = loadGuardianDeliveries().find(
  (i) => i.childId === geraetB.deviceId && i.key === childProfileDeliveryKey(geraetB.deviceId),
);
ok(!!profilPaket, "der Name wird im selben Zug nachgeliefert");

// Der Zeitstempel im verschlossenen Wert muss der des SETZENS sein. Ein frisch
// erfundener machte einen alten, nie quittierten Auftrag künstlich jung und höbe
// damit den Stale-Schutz beim Kind aus (694). Aufgemacht wird der Umschlag mit
// dem privaten Schlüssel des Ziel-Geräts — also genau so, wie das Kind es tut.
const klartext = JSON.parse(await decryptGuardianSettingPayload(
  geraetB.privateKeyJwk, geraetB.deviceId, nachFsk.body.payload_encrypted,
));
ok(klartext.level === 6, "das Kind-Gerät kann den nachgelieferten Wert aufmachen");
ok(klartext.ts === setzZeit,
   "und darin steht der Zeitpunkt des Setzens, nicht der des Nachlieferns (Stale-Schutz, 694)");

// ── 6) Gruppen-Nachliefern lässt kein stummes Gerät fallen ──────────────────
// Das ist die Lücke, die man nicht sieht: der Gruppen-Merker (Geräte-Ersatz,
// 876p) wurde ausgetragen, sobald IRGENDEIN Gerät beliefert war. Ein Gerät ohne
// Schlüssel fiel damit aus jeder Wiederholung heraus — still.
nurA();
posted.length = 0;
markChildForSettingsResend(geraetA.deviceId);   // Gruppen-Merker
await flushChildSettingsResend();
const gruppenZiele = new Set(posted.filter((p) => p.url.includes("/child-settings/update")).map((p) => p.body.child_id));
ok(gruppenZiele.has(geraetA.deviceId), "das Gerät MIT Schlüssel wird beliefert");
ok(!gruppenZiele.has(geraetB.deviceId), "das stumme nicht (kein Klartext-Notweg)");
ok(merkerListe().includes(`dev:${geraetB.deviceId}`),
   "aber es bekommt seinen eigenen Merker — es fällt nicht mit dem Gruppen-Merker weg");
ok(!merkerListe().includes(geraetA.deviceId),
   "der Gruppen-Merker selbst ist erledigt (es kam ja etwas an)");

console.log(failed ? `\n${failed} FEHLER` : "\nALL PASS");
process.exit(failed ? 1 : 0);
