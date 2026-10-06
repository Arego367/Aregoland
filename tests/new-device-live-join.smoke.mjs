// 2952 — Ein frisch verknüpftes Gerät eines Kontakts erreicht mich LIVE.
//
// DER BEFUND (aus dem Code gemessen). Kontakt B verknüpft ein neues Gerät Bnew.
// Bnew schreibt mir über den Paar-Raum ICH↔Bnew. Ein Paar-Raum trägt nur, wenn
// BEIDE Seiten ihn betreten haben — und nichts in meiner laufenden App betrat ihn:
// der Start verbindet nur die Chats (am Anker B), die ankommende Geräte-Liste
// legte nur ab, und ein Weckruf erreicht einen Tab ohne Push-Abo nie. Bnews
// Nachricht und seine Verlaufs-Anfrage warteten bis zu einem Neuladen.
//
// Seit 2952 meldet der Beweis-Topf (`noteProven`) jedes NEU belegte Gerät eines
// Kontakts, und die App betritt dessen Paar-Raum (`pairRoomsForProvenDevices`,
// gehört von `use-device-roster-broadcast`). Dieser Lauf hält fest:
//   1) Die Liste des Kontakts MIT dem neuen Gerät meldet genau dieses Gerät —
//      live, beim Empfang.
//   2) Danach ordnet die App das Gerät dem Kontakt zu: die Verlaufs-Anfrage von
//      Bnew wird zur Frage im Chat (vorher still verworfen).
//   3) Ein nur BEHAUPTETES Gerät (ohne Beglaubigung) meldet nichts und bekommt
//      keinen Raum — die Enge aus 1650 bleibt.
//   4) Ein blockierter Kontakt bekommt keinen Raum.
//   5) Beim Start (Beleg aus dem Speicher nachgerechnet) wird es erneut gemeldet.
//   6) Der Hörer in der App ist verdrahtet.
//
// Lauf: npx tsx tests/new-device-live-join.smoke.mjs

import { readFileSync } from "node:fs";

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
if (typeof globalThis.CustomEvent === "undefined") {
  globalThis.CustomEvent = class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
}

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster, pairRoomsForProvenDevices } =
  await import("../src/app/lib/device-roster-share.ts");
const { CONTACT_DEVICES_PROVEN_EVENT, findContactByDevice, clearProvenAttestations, verifyStoredAttestations } =
  await import("../src/app/lib/contact-device-rosters.ts");
const { noteIncomingRestoreRequest, getIncomingRestoreRequest } = await import("../src/app/lib/history-restore.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

const asDevice = (d, extra = {}) => store.set("aregoland_identity", JSON.stringify({
  deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
  keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
}));

// ── Konto B: altes Gerät + neues Gerät, ein Konto-Schlüssel ─────────────────
const bOld = await newDevice();
const bNew = await newDevice();
const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
const certs = {};
for (const d of [bNew, bOld]) {
  asDevice(d);
  store.delete("aregoland_account_key_cert");
  certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
}
asDevice(bOld, { isMainDevice: true });

/** Die Liste, die Bold über den ECHTEN Sende-Weg baut. */
async function rosterOf(devs, stamp) {
  const roster = {};
  for (const { d, cert, main } of devs) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: main, updatedAt: stamp, ...(cert ? { accountKeyCert: cert } : {}) };
  }
  store.set("aregoland_account_devices", JSON.stringify(roster));
  store.set("aregoland_account_devices_share_at", stamp);
  store.delete("aregoland_account_devices_share_sig");
  return buildMyDeviceRosterMessage();
}
const S1 = "2026-03-01T00:00:00.000Z";
const S2 = "2026-03-02T00:00:00.000Z";
const S3 = "2026-03-03T00:00:00.000Z";
const msgOld = await rosterOf([{ d: bOld, cert: certs[bOld.deviceId], main: true }], S1);
const msgClaim = await rosterOf([
  { d: bOld, cert: certs[bOld.deviceId], main: true },
  { d: bNew, cert: null, main: false }, // gepaart, aber (noch) ohne Beglaubigung
], S2);
const msgNew = await rosterOf([
  { d: bOld, cert: certs[bOld.deviceId], main: true },
  { d: bNew, cert: certs[bNew.deviceId], main: false },
], S3);
ok(!!msgNew?.rosterAttestation, "Vorbedingung: Bold legt den Beweis bei");

// ── Meine Welt (A) ───────────────────────────────────────────────────────────
const me = await newDevice();
store.clear();
asDevice(me, { displayName: "Prüf-A" });
store.set("aregoland_contacts", JSON.stringify([{ deviceId: bOld.deviceId, displayName: "Prüf-B", addedAt: "2026-01-01T00:00:00.000Z" }]));
const canonical = deriveRoomId(me.deviceId, bOld.deviceId);
store.set(`aregoland_msg_${canonical}`, JSON.stringify([{ id: "1", text: "hallo", sender: "them", timestamp: "10:00", status: "delivered", type: "text" }]));

const gemeldet = [];
addEventListener(CONTACT_DEVICES_PROVEN_EVENT, (e) => gemeldet.push(e.detail));

await handleIncomingDeviceRoster(bOld.deviceId, msgOld);
ok(gemeldet.length === 0, "der Kontakt selbst (Anker) wird nicht als neues Gerät gemeldet");

// Vorher: Bnew ist niemandem zugeordnet, seine Verlaufs-Anfrage fällt still durch.
const vorher = noteIncomingRestoreRequest({
  requestId: "r-vorher", canonicalRoomId: canonical,
  transportRoomId: deriveRoomId(me.deviceId, bNew.deviceId), fromDeviceId: bNew.deviceId,
});
ok(vorher === false, "Gegenprobe: vor der Liste wird Bnews Anfrage verworfen (unbekanntes Gerät)");

// 3) Nur behauptet → keine Meldung, kein Raum.
await handleIncomingDeviceRoster(bOld.deviceId, msgClaim);
ok(gemeldet.length === 0, "ein nur behauptetes Gerät wird NICHT gemeldet");
ok(pairRoomsForProvenDevices(me.deviceId, { contactDeviceId: bOld.deviceId, added: [bNew.deviceId] }).length === 0,
  "ein nur behauptetes Gerät bekommt keinen Raum, auch wenn das Ereignis es nennt");

// 1) Beglaubigt → live gemeldet, genau dieser Raum.
await handleIncomingDeviceRoster(bOld.deviceId, msgNew);
ok(gemeldet.length === 1 && gemeldet[0].contactDeviceId === bOld.deviceId
  && gemeldet[0].added.length === 1 && gemeldet[0].added[0] === bNew.deviceId,
  "die Liste mit dem neuen Gerät meldet genau Bnew, live beim Empfang");
const rooms = pairRoomsForProvenDevices(me.deviceId, gemeldet[0]);
ok(rooms.length === 1 && rooms[0] === deriveRoomId(me.deviceId, bNew.deviceId), "die App betritt genau den Raum ICH↔Bnew");
ok(pairRoomsForProvenDevices(me.deviceId, { contactDeviceId: bOld.deviceId, added: [me.deviceId] }).length === 0,
  "nie ein Raum mit mir selbst");

// 2) Zuordnung + Verlaufs-Anfrage.
ok(findContactByDevice(bNew.deviceId) === bOld.deviceId, "Bnew ist jetzt dem Kontakt zugeordnet");
const nachher = noteIncomingRestoreRequest({
  requestId: "r-nachher", canonicalRoomId: canonical,
  transportRoomId: deriveRoomId(me.deviceId, bNew.deviceId), fromDeviceId: bNew.deviceId, fromName: "Prüf-B",
});
ok(nachher === true && getIncomingRestoreRequest(canonical)?.requestId === "r-nachher",
  "Bnews Verlaufs-Anfrage wird zur Frage im Chat");

// Dieselbe Liste noch einmal: nichts Neues, keine zweite Meldung.
await handleIncomingDeviceRoster(bOld.deviceId, msgNew);
ok(gemeldet.length === 1, "derselbe Stand meldet nichts erneut");

// 4) Blockiert → kein Raum.
store.set("aregoland_blocked", JSON.stringify([bOld.deviceId]));
ok(pairRoomsForProvenDevices(me.deviceId, gemeldet[0]).length === 0, "ein blockierter Kontakt bekommt keinen Raum");
store.set("aregoland_blocked", JSON.stringify([bNew.deviceId]));
ok(pairRoomsForProvenDevices(me.deviceId, gemeldet[0]).length === 0, "ein blockiertes Gerät bekommt keinen Raum");
store.delete("aregoland_blocked");

// 5) Start: der Topf ist leer, das Nachrechnen meldet Bnew erneut.
clearProvenAttestations();
gemeldet.length = 0;
await verifyStoredAttestations();
ok(gemeldet.some((d) => d.contactDeviceId === bOld.deviceId && d.added.includes(bNew.deviceId)),
  "beim Start (Beleg nachgerechnet) wird Bnew wieder gemeldet");

// 6) Verdrahtung in der App.
const hook = readFileSync(new URL("../src/app/hooks/use-device-roster-broadcast.ts", import.meta.url), "utf8");
ok(/addEventListener\(CONTACT_DEVICES_PROVEN_EVENT/.test(hook) && /pairRoomsForProvenDevices\(/.test(hook) && /manager\.connect\(/.test(hook),
  "der Hörer in der App betritt die gemeldeten Räume");

if (failed) { console.error(`\n${failed} Fehler`); process.exit(1); }
console.log("\nalles gruen");
