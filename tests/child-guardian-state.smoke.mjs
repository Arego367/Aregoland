// Was ein Verwalter am Kind setzt, sieht jeder Verwalter — über das KIND
// (Deckblatt 1707, `src/app/lib/child-guardian-state.ts`).
//
// Drei Geräte in einem Lauf: das Kind, die Verwalterin A und der Verwalter B.
// Jedes hat seinen eigenen Speicher; der Lauf schaltet zwischen ihnen um. Die
// Relay-Rahmen werden an der WebSocket abgegriffen statt verschickt, dann dem
// Empfänger-Gerät vorgelegt.
//
// SICHERT AB, und jede Zeile ist eine Bedingung aus 1707g/h/l/m:
//   1. Das Kind hält fest, was ein Verwalter gesetzt hat — ein älterer Stand
//      überschreibt keinen neueren (je Kategorie, das Profil als Ganzes).
//   2. Gemeldet wird an die verankerten Verwalter, NICHT an eine unbelegte
//      Geräte-Liste (dort ginge der Name des Kindes an wen auch immer).
//   3. Auf dem Draht steht kein Klartext (**S1**).
//   4. Bei B landet der Name im Kind-Profil-Speicher — dort, woraus der
//      Familien-Reiter liest (`getChildDisplayName`) —, die Einstellung im
//      Spiegel, die Freigabe in der Freigabe-Liste.
//   5. Ein neuerer eigener Stand bei B wird von einer älteren Meldung nicht
//      überschrieben.
//   6. Eine Rücknahme nimmt die Freigabe weg, und eine danach wieder
//      eingespielte alte Meldung bringt sie NICHT zurück. Eine gehaltene
//      Zustellung, die das Kind schon überholt hat, wird geräumt — eine neuere
//      bleibt liegen.
//   7. Gefälscht (fremde Unterschrift), umgehängt (andere Kind-Kennung im
//      Unterschriebenen) oder für ein anderes Gerät verschlossen → abgewiesen.
//   8. Widerruf: steht das Kind nicht mehr in B's server-gelieferter Kind-Liste,
//      nimmt B nichts mehr an — und was er davon gespiegelt hatte, ist weg
//      (beim Verbinden wie beim Push), ohne ein weiter verknüpftes Kind
//      mitzunehmen.
//   9. Kein Verwalter wird Kontakt des anderen — B's Kontaktliste bleibt, wie
//      sie war.
//  10. Ein Profil von VOR dem Umbau zieht mit um: das Kind antwortet auf eine
//      Nachfrage auch leer, der Verwalter mit Bestands-Profil reicht es nach,
//      das Kind hält es als Meldung fest, ohne sein eigenes Profil anzufassen,
//      und quittiert; B sieht den Namen, nachgereicht wird nur einmal.
//  11. Eine Zustellung, die das Kind nicht quittiert hat, gilt nach der
//      Unterwegs-Spanne als wartend — je Sorte und je Kind.
//  12. Die Meldung des Kindes räumt gehaltene Zustellungen, die es nachweislich
//      hält — Profil, Einstellung und Freigabe gleich —, eine neuere bleibt.
//
// Läuft als:  npx tsx tests/child-guardian-state.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

// ── Drei Speicher, einer aktiv ────────────────────────────────────────────────
const stores = { child: new Map(), a: new Map(), b: new Map() };
let active = stores.child;
function useDevice(name) { active = stores[name]; }
globalThis.localStorage = {
  getItem: (k) => (active.has(k) ? active.get(k) : null),
  setItem: (k, v) => active.set(k, String(v)),
  removeItem: (k) => active.delete(k),
  clear: () => active.clear(),
  key: (i) => Array.from(active.keys())[i] ?? null,
  get length() { return active.size; },
};
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

// Relay abgreifen: `relayToInbox` tritt `inbox:<ziel>` bei und sendet dann den
// Rahmen. Festgehalten wird je Ziel der erste Rahmen, der kein `join` ist.
const wire = [];
class FakeWebSocket {
  constructor() { this.readyState = 0; this.room = null; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send(text) {
    const msg = JSON.parse(text);
    if (msg.type === "join") { this.room = msg.roomId; return; }
    if (this.room && !this.gotOne) { this.gotOne = true; wire.push({ to: this.room.slice("inbox:".length), text, msg }); }
  }
  close() { this.readyState = 3; }
}
FakeWebSocket.OPEN = 1;
globalThis.WebSocket = FakeWebSocket;
// 1859: Das Kind-Profil geht nicht mehr über den Relay, sondern über die eigene
// nachgewiesene Leitung in der Form, die der Server prüft; der Server baut
// daraus den Rahmen fürs Kind und setzt `from` aus der Sitzung. Genau das
// spielt diese Leitung nach — `from` ist das Gerät, das gerade aktiv ist.
globalThis.__aregolandWs = {
  readyState: 1,
  send(text) {
    const msg = JSON.parse(text);
    if (msg.type !== "child_profile_sync" || !msg.encrypted_profiles) return;
    const to = msg.child_id;
    const from = JSON.parse(localStorage.getItem("aregoland_identity") ?? "{}").deviceId;
    const built = { type: "child_profile_sync", child_id: to, from, encrypted_profile: msg.encrypted_profiles[to] };
    wire.push({ to, text: JSON.stringify(built), msg: built });
  },
};
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });
const realSetTimeout = globalThis.setTimeout;
// Die Wiederhol-Takte des Relays (bis 9 s) nicht abwarten.
globalThis.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, Math.min(ms ?? 0, 5), ...rest);

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const {
  recordGuardianProfile, recordGuardianSetting, recordGuardianContact, isGuardianProfileOutdated,
  loadChildGuardianState, sendChildGuardianState, openChildGuardianState, handleChildGuardianState,
} = await import("../src/app/lib/child-guardian-state.ts");
const { getChildDisplayName } = await import("../src/app/lib/guardian-children.ts");
const { writeGuardianSettingsMirror, initGuardianMirrorSync, dropMirrorsOfUnlinkedChildren } = await import("../src/app/lib/guardian-mirror.ts");
const { purgePersonLocally } = await import("../src/app/lib/person-purge.ts");
const { loadCallGrants } = await import("../src/app/lib/contact-grants.ts");
const { initChildProfileSync } = await import("../src/app/lib/child-profile-sync.ts");
const { enqueueGuardianDelivery, loadGuardianDeliveries, waitingGuardianDeliveries, sendChildProfileDelivery } = await import("../src/app/lib/guardian-delivery-outbox.ts");
const { encryptForRecipient } = await import("../src/app/lib/cross-owner-crypto.ts");
const { signData } = await import("../src/app/auth/crypto.ts");
initGuardianMirrorSync();
initChildProfileSync();

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}
const tick = () => new Promise((r) => realSetTimeout(r, 40));

async function makeIdentity(extra = {}) {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName: "x", publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString(), ...extra };
}

const A = await makeIdentity();
const B = await makeIdentity();
const M = await makeIdentity(); // ein Fremder
const C = await makeIdentity({ is_child: true, accountType: "child", guardians: [A.deviceId, B.deviceId] });
const K1 = await makeIdentity(); // ein freigegebener Kontakt

// Kind-Gerät: kennt beide Verwalter mit Schlüssel. Dazu eine UNBELEGTE
// Geräte-Liste für A, in die jemand den Fremden geschrieben hat.
useDevice("child");
localStorage.setItem("aregoland_identity", JSON.stringify(C));
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: A.deviceId, displayName: "Mama", publicKeyJwk: A.publicKeyJwk, addedAt: "2026-01-01T00:00:00Z" },
  { deviceId: B.deviceId, displayName: "Papa", publicKeyJwk: B.publicKeyJwk, addedAt: "2026-01-01T00:00:00Z" },
]));
localStorage.setItem("aregoland_contact_device_rosters", JSON.stringify({
  [A.deviceId]: { devices: [{ deviceId: M.deviceId, publicKeyJwk: M.publicKeyJwk }], updatedAt: "2026-01-01T00:00:00Z" },
}));

// Verwalter B: das Kind steht in der server-gelieferten Liste, der Schlüssel des
// Kindes ist bekannt, sonst kennt B niemanden.
useDevice("b");
localStorage.setItem("aregoland_identity", JSON.stringify(B));
localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId: C.deviceId, displayName: C.deviceId, groupId: C.deviceId }]));
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: C.deviceId, displayName: "", publicKeyJwk: C.publicKeyJwk, addedAt: "2026-01-01T00:00:00Z" },
]));
const contactsBefore = localStorage.getItem("aregoland_contacts");

useDevice("a");
localStorage.setItem("aregoland_identity", JSON.stringify(A));

const t0 = "2026-09-15T10:00:00.000Z";
const t1 = "2026-09-15T10:05:00.000Z";
const t2 = "2026-09-15T10:10:00.000Z";
const t3 = "2026-09-15T10:15:00.000Z";

// ── 1) Kind hält fest ─────────────────────────────────────────────────────────
useDevice("child");
recordGuardianProfile({ firstName: "Mia", lastName: "Beispiel", nickname: "Miau", avatarBase64: "data:x", fremd: "nein" }, t1);
recordGuardianSetting("world", "off", t1);
recordGuardianSetting("world", "on", t0);
recordGuardianSetting("visible_spaces", JSON.stringify(["s1"]), t1);
recordGuardianContact(K1.deviceId, true, t1, { name: "Oma", publicKeyJwk: K1.publicKeyJwk });
const held = loadChildGuardianState();
ok(held.settings.world?.payload === "off", "1a ein älterer Stand überschreibt keinen neueren (Welt bleibt „off“)");
ok(held.profile?.data.firstName === "Mia" && held.profile?.data.fremd === undefined, "1b vom Profil werden nur die Verwalter-Felder gehalten");
ok(isGuardianProfileOutdated(t0) && !isGuardianProfileOutdated(t2), "1c ein älteres ankommendes Profil gilt als überholt, ein neueres nicht");

// ── 2) + 3) Melden ────────────────────────────────────────────────────────────
wire.length = 0;
const sent = await sendChildGuardianState();
await tick();
const ziele = new Set(wire.map((w) => w.to));
ok(sent === 2 && ziele.has(A.deviceId) && ziele.has(B.deviceId), "2a an beide verankerten Verwalter gemeldet");
ok(!ziele.has(M.deviceId), "2b NICHT an ein Gerät aus einer unbelegten Geräte-Liste");
// Lange Marker statt „Mia"/„Oma"/„off": drei Buchstaben stehen im Base64 eines
// Chiffrats ab und zu rein zufällig, und der Lauf wurde dann rot, ohne dass
// etwas durchsickerte.
ok(wire.length > 0 && wire.every((w) => !w.text.includes("Beispiel") && !w.text.includes("firstName") && !w.text.includes("payload") && !w.text.includes("contacts")), "3 auf dem Draht steht kein Klartext");
const forB = wire.find((w) => w.to === B.deviceId).msg;
const forA = wire.find((w) => w.to === A.deviceId).msg;

// ── 4) B übernimmt ────────────────────────────────────────────────────────────
useDevice("b");
await handleChildGuardianState(forB);
ok(getChildDisplayName(C.deviceId) === "Miau", "4a der Name steht bei B dort, woraus der Familien-Reiter liest");
const mirrorB = JSON.parse(localStorage.getItem("aregoland_child_guardian_settings") ?? "{}")[C.deviceId] ?? {};
ok(mirrorB.world === "off", "4b die Einstellung steht in B's Spiegel");
ok(JSON.stringify(JSON.parse(localStorage.getItem("aregoland_child_visible_spaces") ?? "{}")[C.deviceId]) === '["s1"]', "4c die Kalender-Layer stehen in B's Spiegel");
const grantB = loadCallGrants().find((g) => g.contactId === K1.deviceId);
ok(grantB?.childId === C.deviceId && grantB?.contactDisplayName === "Oma", "4d die Freigabe steht in B's Liste — B kann sie also zurücknehmen");

// ── 5) Neuerer eigener Stand bleibt ──────────────────────────────────────────
writeGuardianSettingsMirror(C.deviceId, { world: "limited" }, t2);
await handleChildGuardianState(forB);
const mirrorB2 = JSON.parse(localStorage.getItem("aregoland_child_guardian_settings"))[C.deviceId];
ok(mirrorB2.world === "limited", "5 eine ältere Meldung überschreibt B's neueren Stand nicht");

// ── 6) Rücknahme, dann Wiedereinspielen ──────────────────────────────────────
useDevice("child");
recordGuardianContact(K1.deviceId, false, t3);
wire.length = 0;
await sendChildGuardianState();
await tick();
const revokeForB = wire.find((w) => w.to === B.deviceId).msg;
useDevice("b");
await handleChildGuardianState(revokeForB);
ok(!loadCallGrants().some((g) => g.contactId === K1.deviceId), "6a die Rücknahme nimmt die Freigabe bei B weg");
await handleChildGuardianState(forB);
ok(!loadCallGrants().some((g) => g.contactId === K1.deviceId), "6b eine wieder eingespielte alte Meldung bringt sie nicht zurück");

// ── 6c) Gehaltene, überholte Zustellung wird geräumt ──────────────────────────
// B hatte „Links" um t0 gesetzt, das Kind hat inzwischen einen Stand von t1
// (von A). B's gehaltene Zustellung ist überholt und darf nicht endlos weiter
// zugestellt werden; eine NEUERE (t2) bleibt liegen.
useDevice("child");
recordGuardianSetting("allow_links", "false", t1);
wire.length = 0;
await sendChildGuardianState();
await tick();
const linksForB = wire.find((w) => w.to === B.deviceId).msg;
useDevice("b");
enqueueGuardianDelivery(C.deviceId, "setting:allow_links", { type: "child_settings_update", timestamp: t0 });
enqueueGuardianDelivery(C.deviceId, "setting:world", { type: "child_settings_update", timestamp: t3 });
await handleChildGuardianState(linksForB);
const gehalten = loadGuardianDeliveries().map((i) => i.key);
ok(!gehalten.includes("setting:allow_links"), "6c eine gehaltene Zustellung, die das Kind überholt hat, wird geräumt");
ok(gehalten.includes("setting:world"), "6d eine NEUERE gehaltene Zustellung bleibt liegen");

// ── 7) Fälschungen ───────────────────────────────────────────────────────────
async function sealFor(recipient, bodyObj, signer) {
  const body = JSON.stringify(bodyObj);
  const sig = await signData({ keyType: "jwk", privateKeyJwk: signer.privateKeyJwk }, "aregoland-child-guardian-state:v1:" + body);
  const plain = new TextEncoder().encode(JSON.stringify({ body, sig, jwk: signer.publicKeyJwk }));
  const blob = await encryptForRecipient(recipient.deviceId, recipient.publicKeyJwk, plain.buffer.slice(0));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = ""; for (const b of bytes) bin += String.fromCharCode(b);
  return { type: "child_guardian_state", child_id: C.deviceId, sealed: btoa(bin) };
}
const boeseState = { settings: { allow_links: { payload: "true", at: "2027-01-01T00:00:00.000Z" } }, contacts: {} };
const vomFremden = await sealFor(B, { child_id: C.deviceId, sent_at: t3, state: boeseState }, M);
const r7a = await openChildGuardianState(vomFremden);
ok(!r7a.ok && r7a.reason === "bad-signature", `7a vom Fremden unterschrieben → abgewiesen (${r7a.reason})`);
const umgehaengt = await sealFor(B, { child_id: M.deviceId, sent_at: t3, state: boeseState }, C);
const r7b = await openChildGuardianState(umgehaengt);
ok(!r7b.ok && r7b.reason === "unreadable", `7b andere Kind-Kennung im Unterschriebenen → abgewiesen (${r7b.reason})`);
const r7c = await openChildGuardianState(forA);
ok(!r7c.ok && r7c.reason === "unreadable", `7c für A verschlossen, bei B vorgelegt → abgewiesen (${r7c.reason})`);
await handleChildGuardianState(vomFremden);
ok(JSON.parse(localStorage.getItem("aregoland_child_guardian_settings"))[C.deviceId].allow_links === false, "7d und davon steht nichts im Spiegel (Links bleiben so, wie das Kind sie gemeldet hat)");

// ── 8) Widerruf ──────────────────────────────────────────────────────────────
// B verwaltet noch ein zweites Kind X; das bleibt stehen, während C geht.
const X = "x-kind-geraet-0001";
const settingsMap = JSON.parse(localStorage.getItem("aregoland_child_guardian_settings"));
settingsMap[X] = { world: "off", _at: { world: t0 } };
localStorage.setItem("aregoland_child_guardian_settings", JSON.stringify(settingsMap));
localStorage.setItem("aregoland_child_visible_spaces", JSON.stringify({ [C.deviceId]: ["raum-1"], [X]: ["raum-2"] }));
const grantOf = (childId) => ({ childId, contactId: "kontakt-1", contactDisplayName: "Oma", issuedAt: Date.parse(t0) });
localStorage.setItem("aregoland_call_grants", JSON.stringify([grantOf(C.deviceId), grantOf(X)]));
const mirrorsOf = (id) => ({
  settings: !!JSON.parse(localStorage.getItem("aregoland_child_guardian_settings") ?? "{}")[id],
  spaces: !!JSON.parse(localStorage.getItem("aregoland_child_visible_spaces") ?? "{}")[id],
  grants: loadCallGrants().some((g) => g.childId === id),
});
// Gegenprobe zuerst: der Server meldet Kinder, der Cache ist leer (Lesefehler) → nichts geht weg.
localStorage.setItem("aregoland_linked_children", JSON.stringify([]));
dropMirrorsOfUnlinkedChildren(2);
const nachLesefehler = mirrorsOf(C.deviceId);
ok(nachLesefehler.settings && nachLesefehler.spaces && nachLesefehler.grants, "8a leerer Cache bei gemeldeten Kindern räumt nichts");
localStorage.setItem("aregoland_linked_children", JSON.stringify([{ childId: X, displayName: X, groupId: X }]));
const r8 = await openChildGuardianState(forB);
ok(!r8.ok && r8.reason === "not-my-child", `8b nicht mehr Verwalter → nichts wird angenommen (${r8.reason})`);
dropMirrorsOfUnlinkedChildren(1);
const nachC = mirrorsOf(C.deviceId);
ok(!nachC.settings && !nachC.spaces && !nachC.grants, "8c was von C gespiegelt war, ist weg — Einstellungen, Layer, Freigaben");
const nachX = mirrorsOf(X);
ok(nachX.settings && nachX.spaces && nachX.grants, "8d das weiter verknüpfte Kind X bleibt ganz stehen");

// ── 9) Keine Verbindung zwischen den Erwachsenen ─────────────────────────────
const contactsAfter = JSON.parse(localStorage.getItem("aregoland_contacts"));
ok(!contactsAfter.some((c) => c.deviceId === A.deviceId), "9a A steht nicht in B's Kontakten");
ok(contactsAfter.length === JSON.parse(contactsBefore).length, "9b B's Kontaktliste hat keinen Eintrag dazubekommen");

// ── 8e) Widerruf über den Push — nach 9, weil er C's Kontakt-Zeile mitnimmt ───
localStorage.setItem("aregoland_call_grants", JSON.stringify([grantOf(C.deviceId), grantOf(X)]));
purgePersonLocally(C.deviceId);
ok(!mirrorsOf(C.deviceId).grants && mirrorsOf(X).grants, "8e der Push-Weg (`purgePersonLocally`) nimmt C's Freigaben mit, X's nicht");


// ── 10) Bestands-Profil zieht mit um ─────────────────────────────────────────
// Vor dem Umbau hat A das Profil von D gepflegt: es steht in A's
// Kind-Profil-Speicher, beim Kind in dessen eigenem Profil — und im
// Verwalter-Stand des Kindes gar nicht. D hat sein Bild seither selbst geändert.
const { createChildActionHandlers } = await import("../src/app/hooks/use-child-actions.ts");
stores.d = new Map();
const D = await makeIdentity({ is_child: true, accountType: "child", guardians: [A.deviceId, B.deviceId] });
useDevice("d");
localStorage.setItem("aregoland_identity", JSON.stringify(D));
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 6, method: "parent" }));
localStorage.setItem("aregoland_contacts", JSON.stringify([
  { deviceId: A.deviceId, displayName: "Mama", publicKeyJwk: A.publicKeyJwk, addedAt: "2026-01-01T00:00:00Z" },
  { deviceId: B.deviceId, displayName: "Papa", publicKeyJwk: B.publicKeyJwk, addedAt: "2026-01-01T00:00:00Z" },
]));
localStorage.setItem("aregoland_profile", JSON.stringify({ firstName: "Alt", lastName: "Bestand", avatarBase64: "vom-kind-selbst", status: "privat" }));
const dRow = [{ childId: D.deviceId, displayName: D.deviceId, groupId: D.deviceId, fsk_stufe: 6 }];
const dContact = [{ deviceId: D.deviceId, displayName: "", publicKeyJwk: D.publicKeyJwk, addedAt: "2026-01-01T00:00:00Z" }];
for (const g of ["a", "b"]) {
  useDevice(g);
  localStorage.setItem("aregoland_linked_children", JSON.stringify(dRow));
  localStorage.setItem("aregoland_contacts", JSON.stringify(dContact));
  localStorage.removeItem("aregoland_child_profiles");
  localStorage.removeItem("aregoland_pending_guardian_deliveries");
}
useDevice("a");
localStorage.setItem("aregoland_child_profiles", JSON.stringify({
  [D.deviceId]: { firstName: "Alt", lastName: "Bestand", avatarBase64: "vom-verwalter", updatedAt: t0 },
}));

useDevice("d");
wire.length = 0;
ok(await sendChildGuardianState() === 0, "10a ohne Nachfrage geht ein leerer Stand nicht hinaus");
ok(await sendChildGuardianState({ answerEmpty: true }) === 2, "10b auf eine Nachfrage geht er an beide Verwalter");
await tick();
const leerFuerA = wire.find((w) => w.to === A.deviceId).msg;
const leerFuerB = wire.find((w) => w.to === B.deviceId).msg;

useDevice("b");
wire.length = 0;
await handleChildGuardianState(leerFuerB);
await tick(); await tick();
ok(!wire.some((w) => w.msg.type === "child_profile_sync"), "10c B hat kein Bestands-Profil — nichts wird nachgereicht");

useDevice("a");
wire.length = 0;
await handleChildGuardianState(leerFuerA);
// Auf die Nachricht warten, nicht auf eine feste Uhr: das Verschlüsseln läuft
// ohne `await` weiter, und unter der Last des Riegels reichten zwei Takte nicht
// (2558 — 10d/10e rot an einem Stand ohne App-Code, cf922e93). Bleibt sie aus,
// wird 10d nach der Grenze rot wie vorher.
const nachgereichtBis = Date.now() + 10000;
while (!wire.some((w) => w.to === D.deviceId && w.msg.type === "child_profile_sync") && Date.now() < nachgereichtBis) await tick();
await tick();
const nachgereicht = wire.find((w) => w.to === D.deviceId && w.msg.type === "child_profile_sync");
ok(!!nachgereicht && !nachgereicht.text.includes("Bestand"), "10d A reicht sein Bestands-Profil dem Kind nach, verschlossen");
ok(loadGuardianDeliveries().some((i) => i.key === `childprofilereport:${D.deviceId}`), "10e und hält es, bis das Kind quittiert");

useDevice("d");
wire.length = 0;
const dHandlers = createChildActionHandlers({
  identity: D,
  manager: { ensureFreshConnection() {}, connect() {}, disconnect() {} },
  updateContactStatus: () => {},
  setContactsVersion: () => {},
  setChatListVersion: () => {},
});
await dHandlers.handleChildProfileSync(nachgereicht.msg, null);
await tick(); await tick();
const dProfil = JSON.parse(localStorage.getItem("aregoland_profile"));
ok(dProfil.avatarBase64 === "vom-kind-selbst" && dProfil.status === "privat", "10f das eigene Profil des Kindes bleibt unberührt");
ok(loadChildGuardianState().profile?.data.lastName === "Bestand", "10g das Kind hält es als Verwalter-Profil fest");
const quittung = wire.find((w) => w.to === A.deviceId && w.msg.type === "guardian_delivery_ack");
ok(quittung?.msg.key === `childprofilereport:${D.deviceId}`, "10h und quittiert es A unter dem eigenen Schlüssel");

wire.length = 0;
await sendChildGuardianState();
await tick();
const mitProfilFuerB = wire.find((w) => w.to === B.deviceId).msg;
const mitProfilFuerA = wire.find((w) => w.to === A.deviceId).msg;
useDevice("b");
await handleChildGuardianState(mitProfilFuerB);
ok(getChildDisplayName(D.deviceId) === "Alt Bestand", "10i bei B steht der Name jetzt im Familien-Reiter");
useDevice("a");
wire.length = 0;
localStorage.removeItem("aregoland_pending_guardian_deliveries");
await handleChildGuardianState(mitProfilFuerA);
await tick(); await tick();
ok(!wire.some((w) => w.msg.type === "child_profile_sync"), "10j hält das Kind ein Verwalter-Profil, wird nichts mehr nachgereicht");

// Ein zweites Bestands-Profil, das danach ankommt (ein anderes Gerät), ersetzt
// den gehaltenen Stand nicht — quittiert wird trotzdem.
useDevice("d");
wire.length = 0;
const zweites = { ...nachgereicht.msg, encrypted_profile: await (await import("../src/app/lib/guardian-settings-crypto.ts")).encryptGuardianSettingPayload(
  D.deviceId, D.publicKeyJwk, JSON.stringify({ firstName: "Anders", updatedAt: t0, reportOnly: true })) };
await dHandlers.handleChildProfileSync(zweites, null);
await tick(); await tick();
ok(loadChildGuardianState().profile?.data.firstName === "Alt"
  && wire.some((w) => w.msg.type === "guardian_delivery_ack"), "10k ein weiteres Bestands-Profil ersetzt nichts, wird aber quittiert");

// ── 11) Wartet es? ───────────────────────────────────────────────────────────
useDevice("a");
localStorage.removeItem("aregoland_pending_guardian_deliveries");
let geaendert = 0;
addEventListener("aregoland-guardian-deliveries-changed", () => { geaendert++; });
enqueueGuardianDelivery(D.deviceId, `childprofile:${D.deviceId}`, { type: "child_profile_sync" });
ok(geaendert > 0, "11a eine neue Zustellung meldet sich");
const frisch = waitingGuardianDeliveries([D.deviceId], "childprofile:");
ok(frisch.devices.size === 0 && frisch.nextChangeInMs !== null, "11b frisch eingereiht gilt als unterwegs, nicht als wartend");
const spaeter = waitingGuardianDeliveries([D.deviceId], "childprofile:", Date.now() + 16_000);
ok(spaeter.devices.has(D.deviceId), "11c nach der Unterwegs-Spanne wartet es — das zeigt der Familien-Reiter");
ok(waitingGuardianDeliveries([D.deviceId], "setting:", Date.now() + 16_000).devices.size === 0, "11d je Sorte getrennt");
ok(waitingGuardianDeliveries([D.deviceId], "childprofile:", Date.now() + 16_000).devices.size === 1
  && waitingGuardianDeliveries([C.deviceId], "childprofile:", Date.now() + 16_000).devices.size === 0, "11e je Kind getrennt");


// ── 12) Die Meldung des Kindes räumt, was angekommen ist ─────────────────────
// Der Warte-Hinweis liest die gehaltenen Zustellungen. Hängt ihr Räumen allein
// an der Quittung, steht er, sobald die Quittung irgendwo verloren geht — auch
// wenn das Kind längst alles hat und es allen Verwaltern gemeldet hat. Die
// unterschriebene Meldung ist derselbe Beleg: je Sorte, je Zeitpunkt.
const t5 = "2026-09-15T10:20:00.000Z";
const t6 = "2026-09-15T10:25:00.000Z";
useDevice("a");
localStorage.removeItem("aregoland_pending_guardian_deliveries");
// Das Profil über den echten Paket-Bau — derselbe, den der Familien-Reiter ruft.
sendChildProfileDelivery({ childId: D.deviceId, from: A.deviceId, encryptedProfile: "x", updatedAt: t5 });
enqueueGuardianDelivery(D.deviceId, "setting:world", { type: "child_settings_update", timestamp: t5 });
enqueueGuardianDelivery(D.deviceId, `contact:${K1.deviceId}`, { type: "child_contact_approved", timestamp: t5 });
const spaet = () => Date.now() + 16_000;
ok(["childprofile:", "setting:", "contact:"].every((k) => waitingGuardianDeliveries([D.deviceId], k, spaet()).devices.size === 1),
  "12a Ausgangslage: alle drei Sorten warten");
useDevice("d");
recordGuardianProfile({ firstName: "Neu" }, t5);
recordGuardianSetting("world", "off", t5);
recordGuardianContact(K1.deviceId, true, t5, { name: "Oma", publicKeyJwk: K1.publicKeyJwk });
wire.length = 0;
await sendChildGuardianState();
await tick();
const hatAllesFuerA = wire.find((w) => w.to === A.deviceId).msg;
useDevice("a");
await handleChildGuardianState(hatAllesFuerA);
ok(waitingGuardianDeliveries([D.deviceId], "childprofile:", spaet()).devices.size === 0, "12b Profil: das Kind meldet es → wartet nicht mehr");
ok(waitingGuardianDeliveries([D.deviceId], "setting:", spaet()).devices.size === 0, "12c Einstellung: das Kind meldet sie → wartet nicht mehr");
ok(waitingGuardianDeliveries([D.deviceId], "contact:", spaet()).devices.size === 0, "12d Freigabe: das Kind meldet sie → wartet nicht mehr");
enqueueGuardianDelivery(D.deviceId, `childprofile:${D.deviceId}`, { type: "child_profile_sync", timestamp: t6 });
await handleChildGuardianState(hatAllesFuerA);
ok(waitingGuardianDeliveries([D.deviceId], "childprofile:", spaet()).devices.size === 1, "12e ein NEUERES Profil als gemeldet wartet weiter");

if (failed) { console.error(`\n${failed} FAIL`); process.exit(1); }
console.log("\nALL PASS");
process.exit(0);
