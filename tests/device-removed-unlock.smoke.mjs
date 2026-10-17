// Aufgabe 2941e — Entfernt, aufgesperrt, und es bleibt offen.
//
// DER BEFUND (2.7/2.8, HIGH): Ein aus dem Konto entferntes Gerät sperrt sich
// auf das signierte Widerruf-Flag hin selbst (`lockDevice("removed")`). Wer
// davor steht, sperrt es mit dem Entsperr-Geheimnis wieder auf — und beim
// nächsten Kontakt war es wieder zu: der Server hält das Flag weiter, die
// Signatur bleibt gültig, der Aussteller steht im Roster, also sperrte
// `maybeCheckRevocation` erneut und lud neu. Das Entsperr-Geheimnis öffnete
// nichts. Die Stilllegung hatte dafür seit 1159 einen Merker, der Widerruf nie.
//
// WAS HIER GEMESSEN WIRD — mit echter Signatur (WebCrypto), echtem Roster,
// echtem Riegel und dem echten `maybeCheckRevocation`; nur der Server ist ein
// gestellter `fetch`, der immer dasselbe Flag liefert (so wie der echte):
//
//   1. Flag F1 → das Gerät sperrt sich, die Ausstellungs-Zeit liegt im Riegel.
//   2. Aufsperren (`clearDeviceLock`, der Weg des Sperrbildschirms) → offen,
//      F1 ist als erledigt gemerkt.
//   3. KERN: derselbe Kontakt mit demselben Flag F1 → bleibt offen. Mehrfach.
//   4. Eine Sperre von vor 2941e (ohne gemerkte Ausstellungs-Zeit) → nach dem
//      Aufsperren ist F1 ebenfalls erledigt.
//   5. Ein SPÄTERES Flag F2 sperrt wieder — der Merker schaltet den Widerruf
//      nicht ab, er erledigt nur, was schon aufgesperrt ist.
//   6. Der Briefkasten antwortet seit 2941e nur dem Gerät selbst: Token im
//      Kopf; ist er abgewiesen oder fehlt er, eigene Signatur — außer bei
//      einem Fingerabdruck-Konto, das fragt dann gar nicht.
//   7. Ein Flag eines Unbekannten sperrt nie (unverändert, S10).
//   8. `clearOwnRevocationFlag` räumt den Briefkasten: Token im Kopf, eigene
//      Signatur über `<id>device-revoke-clear<ts>`.
//
// Gegenprobe (von Hand, 05.10.2026, danach `git diff` der Quelle leer):
// `if (isRevocationLifted(issuedAt)) return;` in device-revocation.ts
// auskommentiert → ab Block 3 rot (10 Prüfungen); den Merker in
// `clearDeviceLock` abgeschaltet → ab Block 2 rot (12 Prüfungen).
//
// Lauf:  npx tsx tests/device-removed-unlock.smoke.mjs

import { webcrypto } from "node:crypto";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Minimal-Browser ─────────────────────────────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
let reloads = 0;
const listeners = new Map();
globalThis.window = {
  localStorage: globalThis.localStorage,
  location: { reload: () => { reloads++; } },
  addEventListener: (t, f) => listeners.set(t, [...(listeners.get(t) ?? []), f]),
  removeEventListener: () => {},
  dispatchEvent: (ev) => { for (const f of listeners.get(ev.type) ?? []) f(ev); return true; },
};
globalThis.CustomEvent ??= class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init?.detail; }
};
Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;

// ── Der gestellte Server ────────────────────────────────────────────────────
let served = null;          // das Flag, das der Briefkasten gerade hält
const calls = [];           // jede Anfrage: { url, headers, body }
let tokenRejected = false;  // der Server kennt den Token nicht (mehr)
const fakeFetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ url: String(url), headers: init.headers ?? {}, body });
  if (String(url) === "/identity/revocation-check") {
    if (tokenRejected && init.headers?.["x-session-token"]) {
      return { ok: false, status: 401, json: async () => ({ error: "auth_required" }) };
    }
    return { ok: true, status: 200, json: async () => ({ revocation: served }) };
  }
  if (String(url) === "/identity/revocation-clear") {
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  }
  return { ok: false, status: 404, json: async () => ({}) };
};
globalThis.fetch = fakeFetch;
window.fetch = fakeFetch;

// ── Schlüssel ───────────────────────────────────────────────────────────────
const { subtle } = globalThis.crypto;
const ALGO = { name: "ECDSA", namedCurve: "P-256" };
async function makeKey() {
  const kp = await subtle.generateKey(ALGO, true, ["sign", "verify"]);
  return {
    priv: kp.privateKey,
    publicKeyJwk: await subtle.exportKey("jwk", kp.publicKey),
    privateKeyJwk: await subtle.exportKey("jwk", kp.privateKey),
  };
}
async function sign(priv, data) {
  const buf = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, priv, new TextEncoder().encode(data));
  return Buffer.from(buf).toString("base64");
}

const A = { id: "issuer-device-a", ...(await makeKey()) };   // das Gerät, das entfernt
const B = { id: "removed-device-b", ...(await makeKey()) };  // dieses Gerät
const X = { id: "stranger-device-x", ...(await makeKey()) }; // nicht im Roster

const { IDENTITY_STORAGE_KEY } = await import("../src/app/auth/identity.ts");
const { ROSTER_KEY } = await import("../src/app/lib/account-devices.ts");
const {
  DEVICE_LOCK_KEY, REVOCATION_LIFTED_KEY, getDeviceLock, isDeviceLocked, clearDeviceLock,
} = await import("../src/app/auth/device-lock.ts");
const { maybeCheckRevocation, clearOwnRevocationFlag } = await import("../src/app/auth/device-revocation.ts");
// 2943 C12: a forced check waits FORCED_CHECK_MIN_GAP_MS after the previous one
// (a frame flood is no request flood); the clock moves past that floor before
// every forced check here, so each one really asks.
const { FORCED_CHECK_MIN_GAP_MS } = await import("../src/app/auth/device-revocation.ts");
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
const forceCheck = () => { skew += FORCED_CHECK_MIN_GAP_MS + 100; return maybeCheckRevocation({ force: true }); };

store.set(IDENTITY_STORAGE_KEY, JSON.stringify({
  deviceId: B.id,
  displayName: "B",
  publicKeyJwk: B.publicKeyJwk,
  privateKeyJwk: B.privateKeyJwk,
  createdAt: new Date().toISOString(),
  keyMaterial: "software",
  keyType: "jwk",
}));
store.set(ROSTER_KEY, JSON.stringify({ [A.id]: { deviceId: A.id, publicKeyJwk: A.publicKeyJwk } }));
(await import("../src/app/auth/session-token.ts")).setSessionToken("token-b");

/** Ein Flag, wie `reportDeviceRevoked` es signiert. */
async function flagFrom(issuer, issuedAt) {
  return {
    target_device_id: B.id,
    issuer_device_id: issuer.id,
    action: "revoke",
    issued_at: issuedAt,
    signature: await sign(issuer.priv, `${B.id}device-revoke${issuer.id}${issuedAt}`),
  };
}

const t1 = new Date(Date.now() - 60 * 60_000).toISOString();
const F1 = await flagFrom(A, t1);

// ── 1. Flag F1 sperrt ───────────────────────────────────────────────────────
served = F1;
await forceCheck();
ok("1 F1 sperrt das Gerät", isDeviceLocked() === true);
ok("1 Grund: entfernt", getDeviceLock()?.reason === "removed");
ok("1 Ausstellungs-Zeit liegt im Riegel", getDeviceLock()?.issuedAt === t1);
ok("1 neu geladen", reloads === 1);

// ── 2. Aufsperren ───────────────────────────────────────────────────────────
clearDeviceLock();
ok("2 offen", isDeviceLocked() === false);
ok("2 F1 ist als erledigt gemerkt", store.get(REVOCATION_LIFTED_KEY) === t1);

// ── 3. KERN: derselbe Kontakt, dasselbe Flag — bleibt offen ─────────────────
const before3 = calls.filter((c) => c.url === "/identity/revocation-check").length;
for (let i = 0; i < 3; i++) await forceCheck();
ok("3 der Briefkasten wurde wirklich gefragt (3×)",
  calls.filter((c) => c.url === "/identity/revocation-check").length === before3 + 3);
ok("3 dasselbe Flag sperrt NICHT erneut", isDeviceLocked() === false);
ok("3 kein Riegel im Speicher", !store.has(DEVICE_LOCK_KEY));
ok("3 kein weiteres Neuladen", reloads === 1);

// ── 4. Sperre von vor 2941e (ohne Ausstellungs-Zeit) ────────────────────────
store.delete(REVOCATION_LIFTED_KEY);
store.set(DEVICE_LOCK_KEY, JSON.stringify({ reason: "removed", at: new Date(Date.now() - 30 * 60_000).toISOString() }));
ok("4 alte Sperre gilt", getDeviceLock()?.reason === "removed");
clearDeviceLock();
const lifted4 = store.get(REVOCATION_LIFTED_KEY);
ok("4 Merker gesetzt (Zeit des Aufsperrens)", typeof lifted4 === "string" && Date.parse(lifted4) >= Date.parse(t1));
await forceCheck();
ok("4 F1 sperrt auch danach nicht", isDeviceLocked() === false);

// ── 5. Ein späteres Flag sperrt wieder ──────────────────────────────────────
const t2 = new Date(Date.now() + 1000).toISOString();
served = await flagFrom(A, t2);
await forceCheck();
ok("5 späteres Flag F2 sperrt", isDeviceLocked() === true);
ok("5 Riegel trägt F2", getDeviceLock()?.issuedAt === t2);
clearDeviceLock();
ok("5 nach dem Aufsperren ist F2 gemerkt", store.get(REVOCATION_LIFTED_KEY) === t2);
await forceCheck();
ok("5 F2 sperrt danach nicht mehr", isDeviceLocked() === false);

// ── 6. Ausweis am Briefkasten ───────────────────────────────────────────────
const checks = () => calls.filter((c) => c.url === "/identity/revocation-check");
ok("6a Token reist im Kopf mit", checks().at(-1)?.headers?.["x-session-token"] === "token-b");
ok("6a mit Token keine Signatur nötig", checks().at(-1)?.body?.signature === undefined);

async function verifiesAsB(body) {
  try {
    const pub = await subtle.importKey("jwk", B.publicKeyJwk, ALGO, false, ["verify"]);
    return await subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, pub,
      Uint8Array.from(Buffer.from(body.signature, "base64")),
      new TextEncoder().encode(`${B.id}device-revocation-check${body.timestamp}`),
    );
  } catch { return false; }
}
served = null;
// 6b: Token abgewiesen (Server-Neustart; seit 2912v auch beim Entfernen selbst)
// → derselbe Abruf noch einmal mit eigener Signatur.
tokenRejected = true;
const n6b = checks().length;
await forceCheck();
ok("6b nach 401 ein zweiter Abruf", checks().length === n6b + 2);
ok("6b … mit eigener Signatur", await verifiesAsB(checks().at(-1)?.body ?? {}));
// 3359: der abgewiesene Token gilt danach nicht mehr — der nächste Abruf fragt
// nicht wieder mit ihm, bis ein neuer `auth_ok` einen bringt.
ok("6b … und der abgewiesene Token gilt nicht mehr",
  (await import("../src/app/auth/session-token.ts")).getSessionToken() === null);
tokenRejected = false;

// 6c: gar kein Token → eigene Signatur (Software-Schlüssel signiert still).
const { clearSessionToken, setSessionToken } = await import("../src/app/auth/session-token.ts");
clearSessionToken();
const n6c = checks().length;
await forceCheck();
ok("6c ohne Token: ein Abruf", checks().length === n6c + 1);
ok("6c … ohne Token im Kopf", checks().at(-1)?.headers?.["x-session-token"] === undefined);
ok("6c … mit eigener Signatur", await verifiesAsB(checks().at(-1)?.body ?? {}));

// 6d: Fingerabdruck-Konto ohne Token → kein Abruf (keine Touch-Abfrage je
// Kontakt-Moment), keine Sperre; es fragt mit dem nächsten Token.
const swIdentity = store.get(IDENTITY_STORAGE_KEY);
store.set(IDENTITY_STORAGE_KEY, JSON.stringify({ ...JSON.parse(swIdentity), keyType: "webauthn", privateKeyJwk: undefined }));
served = await flagFrom(A, new Date(Date.now() + 5000).toISOString());
const n6d = calls.length;
await forceCheck();
ok("6d Touch-Konto ohne Token: keine Anfrage", calls.length === n6d);
ok("6d … und keine Sperre", isDeviceLocked() === false);
store.set(IDENTITY_STORAGE_KEY, swIdentity);
setSessionToken("token-b");

// ── 7. Unbekannter Aussteller sperrt nie ────────────────────────────────────
served = await flagFrom(X, new Date(Date.now() + 10_000).toISOString());
await forceCheck();
ok("7 Flag eines Unbekannten sperrt nicht", isDeviceLocked() === false);

// ── 8. Briefkasten aufräumen ────────────────────────────────────────────────
await clearOwnRevocationFlag();
const clear = calls.filter((c) => c.url === "/identity/revocation-clear").at(-1);
ok("8 Räum-Anfrage ging hinaus", !!clear);
ok("8 für dieses Gerät", clear?.body?.device_id === B.id);
ok("8 Token im Kopf", clear?.headers?.["x-session-token"] === "token-b");
let sigOk = false;
try {
  const pub = await subtle.importKey("jwk", B.publicKeyJwk, ALGO, false, ["verify"]);
  sigOk = await subtle.verify(
    { name: "ECDSA", hash: "SHA-256" }, pub,
    Uint8Array.from(Buffer.from(clear.body.signature, "base64")),
    new TextEncoder().encode(`${B.id}device-revoke-clear${clear.body.timestamp}`),
  );
} catch { sigOk = false; }
ok("8 eigene Signatur über <id>device-revoke-clear<ts>", sigOk);

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
