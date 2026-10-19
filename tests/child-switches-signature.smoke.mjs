// Smoke-Test Aufgabe 986 — die ECHTE Client-Funktion gegen den ECHTEN Server.
//
// `signaling-server/child-settings-signature.smoke.mjs` klagt die Server-Seite
// ein (unsigniert → 400, fremd signiert → 403, Werte-Tausch → 403). Was dort
// NICHT geprüft wird: ob der Client denselben String signiert, den der Server
// nachrechnet. Beide Seiten bauen ihn getrennt (`childSwitchesSignedValues` in
// `src/app/lib/child-switches-send.ts` und in `signaling-server/server.js`) —
// ein einziges verrücktes Zeichen auf einer Seite, und JEDER Verwalter-Klick
// läuft in `invalid_signature`, obwohl beide Dateien für sich gelesen richtig
// aussehen. Der Server-Smoke merkte davon nichts: der prüft mit dem
// Test-Helfer, nicht mit dem App-Code.
//
// Darum hier: `postChildSwitches` aus dem App-Code (die Funktion, die der
// Verwalter-Schalter im FamilyTab aufruft) redet mit einem echten
// signaling-server. Geprüft wird
//   1. Anrufen aus  → 200, und der Server-Schalter steht danach wirklich aus,
//   2. Anrufen an   → 200, Server-Schalter wieder an,
//   3. Gegenprobe: derselbe signierte Aufruf mit nachträglich verdrehtem Wert
//      → 403 (belegt, dass hier nicht irgendeine Signatur durchgewunken wird).
//
// 2373c: also the other two switches, each SET — alone and all three at once —
// with the server state read back, plus the tamper counter-probe on the cap.
// Measured 2 of 2 red: client `num` -> `String(v) + '.0'` (red at 'client call
// 'max participants 3' accepted'); the server's cap `UPDATE` commented out
// (red at 'server cap is 3').
//
// Prüfstein: ein Zeichen in `childSwitchesSignedValues` auf EINER der beiden
// Seiten ändern → 1 und 2 werden rot.
//
// Läuft als:  npx tsx tests/child-switches-signature.smoke.mjs

import assert from "node:assert";
import { spawn } from "node:child_process";
import { unlinkSync, existsSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { smokePort } from "../signaling-server/test-port.mjs";
import { smokeDbPath } from '../signaling-server/test-db.mjs';

// Browser-Umgebung, die der App-Code beim Laden erwartet.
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

const TEST_DB = smokeDbPath("child-switches-signature-smoke.db");
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

const { postChildSwitches } = await import("../src/app/lib/child-switches-send.ts");
const { deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { signChildLink, whoamiOwnerRequest, online } = await import("../signaling-server/test-child-identity.mjs");

// `postChildSwitches` ruft `fetch('/child-settings')` mit relativem Pfad auf —
// im Browser die eigene Herkunft, hier der Test-Server.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) =>
  realFetch(typeof input === "string" && input.startsWith("/") ? BASE + input : input, init);

for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
// Pfad am Test-Ort festmachen, nicht am Arbeitsverzeichnis des Aufrufers.
const SERVER_JS = new URL("../signaling-server/server.js", import.meta.url).pathname;
const server = spawn(process.execPath, [SERVER_JS], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: "test", S3_BUCKET: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
const serverOutput = [];
server.stdout.on("data", (b) => serverOutput.push(b.toString()));
server.stderr.on("data", (b) => serverOutput.push(b.toString()));
let serverExit = null;
server.on("exit", (code, signal) => { serverExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverExit) throw new Error(`Server beim Start beendet (code=${serverExit.code})`);
    try {
      const r = await realFetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server not ready");
}
// Server-Wahrheit (`user_auth.calls_enabled`) aus /whoami — seit 1276 nur mit
// Eigentümer-Nachweis: das Kind fragt nach seinem eigenen Konto.
async function callsEnabled(child) {
  return (await switches(child))?.calls_enabled;
}
// 2373c: all three switches as the server holds them (the same /whoami answer).
async function switches(child) {
  const r = await realFetch(`${BASE}/whoami/${encodeURIComponent(child.id)}`, await whoamiOwnerRequest(child));
  return await r.json().catch(() => null);
}

let sockets = [];
let failed = false;
try {
  await waitForReady();

  // Verwalter- und Kind-Identität. Der Verwalter kriegt die Form, die der
  // App-Code erwartet (`UserIdentity` mit privateKeyJwk) — genau die signiert
  // `postChildSwitches` über `getSigningKey`.
  const { subtle } = webcrypto;
  const mk = async () => {
    const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const jwk = await subtle.exportKey("jwk", kp.publicKey);
    return { id: await deriveDeviceIdFromJwk(jwk), jwk, priv: kp.privateKey, privJwk: await subtle.exportKey("jwk", kp.privateKey) };
  };
  const guardianKeys = await mk();
  const childKeys = await mk();
  const guardian = {
    deviceId: guardianKeys.id,
    displayName: "Verwalter",
    publicKeyJwk: guardianKeys.jwk,
    privateKeyJwk: guardianKeys.privJwk,
    createdAt: new Date().toISOString(),
    keyType: "jwk",
  };

  // Signaturen werden gegen den live im WS-Login bewiesenen Schlüssel geprüft
  // (374) — der Verwalter muss also online sein, wie im Betrieb auch.
  sockets = [await online(TEST_PORT, guardianKeys, { fsk: 18 })];
  const link = await realFetch(`${BASE}/child-link`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    // 1353d: `/child-link` verlangt jetzt AUCH die Unterschrift des Verwalters —
    // darum die ganze Identität übergeben, nicht nur seine Kennung.
    body: JSON.stringify(await signChildLink(childKeys, guardianKeys)),
  });
  assert.equal(link.status, 200, "child-link");
  assert.equal(await callsEnabled(childKeys), true, "Ausgangslage: Anrufen ist an");

  // 1) Der echte Verwalter-Klick „Anrufe aus".
  const off = await postChildSwitches(guardian, childKeys.id, { calls_enabled: false });
  assert.equal(off.status, 200, `Client-Aufruf 'Anrufe aus' akzeptiert (${await off.clone().text()})`);
  assert.equal(await callsEnabled(childKeys), false, "Server-Schalter steht auf aus");

  // 2) …und wieder an.
  const on = await postChildSwitches(guardian, childKeys.id, { calls_enabled: true });
  assert.equal(on.status, 200, "Client-Aufruf 'Anrufe an' akzeptiert");
  assert.equal(await callsEnabled(childKeys), true, "Server-Schalter steht wieder auf an");

  // 2b) 2373c: the OTHER two switches. Until 2373c only `calls_enabled` was
  //     ever sent, so the signed encoding of `nickname_self_edit` and
  //     `max_call_participants` never met the server's: a client `num` that
  //     signed `3.0` where the server signs `3` stayed green (measured 1352h).
  //     Every field is sent SET here, each alone and all three together, and
  //     the server state must really change (a value the default does not
  //     have, so "unchanged" is not mistaken for "applied").
  const before = await switches(childKeys);
  assert.equal(before?.max_call_participants !== 3 && before?.nickname_self_edit !== true, true,
    `precondition: the defaults differ from the values sent below (${JSON.stringify(before && { m: before.max_call_participants, n: before.nickname_self_edit })})`);
  const cap = await postChildSwitches(guardian, childKeys.id, { max_call_participants: 3 });
  assert.equal(cap.status, 200, `client call 'max participants 3' accepted (${await cap.clone().text()})`);
  assert.equal((await switches(childKeys))?.max_call_participants, 3, "server cap is 3");
  const nick = await postChildSwitches(guardian, childKeys.id, { nickname_self_edit: true });
  assert.equal(nick.status, 200, `client call 'nickname self edit on' accepted (${await nick.clone().text()})`);
  assert.equal((await switches(childKeys))?.nickname_self_edit, true, "server nickname switch is on");
  const all = await postChildSwitches(guardian, childKeys.id, { nickname_self_edit: false, calls_enabled: false, max_call_participants: 5 });
  assert.equal(all.status, 200, `client call with all three switches set accepted (${await all.clone().text()})`);
  const after = await switches(childKeys);
  assert.deepEqual([after?.nickname_self_edit, after?.calls_enabled, after?.max_call_participants], [false, false, 5],
    "server holds all three values of the combined call");
  const back = await postChildSwitches(guardian, childKeys.id, { calls_enabled: true });
  assert.equal(back.status, 200, "client call 'calls on' accepted again");
  assert.equal(await callsEnabled(childKeys), true, "calls are on again for the counter-probe below");

  // 3) Gegenprobe: die vom Client gebaute Anfrage abfangen und den Wert drehen.
  //    Ohne mitsignierte Werte käme das durch.
  let capturedBody = null;
  globalThis.fetch = async (input, init) => {
    capturedBody = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  await postChildSwitches(guardian, childKeys.id, { calls_enabled: true });
  globalThis.fetch = realFetch;
  assert.ok(capturedBody?.signature, "Client schickt eine Signatur mit");
  assert.ok(capturedBody?.timestamp, "Client schickt einen Zeitstempel mit");
  const tampered = await realFetch(`${BASE}/child-settings`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...capturedBody, calls_enabled: false }),
  });
  assert.equal(tampered.status, 403, "verdrehter Wert wird abgewiesen");
  assert.equal((await tampered.json()).error, "invalid_signature", "verdrehter Wert → invalid_signature");
  assert.equal(await callsEnabled(childKeys), true, "Anrufen ist unverändert an");

  // 3b) 2373c: the same counter-probe on the number: the cap is signed too.
  globalThis.fetch = async (input, init) => {
    capturedBody = JSON.parse(init.body);
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };
  try { await postChildSwitches(guardian, childKeys.id, { max_call_participants: 4 }); } finally { globalThis.fetch = realFetch; }
  const tamperedCap = await realFetch(`${BASE}/child-settings`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...capturedBody, max_call_participants: 8 }),
  });
  assert.equal(tamperedCap.status, 403, "a turned cap is refused");
  assert.equal((await switches(childKeys))?.max_call_participants, 5, "the cap is unchanged");

  console.log("child-switches-signature: ALL PASS");
} catch (err) {
  failed = true;
  console.error(err?.stack || err);
  console.error("--- server output ---\n" + serverOutput.slice(-10).join(""));
} finally {
  try { for (const s of sockets) s.close(); } catch {}
  try { server.kill("SIGTERM"); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
