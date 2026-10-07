// Anker-Riegel beim Wiederherstellen (1628) — der Weg, auf dem eine Verwalter-ID
// bis dahin OHNE Zeugnis in die Verwalter-Liste kam.
//
// Der Fall (gefahren vom Tester, 1583d/1628): `applyRecoverState` in
// `auth/identity.ts` schrieb `stored.guardians` roh aus der `/recover`-Antwort.
// Ein bösartiger Server benennt dort eine FREMDE, nie bezeugte Kennung; sie steht
// danach als Verwalter im Identitäts-Speicher. Damit sagt `isRosterPeer` ja
// (allein wegen `getVerwalter()`), der Fremde reicht seine eigene, echte
// Geräte-Liste durch und steht in `guardianRecipients()` — sein Zweitgerät öffnet
// die Kinderschutz-Meldung des Kindes im Klartext. Alle anderen Wege zur Liste
// fragten den Anker schon (`use-inbox-listener` `auth_ok`, `use-child-actions`
// `child_linked`); dieser eine nicht.
//
// ZUGESICHERT WIRD ÜBER UNSEREN CODE, nicht über die Laufzeit: Was hier gemessen
// wird, ist die Entscheidung von `applyRecoverState` und die Wirkung dieser
// Entscheidung bei den drei Lesern. Kein Satz hier hängt an Node, undici oder
// einem Browser.
//
// Die zwei Richtungen laufen bewusst auseinander, und beide werden geprüft:
//   • `guardians` SCHALTET FREI  → nur bezeugte IDs.
//   • `is_child` SPERRT          → bedingungslos. Wer den ganzen Block hinter den
//     Anker legt, entsperrt genau das Kind, das er schützen soll (**R1**).
//
// HALTE (jeder Mutant muss an einem ANDEREN sterben — sonst ist der Rest
// unbelegt):
//   H1  fremde, nie bezeugte Kennung steht NICHT in `getVerwalter()`
//   H2  … und ist darum kein `isRosterPeer` / kein `guardianRecipients()`
//   H3  `is_child` sperrt trotzdem (die Gegenrichtung, **R1**)
//   H4  bezeugte Kennung kommt durch (der ehrliche Weg bleibt ganz)
//   H5  Mischung: nur der bezeugte Teil kommt durch
//   H6  leere Schnittmenge LEERT eine bestehende Liste nicht
//
// GEGENPROBEN — gemessen am 06.09.2026 gegen `origin/main` b5fba02a, jeder Mutant
// von Hand gesetzt, sein Dastehen im Baum belegt und wieder zurückgebaut. Der Lauf
// bricht am ersten roten Halt NICHT ab, es sind also jedes Mal alle 22 gemessen —
// darum steht hinter jedem Mutanten die volle Liste und nicht nur der erste.
//
//   M1  Riegel ganz zurückgedreht (`guardians = existing.guardianIds`, der Stand
//       vor 1628)                             → 8 rot: H1(1), H2(3), H5(2), H6(2)
//   M2  der ganze Block hinter den Anker (der naheliegende, FALSCHE Weg — er
//       entsperrt das Kind)                   → 3 rot: H3(2), H6(1)
//   M3  Riegel wirft ALLES weg (`filter(() => false)`)
//                                             → 5 rot: H4(3), H5(2)
//   M4  Anker nur als Tor, geschrieben wird die ganze Server-Antwort
//                                             → 2 rot: H5(2)
//   M5  der LESER selbst (`isRosterPeer` fragt die Verwalter-Liste nicht mehr,
//       in `device-roster-share.ts`)          → 2 rot: H2(1), H6(1)
//   M6  MUSS GRÜN BLEIBEN: reine Umbenennung interner Namen (`bezeugt` →
//       `attestedGuardianIds`, durchgängig)   → 22 ok, 0 rot ✔
//
// Je Halt einer, der genau dort fällt: H1←M1, H2←M5, H3←M2, H4←M3, H5←M4.
// H6 hat KEINEN eigenen — er teilt sich seine Wege mit H1 (leere Schnittmenge)
// und H3 (Sperre). Er ist auch keine eigene Zusicherung, sondern nagelt die
// Restfläche fest, die in der Card steht; ohne ihn würde sie still falsch.
//
// Verlässlichkeit, gemessen statt geschätzt: heiler Baum 12/12 grün, M1 10/10 rot.
//
// Läuft als:  npx tsx tests/recover-guardian-anchor.smoke.mjs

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
// Node bringt ein eigenes `navigator` mit, das sich nicht ersetzen lässt —
// `defaultDeviceName()` liest daraus nur den User-Agent und kommt damit klar.

// Der Server dieses Laufs. `/identity/link` gelingt (sonst nimmt
// `addThisDeviceToEudi` seine Identität wieder zurück und es gäbe nichts zu
// messen); die Kollisions-Abfrage antwortet „frei". Alles andere fliegt auf,
// damit kein stiller Netz-Weg unbemerkt mitläuft.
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

const IDENTITY_KEY = "aregoland_identity";
const ANCHOR_KEY = "aregoland_guardian_anchors";

const { addThisDeviceToEudi, getVerwalter } = await import("../src/app/auth/identity.ts");
const { isChildAccount } = await import("../src/app/lib/child-lock.ts");
const { addGuardianAnchor, isGuardianAnchored } = await import("../src/app/lib/guardian-anchors.ts");
const { isRosterPeer } = await import("../src/app/lib/device-roster-share.ts");
const { saveContactRoster } = await import("../src/app/lib/contact-device-rosters.ts");
const { storeLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
const { guardianRecipients } = await import("../src/app/lib/guardian-relay-crypto.ts");
const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}

/** Ein echtes Schlüsselpaar samt abgeleiteter Geräte-ID (keine erfundenen Kennungen). */
async function makeDevice() {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, publicKeyJwk };
}

const HASH = "c0ffee".padEnd(64, "0");

/** Die Antwort, die ein Server auf `/eudi/recover` geben könnte. */
function recoverAntwort(guardianIds) {
  return {
    deviceId: "",
    alId: null,
    fskLevel: 6,
    profile: { displayName: "Kind" },
    isChild: true,
    guardianIds,
    callsEnabled: true,
    maxCallParticipants: 2,
  };
}

/**
 * Ein Wiederherstellen fahren: frischer Speicher, optional vorab bezeugte Anker
 * — dann der echte Aufruf, nicht ein Nachbau davon.
 */
async function wiederherstellen({ bezeugt = [], serverMeldet = [] } = {}) {
  store.clear();
  for (const g of bezeugt) addGuardianAnchor(g);
  await addThisDeviceToEudi(HASH, recoverAntwort(serverMeldet), "Ersatz-Handy");
  return JSON.parse(localStorage.getItem(IDENTITY_KEY) ?? "{}");
}

const echterVerwalter = await makeDevice();
const mallory = await makeDevice();
const malloryZweit = await makeDevice();

// ── Vorbedingung: der Aufbau trägt überhaupt ─────────────────────────────────
// Ohne die wäre jede „steht nicht drin"-Zeile darunter trivial wahr — auch an
// einem Speicher, in dem gar nichts angekommen ist.
{
  const blob = await wiederherstellen({ bezeugt: [echterVerwalter.deviceId], serverMeldet: [echterVerwalter.deviceId] });
  ok(typeof blob.deviceId === "string" && blob.deviceId.length > 0, "Vorbedingung: das Wiederherstellen hat eine Identität abgelegt");
  ok(isGuardianAnchored(echterVerwalter.deviceId), "Vorbedingung: der bezeugte Anker liegt wirklich im Satz");
}

/**
 * Mallory so ausstatten, wie er sich im Deckblatt ausstattet: ein gelernter
 * Schlüssel für ihn selbst und seine EIGENE, vollständig echte Geräte-Liste
 * (self-zertifizierend, nichts gefälscht — genau das ist ja der Punkt). Ohne das
 * kann `guardianRecipients()` ihn gar nicht aufnehmen, und jede Zeile „ist kein
 * Empfänger" wäre trivial wahr.
 */
async function malloryAusstatten() {
  storeLearnedIdentityKey(mallory.deviceId, mallory.publicKeyJwk);
  await saveContactRoster(mallory.deviceId, {
    updatedAt: new Date().toISOString(),
    devices: [
      { deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: true },
      { deviceId: malloryZweit.deviceId, publicKeyJwk: malloryZweit.publicKeyJwk },
    ],
  });
}

// ── Kontrolle: kann dieser Aufbau den Schaden überhaupt herstellen? ──────────
// Ein „ist kein Empfänger" belegt nur dann etwas, wenn derselbe Aufbau ihn bei
// gefüllter Verwalter-Liste SEHR WOHL zum Empfänger machen würde. Hier wird die
// Liste von Hand auf Mallory gesetzt — der Zustand, den der Stand vor 1628
// erzeugt hat — und nachgesehen, dass die Kette dann wirklich durchschlägt.
{
  store.clear();
  await malloryAusstatten();
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({ is_child: true, guardians: [mallory.deviceId] }));
  const empfaenger = guardianRecipients().map((r) => r.deviceId);
  ok(isRosterPeer(mallory.deviceId), "Kontrolle: steht Mallory in der Liste, IST er Roster-Peer");
  ok(empfaenger.includes(mallory.deviceId), "Kontrolle: … und Empfänger der Kinderschutz-Meldung");
  ok(empfaenger.includes(malloryZweit.deviceId), "Kontrolle: … und sein Zweitgerät liest sie mit (der Schaden aus dem Deckblatt)");
}

// ── H1/H2/H3: der Weg aus dem Deckblatt ──────────────────────────────────────
// Server benennt eine fremde, nie bezeugte Kennung. Das Gerät hat sehr wohl einen
// Anker-Satz (den echten Verwalter) — der Fremde steht nur nicht darin.
{
  const blob = await wiederherstellen({
    bezeugt: [echterVerwalter.deviceId],
    serverMeldet: [mallory.deviceId],
  });
  await malloryAusstatten();

  // H1 — die Liste selbst
  ok(!getVerwalter().includes(mallory.deviceId), "H1: nie bezeugte Server-Kennung steht NICHT in der Verwalter-Liste");
  ok(!isGuardianAnchored(mallory.deviceId), "H1: … und sie ist auch danach kein Anker (der Server verankert nichts)");

  // H2 — die drei Wirkungen, wegen derer der Schreibvorgang tragend ist
  ok(!isRosterPeer(mallory.deviceId), "H2: kein Roster-Peer — seine Geräte-Liste wird nicht angenommen");
  ok(!guardianRecipients().some((r) => r.deviceId === mallory.deviceId), "H2: kein Empfänger der Kinderschutz-Meldung");
  ok(!guardianRecipients().some((r) => r.deviceId === malloryZweit.deviceId), "H2: auch sein Zweitgerät nicht");
  // `watchIds` (`use-inbox-listener`) ist eine React-Stelle und hier nicht
  // fahrbar; es wird Stück für Stück aus `getVerwalter()` gebaut, und genau
  // dessen Inhalt steht in H1. GRENZE: gelesen, nicht gefahren.

  // H3 — die Gegenrichtung. Der Server darf zum Kind MACHEN, nicht davon befreien.
  ok(blob.is_child === true, "H3: das Konto ist trotzdem gesperrt (is_child bleibt bedingungslos)");
  ok(isChildAccount() === true, "H3: … und die App liest es auch als Kind-Konto");
}

// ── H4: der ehrliche Weg bleibt ganz ─────────────────────────────────────────
{
  await wiederherstellen({
    bezeugt: [echterVerwalter.deviceId],
    serverMeldet: [echterVerwalter.deviceId],
  });
  storeLearnedIdentityKey(echterVerwalter.deviceId, echterVerwalter.publicKeyJwk);
  ok(getVerwalter().includes(echterVerwalter.deviceId), "H4: der out-of-band bezeugte Verwalter kommt durch");
  ok(guardianRecipients().some((r) => r.deviceId === echterVerwalter.deviceId), "H4: … und bekommt die Kinderschutz-Meldung");
  ok(isRosterPeer(echterVerwalter.deviceId), "H4: … und ist Roster-Peer");
  ok(isChildAccount() === true, "H4: … das Konto bleibt gesperrt");
}

// ── H5: Mischung — der Riegel filtert, er wirft nicht alles weg ──────────────
{
  await wiederherstellen({
    bezeugt: [echterVerwalter.deviceId],
    serverMeldet: [echterVerwalter.deviceId, mallory.deviceId],
  });
  const liste = getVerwalter();
  ok(liste.includes(echterVerwalter.deviceId), "H5: der bezeugte Teil der Server-Antwort kommt durch");
  ok(!liste.includes(mallory.deviceId), "H5: der unbezeugte daneben nicht");
  ok(liste.length === 1, "H5: genau einer — nicht beide, nicht keiner");
}

// ── H6: die Restfläche, gemessen statt behauptet ─────────────────────────────
// Ein Gerät ganz OHNE Zeugnis (Tresor/Umschlag aus einer App-Fassung vor 876,
// die die Verwalter-IDs nicht mitträgt) kommt gesperrt, aber ohne erreichbaren
// Verwalter an. Das steht so in der Card und im Kopf von `applyRecoverState`;
// hier wird es festgenagelt, damit die Angabe nicht still falsch wird.
//
// „Bestehende Liste bleibt stehen" ließ sich hier NICHT herstellen und ist darum
// kein Halt: `addThisDeviceToEudi` ersetzt den Identitäts-Blob kurz vorher durch
// die frische Identität, eine alte Liste steht also nie mehr da.
{
  const blob = await wiederherstellen({ bezeugt: [], serverMeldet: [echterVerwalter.deviceId] });
  ok(blob.is_child === true, "H6: ohne jedes Zeugnis bleibt das Konto gesperrt (die sichere Richtung)");
  ok(getVerwalter().length === 0, "H6: … und die Verwalter-Liste bleibt leer, bis jemand bezeugt");
  ok(isRosterPeer(echterVerwalter.deviceId) === false, "H6: … auch der echte Verwalter zählt bis dahin nicht");
}

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail ? 1 : 0);
