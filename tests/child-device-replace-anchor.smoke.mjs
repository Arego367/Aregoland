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

const { deriveDeviceId, exportKeyPairAsJWK, generateIdentityKeyPair } =
  await import("../src/app/auth/crypto.ts");
const { sendChildAccountAnchorToNewDevice, sendAccountAnchorToNewDevice, decodeReceivedAccountAnchor } =
  await import("../src/app/lib/device-pairing.ts");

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

/** Holt den zuletzt über den Relay gegangenen Anker-Umschlag. */
function lastSealed() {
  for (let i = relayed.length - 1; i >= 0; i--) {
    const m = relayed[i];
    if (m && m.type === "device_add_anchor" && typeof m.sealed === "string") return m;
  }
  return null;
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
// Der Relay ist asynchron (WS öffnet im nächsten Takt) — kurz warten.
await new Promise((r) => setTimeout(r, 30));
const envelope = lastSealed();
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
await new Promise((r) => setTimeout(r, 30));
const ownEnvelope = lastSealed();
ok(!!ownEnvelope, "Selbst-Koppel-Umschlag ging raus");
setActiveIdentity(newChildDevice);
const ownDecoded = await decodeReceivedAccountAnchor(ownEnvelope.sealed);
ok(ownDecoded.eudiHash === "f".repeat(64), "Selbst-Koppeln: eigener Anker kommt an");
ok(typeof ownDecoded.accountSecret === "string" && ownDecoded.accountSecret.length > 0, "Selbst-Koppeln: Konto-Geheimnis reist weiter mit");
ok(ownDecoded.guardianIds.length === 0, "Selbst-Koppeln: keine Verwalter-IDs im Umschlag");

// ── 5) Leerer Anker bricht ab ───────────────────────────────────────────────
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
