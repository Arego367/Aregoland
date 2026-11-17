// Anker über das Ersatzgerät (1752) — welche Verwalter-Kennungen ein Verwalter
// dem Ersatz-Handy seines Kindes mitgeben darf.
//
// Der Fall (gefahren vom Tester, 1628m): `fetchChildAccountAnchor` baute die
// Verwalter-Liste aus `guardian_1/2` der Server-Antwort, `ReplaceChildDeviceCard`
// reichte sie ungeprüft an `sendChildAccountAnchorToNewDevice`, und das
// Ersatzgerät machte daraus seinen Anker-Satz (`OnboardingScreen`, Weg
// „device"). Der Server lieferte damit beide Seiten der Schnittmenge: echter
// Verwalter im ersten Platz, eine fremde Kennung im zweiten — und deren
// Zweitgerät las die Kinderschutz-Meldung des Kindes mit.
//
// Gefahren wird die ganze Kette mit echten Schlüsseln und ZWEI getrennten
// Geräte-Speichern: auf dem Verwalter-Gerät `splitWitnessedGuardians` →
// `sendChildAccountAnchorToNewDevice` (so ruft die Karte), auf dem Ersatzgerät
// `decodeReceivedAccountAnchor` → `addGuardianAnchor` → `addThisDeviceToEudi`
// (so ruft `OnboardingScreen`), danach die drei Leser `getVerwalter`,
// `isRosterPeer`, `guardianRecipients`. GRENZE: die React-Karten sind nicht
// gemountet — ihre Aufrufe sind wörtlich nachgefahren; dass die Karte die
// Server-Liste nicht roh weiterreichen KANN, hält der Übersetzer
// (`WitnessedGuardianIds`, Phase 0), nicht dieser Lauf.
//
// HALTE
//   K   Kontrolle: der Aufbau KANN den Schaden herstellen (sonst wäre jedes Nein
//       trivial wahr) — und eine ehrlich bezeugte Kennung kommt durch.
//   W1  Server setzt eine fremde Kennung in den zweiten Platz → auf dem
//       Ersatzgerät kein Anker, kein Verwalter, kein Roster-Peer, kein Empfänger
//       (auch sein Zweitgerät nicht); `is_child` sperrt trotzdem.
//   W2  ehrlich, EIN Verwalter: kommt vollständig an.
//   W3  ehrlich, ZWEI Verwalter über die Familien-Runde des Kindes: beide kommen an.
//   W4  ehrlich, zweiter Verwalter über die eigene Zustimmung (1586): kommt an —
//       ohne jede Runde.
//   W5  der Server führt ein ANDERES eigenes Gerät des Verwalters: kommt an.
//   W6  ein Alias, den nur der Server behauptet, macht die Runde eines fremden
//       Geräts nicht zur Runde des Kindes.
//   W7  Restfläche (P14), festgenagelt: veraltete Runde, keine Zustimmung → der
//       zweite ehrliche Verwalter fällt heraus und wird als nicht bezeugt gezählt.
//
// Läuft als:  npx tsx tests/child-replace-witness.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

// ── Zwei Geräte, zwei Speicher ───────────────────────────────────────────────
const speicher = { verwalter: new Map(), ersatz: new Map() };
let aktiv = speicher.verwalter;
const auf = (name) => { aktiv = speicher[name]; };
globalThis.localStorage = {
  getItem: (k) => (aktiv.has(k) ? aktiv.get(k) : null),
  setItem: (k, v) => aktiv.set(k, String(v)),
  removeItem: (k) => aktiv.delete(k),
  clear: () => aktiv.clear(),
  key: (i) => Array.from(aktiv.keys())[i] ?? null,
  get length() { return aktiv.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const relayed = [];
class FakeWebSocket {
  constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send(raw) { try { relayed.push(JSON.parse(raw)); } catch { relayed.push(raw); } }
  close() { this.readyState = 3; }
}
FakeWebSocket.CONNECTING = 0;
FakeWebSocket.OPEN = 1;
FakeWebSocket.CLOSING = 2;
FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;

// Wie `recover-guardian-anchor.smoke.mjs`: `/identity/link` gelingt, sonst fliegt
// jeder Netz-Weg auf.
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/identity/link")) {
    return { ok: true, status: 200, clone: () => ({ json: async () => ({ linked_identities: [] }) }) };
  }
  if (u.includes("/whoami") || u.includes("/eudi/")) {
    return { ok: false, status: 404, json: async () => ({}) };
  }
  throw new Error("offline");
};

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { sendChildAccountAnchorToNewDevice, decodeReceivedAccountAnchor } = await import("../src/app/lib/device-pairing.ts");
const { splitWitnessedGuardians } = await import("../src/app/lib/guardian-witness.ts");
const { applyIncomingFamilyRound, getFamilyRound } = await import("../src/app/lib/family-round.ts");
const { grantChildLinkConsent } = await import("../src/app/lib/child-link-consent.ts");
const { childDeviceAliases } = await import("../src/app/lib/child-device-aliases.ts");
const { addThisDeviceToEudi, getVerwalter } = await import("../src/app/auth/identity.ts");
const { isChildAccount } = await import("../src/app/lib/child-lock.ts");
const { addGuardianAnchor, isGuardianAnchored } = await import("../src/app/lib/guardian-anchors.ts");
const { isRosterPeer } = await import("../src/app/lib/device-roster-share.ts");
const { saveContactRoster } = await import("../src/app/lib/contact-device-rosters.ts");
const { storeLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
const { guardianRecipients } = await import("../src/app/lib/guardian-relay-crypto.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}

/** Echtes Schlüsselpaar, abgeleitete Geräte-ID — keine erfundenen Kennungen. */
async function makeIdentity(displayName) {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName, publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString() };
}

const verwalter = await makeIdentity("Verwalter");
const verwalterTablet = await makeIdentity("Verwalter-Tablet");
const mitVerwalter = await makeIdentity("Mit-Verwalter");
const mallory = await makeIdentity("Mallory");
const malloryZweit = await makeIdentity("Mallory Zweitgerät");
const kind = await makeIdentity("altes Kind-Handy");
const fremdesGeraet = await makeIdentity("vom Server als Kind-Alias behauptet");
const ersatz = await makeIdentity("Ersatz-Handy");
const HASH = "c0ffee".padEnd(64, "0");

/** Frisches Verwalter-Gerät: nur seine Identität, sonst nichts. */
function verwalterGeraet() {
  speicher.verwalter.clear();
  auf("verwalter");
  localStorage.setItem("aregoland_identity", JSON.stringify(verwalter));
}

/** Die Runde, wie das Kind sie schickt (`computeOwnFamilyRound`). */
function rundeVomKind(childId, guardianIds) {
  return { childId, guardianIds, siblingIds: [], sentBy: childId, updatedAt: new Date().toISOString() };
}

/**
 * Die Kette fahren: Verwalter teilt auf und sendet, Ersatzgerät öffnet, verankert
 * und hängt sich ans Konto. `serverMeldet` steht für `guardian_1/2` der
 * Anker-Antwort UND für die Verwalter-Liste in `/eudi/recover` — derselbe
 * Server, dieselbe Lüge an beiden Stellen.
 */
async function ersetzen(serverMeldet) {
  auf("verwalter");
  const split = splitWitnessedGuardians(kind.deviceId, serverMeldet);
  relayed.length = 0;
  await sendChildAccountAnchorToNewDevice(
    { deviceId: ersatz.deviceId, publicKeyJwk: ersatz.publicKeyJwk },
    HASH,
    split.witnessed,
  );
  // Auf den Umschlag warten, nicht auf eine feste Uhr: 30 ms reichten unter der
  // Last des Riegels nicht (2558 — rot an 35eecc97 mit `umschlag` undefined,
  // 3 von 3 gruen am selben Stand). Bleibt er aus, wird es nach der Grenze rot.
  const bis = Date.now() + 10_000;
  while (!relayed.some((m) => m?.type === "device_add_anchor") && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
  const umschlag = relayed.find((m) => m?.type === "device_add_anchor");

  speicher.ersatz.clear();
  auf("ersatz");
  localStorage.setItem("aregoland_identity", JSON.stringify(ersatz));
  const decoded = await decodeReceivedAccountAnchor(umschlag.sealed);
  for (const gid of decoded.guardianIds) addGuardianAnchor(gid);
  await addThisDeviceToEudi(HASH, {
    deviceId: "", alId: null, fskLevel: 6, profile: { displayName: "Kind" },
    isChild: true, guardianIds: serverMeldet, maxCallParticipants: 2,
  }, "Ersatz-Handy");
  return { split, decoded };
}

/** Auf dem Ersatzgerät: die Geräte-Liste eines Menschen kennen, wie im Deckblatt. */
// 4456bc: only a PROVEN list counts — it arrives the app's way (a genuine list, nothing forged).
const { proveRoster } = await import("./harness/prove-roster.mjs");
async function geraeteBekannt(person, zweit) {
  storeLearnedIdentityKey(person.deviceId, person.publicKeyJwk);
  if (zweit) await proveRoster(person, [zweit]);
  else await saveContactRoster(person.deviceId, { updatedAt: new Date().toISOString(), devices: [{ deviceId: person.deviceId, publicKeyJwk: person.publicKeyJwk, isMain: true }] });
}

const empfaenger = () => guardianRecipients().map((r) => r.deviceId);

// ── K: Kontrolle ─────────────────────────────────────────────────────────────
{
  // (a) Der Aufbau kann den Schaden herstellen: steht Mallory in der Liste, liest
  //     sein Zweitgerät mit. Ohne das wäre jedes Nein unten trivial wahr.
  speicher.ersatz.clear();
  auf("ersatz");
  await geraeteBekannt(mallory, malloryZweit);
  localStorage.setItem("aregoland_identity", JSON.stringify({ is_child: true, guardians: [mallory.deviceId] }));
  ok(isRosterPeer(mallory.deviceId), "K: steht Mallory in der Liste, ist er Roster-Peer");
  ok(empfaenger().includes(malloryZweit.deviceId), "K: … und sein Zweitgerät ist Empfänger der Meldung");

  // (b) Dieselbe Kennung, EHRLICH bezeugt (das Kind selbst nennt sie in seiner
  //     Runde), kommt durch — sonst ist das Nein in W1 nur ein „nie".
  verwalterGeraet();
  applyIncomingFamilyRound(rundeVomKind(kind.deviceId, [verwalter.deviceId, mallory.deviceId]));
  const { split, decoded } = await ersetzen([verwalter.deviceId, mallory.deviceId]);
  await geraeteBekannt(mallory, malloryZweit);
  ok(split.unwitnessed.length === 0, "K: vom Kind genannt → nichts bleibt unbezeugt");
  ok(decoded.guardianIds.includes(mallory.deviceId), "K: … die Kennung reist im Umschlag mit");
  ok(isGuardianAnchored(mallory.deviceId) && getVerwalter().includes(mallory.deviceId), "K: … wird auf dem Ersatzgerät Anker und Verwalter");
  ok(empfaenger().includes(malloryZweit.deviceId), "K: … und ihre Geräte bekommen die Meldung");
}

// ── W1: die Tür ──────────────────────────────────────────────────────────────
{
  verwalterGeraet();
  const { split, decoded } = await ersetzen([verwalter.deviceId, mallory.deviceId]);
  await geraeteBekannt(mallory, malloryZweit);
  await geraeteBekannt(verwalter);
  ok(split.unwitnessed.length === 1 && split.unwitnessed[0] === mallory.deviceId, "W1: die fremde Kennung ist als unbezeugt gezählt");
  ok(!decoded.guardianIds.includes(mallory.deviceId), "W1: sie steht NICHT im Umschlag");
  ok(!isGuardianAnchored(mallory.deviceId), "W1: auf dem Ersatzgerät kein Anker");
  ok(!getVerwalter().includes(mallory.deviceId), "W1: kein Verwalter");
  ok(!isRosterPeer(mallory.deviceId), "W1: kein Roster-Peer");
  ok(!empfaenger().includes(mallory.deviceId) && !empfaenger().includes(malloryZweit.deviceId), "W1: weder er noch sein Zweitgerät empfängt die Meldung");
  ok(getVerwalter().includes(verwalter.deviceId), "W1: der echte Verwalter daneben bleibt");
  ok(isChildAccount() === true, "W1: das Konto bleibt gesperrt (is_child sperrt bedingungslos)");
}

// ── W2: ehrlich, ein Verwalter ───────────────────────────────────────────────
{
  verwalterGeraet();
  const { split } = await ersetzen([verwalter.deviceId]);
  await geraeteBekannt(verwalter);
  ok(split.unwitnessed.length === 0, "W2: ein Verwalter, nichts unbezeugt");
  ok(getVerwalter().length === 1 && getVerwalter()[0] === verwalter.deviceId, "W2: kommt vollständig an");
  ok(empfaenger().includes(verwalter.deviceId), "W2: … und bekommt die Meldung");
}

// ── W3: ehrlich, zwei Verwalter über die Runde ───────────────────────────────
{
  verwalterGeraet();
  applyIncomingFamilyRound(rundeVomKind(kind.deviceId, [verwalter.deviceId, mitVerwalter.deviceId]));
  const { split } = await ersetzen([verwalter.deviceId, mitVerwalter.deviceId]);
  await geraeteBekannt(verwalter);
  await geraeteBekannt(mitVerwalter);
  ok(split.unwitnessed.length === 0, "W3: beide bezeugt");
  ok(getVerwalter().includes(verwalter.deviceId) && getVerwalter().includes(mitVerwalter.deviceId), "W3: beide kommen an");
  ok(empfaenger().includes(mitVerwalter.deviceId), "W3: … auch der zweite bekommt die Meldung");
}

// ── W4: ehrlich, zweiter Verwalter über die eigene Zustimmung ────────────────
{
  verwalterGeraet();
  const granted = await grantChildLinkConsent(verwalter, {
    childId: kind.deviceId,
    newParentId: mitVerwalter.deviceId,
    childTimestamp: new Date().toISOString(),
    childPublicKeyJwk: kind.publicKeyJwk,
    receivedAt: Date.now(),
  });
  ok(granted === true, "W4: Vorbedingung — die Zustimmung ist wirklich gegeben (unterschrieben)");
  ok(getFamilyRound(kind.deviceId) === null, "W4: Vorbedingung — keine Runde auf dem Gerät");
  const { split } = await ersetzen([verwalter.deviceId, mitVerwalter.deviceId]);
  ok(split.unwitnessed.length === 0, "W4: der Mit-Verwalter ist über die Zustimmung bezeugt");
  ok(getVerwalter().includes(mitVerwalter.deviceId), "W4: … und kommt an");
}

// ── W5: der Server führt ein anderes eigenes Gerät ───────────────────────────
{
  verwalterGeraet();
  localStorage.setItem("aregoland_device_sync_known_devices", JSON.stringify([verwalterTablet.deviceId]));
  const { split } = await ersetzen([verwalterTablet.deviceId]);
  ok(split.unwitnessed.length === 0, "W5: das eigene andere Gerät ist bezeugt");
  ok(getVerwalter().includes(verwalterTablet.deviceId), "W5: … und kommt an");
}

// ── W6: ein Server-Alias trägt keine fremde Runde herein ─────────────────────
{
  verwalterGeraet();
  localStorage.setItem("aregoland_linked_children", JSON.stringify([
    { childId: kind.deviceId, groupId: kind.deviceId },
    { childId: fremdesGeraet.deviceId, groupId: kind.deviceId },
  ]));
  applyIncomingFamilyRound(rundeVomKind(fremdesGeraet.deviceId, [verwalter.deviceId, mallory.deviceId]));
  ok(childDeviceAliases(kind.deviceId).includes(fremdesGeraet.deviceId), "W6: Vorbedingung — der Server-Alias steht wirklich");
  ok(getFamilyRound(kind.deviceId)?.guardianIds.includes(mallory.deviceId), "W6: Vorbedingung — die Anzeige-Lesart fände die fremde Runde");
  const { split } = await ersetzen([verwalter.deviceId, mallory.deviceId]);
  ok(split.unwitnessed.includes(mallory.deviceId), "W6: die fremde Runde bezeugt nichts");
  ok(!getVerwalter().includes(mallory.deviceId), "W6: … Mallory kommt nicht an");
}

// ── W7: Restfläche, festgenagelt ─────────────────────────────────────────────
{
  verwalterGeraet();
  applyIncomingFamilyRound(rundeVomKind(kind.deviceId, [verwalter.deviceId]));
  const { split } = await ersetzen([verwalter.deviceId, mitVerwalter.deviceId]);
  ok(split.unwitnessed.length === 1 && split.unwitnessed[0] === mitVerwalter.deviceId, "W7: veraltete Runde — der zweite ehrliche Verwalter ist als unbezeugt gezählt (die Karte sagt es)");
  ok(!getVerwalter().includes(mitVerwalter.deviceId), "W7: … und kommt NICHT an (Restfläche, Card 2.5.19)");
  ok(getVerwalter().includes(verwalter.deviceId) && isChildAccount() === true, "W7: … der sendende bleibt, gesperrt bleibt es auch");
}

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail ? 1 : 0);
