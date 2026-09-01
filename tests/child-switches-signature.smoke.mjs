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
const { signChildLink, online } = await import("../signaling-server/test-child-identity.mjs");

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
// Server-Wahrheit (`user_auth.calls_enabled`) aus der Basis-Antwort von /whoami.
async function callsEnabled(childId) {
  const r = await realFetch(`${BASE}/whoami/${encodeURIComponent(childId)}`);
  return (await r.json().catch(() => null))?.calls_enabled;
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
  assert.equal(await callsEnabled(childKeys.id), true, "Ausgangslage: Anrufen ist an");

  // 1) Der echte Verwalter-Klick „Anrufe aus".
  const off = await postChildSwitches(guardian, childKeys.id, { calls_enabled: false });
  assert.equal(off.status, 200, `Client-Aufruf 'Anrufe aus' akzeptiert (${await off.clone().text()})`);
  assert.equal(await callsEnabled(childKeys.id), false, "Server-Schalter steht auf aus");

  // 2) …und wieder an.
  const on = await postChildSwitches(guardian, childKeys.id, { calls_enabled: true });
  assert.equal(on.status, 200, "Client-Aufruf 'Anrufe an' akzeptiert");
  assert.equal(await callsEnabled(childKeys.id), true, "Server-Schalter steht wieder auf an");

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
  assert.equal(await callsEnabled(childKeys.id), true, "Anrufen ist unverändert an");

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
