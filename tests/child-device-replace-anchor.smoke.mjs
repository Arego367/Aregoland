// Kind-Gerät ersetzen (876) — der E2E-Umschlag, mit dem der Verwalter dem
// Ersatz-Handy seines Kindes dessen Konto-Anker übergibt.
//
// Warum das ein eigener Weg ist: Beim normalen „mein zweites Gerät" schickt ein
// Gerät seinen EIGENEN Anker samt Konto-Geheimnis. Hier schickt der Verwalter den
// Anker eines FREMDEN Kontos (dem seines Kindes) — er besitzt das Konto-Geheimnis
// des Kindes nicht und darf es nicht besitzen (er könnte sonst Kind-Inhalte
// entschlüsseln, Grundsatz 2.5.1). Dafür reisen die Verwalter-IDs mit: ein frisch
// aufgesetztes Kind-Handy hat keinen bezeugten Anker-Satz (834) und — mangels
// Geschwister-Gerät — auch keinen Weg, ihn per Geräte-Abgleich zu lernen. Ohne die
// mitgereisten IDs bliebe es server-seitig ein Kind, lokal aber ohne Verwalter:
// der Kinderschutz griffe nicht.
//
// Sichert ab:
//   • Der Umschlag ist nur für das Ziel-Gerät lesbar (ECDH gegen dessen Schlüssel).
//   • Anker + Verwalter-IDs kommen unverändert an.
//   • KEIN Konto-Geheimnis im Umschlag — auch nicht leer/erfunden.
//   • Der Selbst-Koppel-Weg bleibt unberührt: Anker + Konto-Geheimnis, keine
//     Verwalter-IDs (Rückwärts-Verträglichkeit des additiven Feldes).
//   • Leerer Anker → Abbruch statt stiller Zustellung eines toten Umschlags.
//
// Läuft als:  npx tsx tests/child-device-replace-anchor.smoke.mjs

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

// Der Inbox-Relay geht über eine WebSocket — hier abgefangen, damit der Umschlag
// im Test greifbar ist statt ins Netz zu gehen.
const relayed = [];
class FakeWebSocket {
  constructor() { this.readyState = 0; setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 0); }
  send(raw) { try { relayed.push(JSON.parse(raw)); } catch { relayed.push(raw); } }
  close() { this.readyState = 3; }
}
// `relayToInbox` vergleicht gegen `WebSocket.OPEN` — ohne die Konstanten sendet es nie.
FakeWebSocket.CONNECTING = 0;
FakeWebSocket.OPEN = 1;
FakeWebSocket.CLOSING = 2;
FakeWebSocket.CLOSED = 3;
globalThis.WebSocket = FakeWebSocket;
// 1951b: Vor jeder Zustellung fragt der Koppler den Server, ob ein Verwalter
// entscheidet (`requestDeviceHold`). Hier ist es ein Konto ohne — der Server sagt
// `free`. (Der Smoke, der den Halt selbst maß, fiel im Schnitt 2870a69d.)
const echterFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => (String(url) === '/identity/device-hold'
  ? new Response(JSON.stringify({ status: 'free' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  : echterFetch(url, init));

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } =
  await import("../src/app/auth/crypto.ts");
const {
  sendChildAccountAnchorToNewDevice, sendAccountAnchorToNewDevice, decodeReceivedAccountAnchor,
  buildDeviceAddQrPayload, parseDeviceAddQrPayload,
} = await import("../src/app/lib/device-pairing.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

/** Legt eine Identität an (Schlüsselpaar + abgeleitete Geräte-ID). */
async function makeIdentity(displayName) {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName, publicKeyJwk, privateKeyJwk, keyType: "jwk", createdAt: new Date().toISOString() };
}

function setActiveIdentity(identity) {
  localStorage.setItem("aregoland_identity", JSON.stringify(identity));
}

/**
 * Waits for a NEW anchor envelope on the relay, not a fixed 30 ms: under gate load
 * the clock lost (2585). New = not handed out before — the relay resends each
 * frame at +1.5/4/9 s, and a stale resend must not stand in for a missing one.
 */
const alteUmschlaege = new Set();
async function awaitSealed() {
  const frisch = () => relayed.findLast((m) => m?.type === "device_add_anchor" && typeof m.sealed === "string" && !alteUmschlaege.has(m.sealed)) ?? null;
  const bis = Date.now() + 10_000;
  while (!frisch() && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
  const m = frisch();
  if (m) alteUmschlaege.add(m.sealed);
  return m;
}

const guardian = await makeIdentity("Verwalter");
const newChildDevice = await makeIdentity("Neues Kind-Handy");
const CHILD_ANCHOR = "a1b2c3".padEnd(64, "0");
const GUARDIAN_IDS = [guardian.deviceId, "0123456789abcdef01234567"];

// ── 1) Verwalter übergibt den Kind-Anker ────────────────────────────────────
setActiveIdentity(guardian);
await sendChildAccountAnchorToNewDevice(
  { deviceId: newChildDevice.deviceId, publicKeyJwk: newChildDevice.publicKeyJwk },
  CHILD_ANCHOR,
  GUARDIAN_IDS,
);
// Der Relay ist asynchron (WS öffnet im nächsten Takt).
const envelope = await awaitSealed();
ok(!!envelope, "Anker-Umschlag ging über den Inbox-Relay raus");
ok(envelope?.from === guardian.deviceId, "Umschlag nennt das Verwalter-Gerät als Absender");
ok(!JSON.stringify(envelope ?? {}).includes(CHILD_ANCHOR), "der Anker steht NICHT im Klartext in der Relay-Nachricht");

// ── 2) Ersatzgerät entschlüsselt ────────────────────────────────────────────
setActiveIdentity(newChildDevice);
const decoded = await decodeReceivedAccountAnchor(envelope.sealed);
ok(decoded.eudiHash === CHILD_ANCHOR, "Konto-Anker des Kindes kommt unverändert an");
ok(
  decoded.guardianIds.length === GUARDIAN_IDS.length && GUARDIAN_IDS.every((g) => decoded.guardianIds.includes(g)),
  "Verwalter-IDs reisen mit (Bezeugen ohne Geschwister-Gerät möglich)",
);
ok(decoded.accountSecret === null, "KEIN Konto-Geheimnis im Verwalter-Umschlag (Kind-Inhalte bleiben zu)");

// ── 3) Ein fremdes Gerät kann den Umschlag nicht öffnen ─────────────────────
const stranger = await makeIdentity("Fremdes Gerät");
setActiveIdentity(stranger);
let strangerFailed = false;
try { await decodeReceivedAccountAnchor(envelope.sealed); } catch { strangerFailed = true; }
ok(strangerFailed, "fremdes Gerät kann den Umschlag nicht öffnen");

// ── 4) Selbst-Koppeln bleibt unverändert ────────────────────────────────────
// Eigener Anker + Konto-Geheimnis, KEINE Verwalter-IDs — das additive Feld darf
// den bestehenden Weg nicht verändern.
const ownDevice = await makeIdentity("Mein erstes Gerät");
setActiveIdentity(ownDevice);
localStorage.setItem("aregoland_eudi_hash", "f".repeat(64));
relayed.length = 0;
await sendAccountAnchorToNewDevice({ deviceId: newChildDevice.deviceId, publicKeyJwk: newChildDevice.publicKeyJwk });
const ownEnvelope = await awaitSealed();
ok(!!ownEnvelope, "Selbst-Koppel-Umschlag ging raus");
setActiveIdentity(newChildDevice);
const ownDecoded = await decodeReceivedAccountAnchor(ownEnvelope.sealed);
ok(ownDecoded.eudiHash === "f".repeat(64), "Selbst-Koppeln: eigener Anker kommt an");
ok(typeof ownDecoded.accountSecret === "string" && ownDecoded.accountSecret.length > 0, "Selbst-Koppeln: Konto-Geheimnis reist weiter mit");
ok(ownDecoded.guardianIds.length === 0, "Selbst-Koppeln: keine Verwalter-IDs im Umschlag");

// ── 5) Hardware-Gerät (Android-Keystore): Siegel-Schlüssel ──────────────────
// Der eigentliche Feld-Fehler (876y): Auf der Android-Hülle bekommt JEDE frische
// Installation eine Keystore-Identität — der private Schlüssel verlässt die
// Hardware nie, es gibt kein privateKeyJwk, und die WebView kann damit kein ECDH
// rechnen. Der Umschlag war für so ein Gerät unöffenbar, es quittierte nie, und
// der Verwalter sah nach 20 s „beide Geräte müssen online sein". Betroffen war
// JEDE Kopplung auf ein Android-Gerät, nicht nur der Verwalter-Weg.
const hwDevice = await makeIdentity("Android-Handy (Keystore)");
delete hwDevice.privateKeyJwk;          // Keystore: privater Teil ist nicht auslesbar
hwDevice.keyType = "android-keystore";
hwDevice.keystoreAlias = "aregoland-identity";
setActiveIdentity(hwDevice);
localStorage.removeItem("aregoland_device_seal_key");

// Das Hardware-Gerät baut seinen Koppel-Code — dabei entsteht der Siegel-Schlüssel.
const hwCode = await buildDeviceAddQrPayload(hwDevice);
const hwTarget = await parseDeviceAddQrPayload(hwCode);
ok(!!hwTarget, "Koppel-Code des Hardware-Geräts ist gültig (Selbst-Zertifizierung greift)");
ok(!!hwTarget?.sealPublicKeyJwk, "Hardware-Gerät schickt seinen Siegel-Schlüssel mit");
ok(hwTarget?.deviceId === hwDevice.deviceId, "Geräte-ID bleibt der Fingerabdruck des IDENTITÄTS-Schlüssels");

// Verwalter schickt den Kind-Anker an dieses Hardware-Gerät.
setActiveIdentity(guardian);
relayed.length = 0;
await sendChildAccountAnchorToNewDevice(hwTarget, CHILD_ANCHOR, GUARDIAN_IDS);
const hwEnvelope = await awaitSealed();
ok(!!hwEnvelope, "Umschlag ans Hardware-Gerät ging raus");

// Und das Hardware-Gerät kann ihn öffnen — vor 876y warf das hier
// `device_pairing_no_software_key` und die Kopplung scheiterte still.
setActiveIdentity(hwDevice);
// try/catch, damit der ALTE Zustand als lesbarer Fehlschlag erscheint statt die
// Datei abzubrechen — er warf hier `device_pairing_no_software_key`.
let hwDecoded = null;
let hwError = null;
try { hwDecoded = await decodeReceivedAccountAnchor(hwEnvelope.sealed); } catch (e) { hwError = e?.message || String(e); }
ok(!hwError, `Hardware-Gerät öffnet den Umschlag (Keystore-Konto koppelbar)${hwError ? ` — Fehler: ${hwError}` : ""}`);
ok(hwDecoded?.eudiHash === CHILD_ANCHOR, "Hardware-Gerät liest den richtigen Konto-Anker");
ok(
  hwDecoded?.guardianIds.length === GUARDIAN_IDS.length,
  "auch beim Hardware-Gerät reisen die Verwalter-IDs mit",
);

// Gegenprobe: Ein Software-Gerät sendet WEITER den unveränderten zweiteiligen
// Code — dort darf sich nichts ändern, sonst brechen alte Scanner.
setActiveIdentity(ownDevice);
const swCode = await buildDeviceAddQrPayload(ownDevice);
const swTarget = await parseDeviceAddQrPayload(swCode);
ok(!swTarget?.sealPublicKeyJwk, "Software-Gerät sendet KEINEN Siegel-Schlüssel (Code unverändert)");
ok(swCode.split(":").length === 3, "Software-Code bleibt zweiteilig (Präfix + ID + Schlüssel)");
ok(hwCode.split(":").length === 4, "Hardware-Code trägt genau einen Teil mehr");

// ── 6) Leerer Anker bricht ab ───────────────────────────────────────────────
setActiveIdentity(guardian);
let emptyRejected = false;
try {
  await sendChildAccountAnchorToNewDevice(
    { deviceId: newChildDevice.deviceId, publicKeyJwk: newChildDevice.publicKeyJwk }, "   ", GUARDIAN_IDS,
  );
} catch { emptyRejected = true; }
ok(emptyRejected, "leerer Anker wird abgelehnt statt still zugestellt");

console.log(failed ? `\n${failed} FEHLER` : "\nALL PASS");
process.exit(failed ? 1 : 0);
