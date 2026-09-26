// Aufgabe 2138 — ZWEI ENTSCHEIDUNGEN ZUR SELBEN PERSON (1824n, Fall 18).
//
// DER BEFUND (gemessen 1824n gegen `8303e6e9`). Das Verwalter-Gerät ist
// offline. Das FSK-12-Kind meldet „Anfrage angenommen", danach „blockiert" —
// beides zur selben Person. `relayKey` bildete für `child_request_decision` den
// Schlüssel aus der Person allein, der zweite Stand ersetzte also den ersten in
// der Warteschlange. Das Gerät kam zurück, bekam EINEN Umschlag und legte EINEN
// Eintrag ab; und auch der Eintrag im Entscheidungs-Log galt je Person. Dass das
// Kind die Anfrage erst angenommen hatte, erfuhr der Verwalter nie.
//
// WAS HIER LÄUFT. Echter `signaling-server/server.js` auf Wegwerf-Datenbank,
// echte Verknüpfung über `/child-link`, echter Konto-Anker über
// `/eudi/register`. Das Kind in DIESEM Prozess mit dem echten
// `guardian-relay-outbox.ts` über den echten Sender
// `notifyGuardiansOfChildDecision`, Quittung und Anmelde-Rahmen verteilt wie
// `use-inbox-listener.ts`. Das Verwalter-Gerät ist ein EIGENER Prozess
// (`harness/guardian-device-proc.mjs`) mit der echten Empfangs-Verdrahtung:
// `handleGuardianRelay` → `child-decision-log.ts`, Quittung über das echte
// `relayToInbox`, Anmeldung über das echte `pullChildGuardianStates`.
//
//   Fall 18   Gerät offline, „angenommen" dann „blockiert" zur selben Person,
//             Gerät zurück → BEIDE kommen an, BEIDE stehen im Log, die
//             Warteschlange ist danach leer
//   Fall 18b  hin und her (angenommen, blockiert, angenommen, blockiert,
//             abgelehnt) → höchstens eine Zeile je Entscheidung, nichts stapelt
//             sich — in der Warteschlange wie im Log
//
// Gegenproben (je gefahren und je zurückgenommen):
//   `relayKey` wieder nur aus der Person            → 18 und 18b rot
//   Log-Eintrag wieder je Person statt je Entscheidung → 18 und 18b rot
//   Schlüssel je Meldung (Zufall statt Entscheidung)  → 18b rot (stapelt)
//
// Lauf:  npx tsx tests/guardian-decision-events.smoke.mjs

import { spawn } from "node:child_process";
import { unlinkSync, existsSync } from "node:fs";
import path from "node:path";
import { webcrypto } from "node:crypto";
import { smokePort } from "../signaling-server/test-port.mjs";
import { smokeDbPath } from "../signaling-server/test-db.mjs";

// ── Browser-Umgebung des Kindes ──────────────────────────────────────────────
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
globalThis.WebSocket = globalThis.WebSocket ?? { OPEN: 1 };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const TEST_DB = smokeDbPath("guardian-decision-events-smoke.db");
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

// Weck-Rufe des Kindes gehen nirgends hin; alles andere an den Test-Server.
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes("/push/wakeup")) return { ok: true, status: 200, json: async () => ({}) };
  return realFetch(url.startsWith("/") ? BASE + url : input, init);
};

const { signChildLink, signEudiRegister, online } = await import("../signaling-server/test-child-identity.mjs");
const { deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const relay = await import("../src/app/lib/guardian-relay-outbox.ts");
const { notifyGuardiansOfChildDecision } = await import("../src/app/lib/parent-inbox.ts");

relay.setGuardianRelayAckWaitForTests(1200);

const root = path.resolve(import.meta.dirname, "..");
const TSX = path.join(root, "node_modules/.bin/tsx");
const DEVICE = path.join(root, "tests/harness/guardian-device-proc.mjs");

for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
const server = spawn(process.execPath, [path.join(root, "signaling-server/server.js")], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: "test", S3_BUCKET: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
const serverOutput = [];
server.stdout.on("data", (b) => serverOutput.push(b.toString()));
server.stderr.on("data", (b) => serverOutput.push(b.toString()));
let serverExit = null;
server.on("exit", (code) => { serverExit = code; });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
async function until(cond, ms = 15_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await cond()) return true;
    await sleep(80);
  }
  return !!(await cond());
}
async function waitForReady() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (serverExit !== null) throw new Error(`Server beim Start beendet (code=${serverExit})`);
    try { if ((await realFetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) return; } catch {}
    await sleep(100);
  }
  throw new Error("server not ready");
}
async function post(p, body) {
  const r = await realFetch(`${BASE}${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function makeKeys() {
  const kp = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await webcrypto.subtle.exportKey("jwk", kp.publicKey);
  const privJwk = await webcrypto.subtle.exportKey("jwk", kp.privateKey);
  const id = await deriveDeviceIdFromJwk(jwk);
  return {
    id, jwk, priv: kp.privateKey,
    identity: { deviceId: id, displayName: "", publicKeyJwk: jwk, privateKeyJwk: privJwk, createdAt: new Date().toISOString(), keyType: "jwk" },
  };
}

/** The guardian device: a process of its own (see the harness head). */
function guardianProcess() {
  const proc = spawn(TSX, [DEVICE], { cwd: root, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, RIG_PORT: String(TEST_PORT) } });
  const waiting = new Map();
  let nextId = 1;
  let ready;
  const readyP = new Promise((r) => { ready = r; });
  let buf = "";
  let stderr = "";
  proc.stderr.on("data", (d) => { stderr += d; });
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.startsWith("@@RIG ")) continue;
      const msg = JSON.parse(line.slice(6));
      if (msg.type === "ready") ready();
      else if (msg.type === "reply") {
        const w = waiting.get(msg.id);
        waiting.delete(msg.id);
        if (msg.error) w?.reject(new Error(msg.error));
        else w?.resolve(msg.result);
      }
    }
  });
  proc.on("exit", (code) => {
    for (const w of waiting.values()) w.reject(new Error(`guardian exited (${code}): ${stderr.slice(-2000)}`));
  });
  const call = async (cmd, args) => {
    await readyP;
    const id = nextId++;
    const p = new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
    proc.stdin.write(`${JSON.stringify({ id, cmd, args })}\n`);
    return p;
  };
  return { call, proc, end() { proc.stdin.end(); } };
}

/** The child: the real module in this process, its line to the real server. */
let childWs = null;
async function childConnect(childKeys, watchIds) {
  let authOk = null;
  const ws = await online(TEST_PORT, childKeys, { watchIds, hideOnlineStatus: true, onAuthOk: (m) => { authOk = m; } });
  childWs = ws;
  ws.on("message", (m) => {
    let msg;
    try { msg = JSON.parse(m.toString()); } catch { return; }
    // Verteilung wie in use-inbox-listener.ts.
    if (msg.type === "guardian_relay_ack" && typeof msg.child_id === "string") void relay.handleGuardianRelayAck(msg);
    if (msg.type === "guardian_pull_child_state" && typeof msg.child_id === "string") relay.noteGuardianReturned(msg);
  });
  ws.send(JSON.stringify({ type: "join", roomId: `inbox:${childKeys.id}` }));
  globalThis.__aregolandWs = ws;
  await sleep(120);
  const ids = new Set(Object.keys(authOk?.keys ?? {}));
  for (const [id, on] of Object.entries(authOk?.statuses ?? {})) if (on === true) ids.add(id);
  relay.noteGuardianPresence([...ids], { reconnected: true });
  await relay.flushGuardianRelayOutbox();
  return [...ids];
}

const decisionsQueued = (person) =>
  relay.loadGuardianRelays().filter((i) => i.payload.t === "child_request_decision" && i.payload.from_device_id === person);
const decisionsLogged = (log, person) => log.filter((n) => n.fromDeviceId === person);

const guardian = guardianProcess();
try {
  await waitForReady();
  const g = await makeKeys();
  const child = await makeKeys();
  const hash = "eudi-hash-2138";
  const reg = await post("/eudi/register", await signEudiRegister(g, hash));
  if (reg.status !== 200) throw new Error(`/eudi/register ${reg.status} ${JSON.stringify(reg.json)}`);
  await guardian.call("init", { identity: g.identity, eudi: hash, childId: child.id });
  await guardian.call("up");
  const link = await post("/child-link", await signChildLink(child, g));
  if (link.status !== 200) throw new Error(`/child-link ${link.status} ${JSON.stringify(link.json)}`);

  // Das Kind-Gerät: der Verwalter als Kontakt mit seiner Geräte-Liste.
  localStorage.setItem("aregoland_identity", JSON.stringify({ ...child.identity, guardians: [g.id] }));
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: g.id, displayName: "Mama", publicKeyJwk: g.jwk, addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  localStorage.setItem("aregoland_contact_device_rosters", JSON.stringify({
    [g.id]: { devices: [{ deviceId: g.id, publicKeyJwk: g.jwk, isMain: true, updatedAt: "2026-01-01T00:00:00.000Z" }], updatedAt: "2026-01-01T00:00:00.000Z" },
  }));
  relay.resetGuardianRelayOnlineState();
  const seen = await childConnect(child, [g.id]);
  ok(seen.includes(g.id), "Aufbau: das Kind sieht das Verwalter-Gerät online");

  // ── Fall 18: zwei Entscheidungen zur selben Person, Gerät offline ──────────
  {
    const PERSON = "a1b2c3d4e5f6a1b2c3d4e5f6";
    await guardian.call("down");
    const before = (await guardian.call("state")).envelopes;
    notifyGuardiansOfChildDecision({ decision: "accepted", fromDeviceId: PERSON, fromDisplayName: "Lena" });
    notifyGuardiansOfChildDecision({ decision: "blocked", fromDeviceId: PERSON, fromDisplayName: "Lena" });
    await relay.flushGuardianRelayOutbox();
    // Fixed wait on purpose: absence check — the device is down, no decision may leave the queue in this window.
    await sleep(300);
    const waiting = decisionsQueued(PERSON).map((i) => i.payload.decision).sort();
    ok(waiting.join(",") === "accepted,blocked",
       `Fall 18: beide Entscheidungen warten beim Kind (vorher: nur die zweite) — wartend: ${waiting.join(",")}`);

    await guardian.call("up");                        // zurück, meldet sich beim Kind an
    const angekommen = await until(async () => {
      const { log } = await guardian.call("state");
      return decisionsLogged(log, PERSON).length >= 2;
    });
    const st = await guardian.call("state");
    const logged = decisionsLogged(st.log, PERSON).map((n) => n.decision).sort();
    ok(angekommen && logged.join(",") === "accepted,blocked",
       `Fall 18: der Verwalter hat BEIDE im Log — „angenommen" geht nicht verloren (Log: ${logged.join(",")})`);
    ok(st.envelopes - before >= 2, `Fall 18: zwei Umschläge kamen an (${st.envelopes - before})`);
    ok(await until(() => decisionsQueued(PERSON).length === 0),
       "Fall 18: mit den Quittungen ist die Warteschlange des Kindes leer");
  }

  // ── Fall 18b: hin und her — nichts stapelt sich ────────────────────────────
  {
    const PERSON = "0f0e0d0c0b0a0f0e0d0c0b0a";
    await guardian.call("down");
    for (const decision of ["accepted", "blocked", "accepted", "blocked", "rejected", "blocked"]) {
      notifyGuardiansOfChildDecision({ decision, fromDeviceId: PERSON, fromDisplayName: "Tom" });
    }
    await relay.flushGuardianRelayOutbox();
    // Fixed wait on purpose: absence check — the device is down, no decision may leave the queue in this window.
    await sleep(300);
    const waiting = decisionsQueued(PERSON).map((i) => i.payload.decision);
    ok(waiting.length === 3 && new Set(waiting).size === 3,
       `Fall 18b: sechs Entscheidungen, höchstens eine wartende je Entscheidung (${waiting.join(",")})`);
    ok(waiting[waiting.length - 1] === "blocked", "Fall 18b: die jüngste Entscheidung steht zuletzt an");

    await guardian.call("up");
    ok(await until(() => decisionsQueued(PERSON).length === 0),
       "Fall 18b: nach der Rückkehr ist die Warteschlange leer");
    const { log } = await guardian.call("state");
    const logged = decisionsLogged(log, PERSON).map((n) => n.decision).sort();
    ok(logged.join(",") === "accepted,blocked,rejected",
       `Fall 18b: im Log eine Zeile je Entscheidung, nicht je Meldung (${logged.join(",")})`);
    ok(decisionsLogged(log, "a1b2c3d4e5f6a1b2c3d4e5f6").length === 2,
       "Fall 18b: die Zeilen zur ersten Person bleiben unberührt");
  }
} catch (err) {
  failed++;
  console.error(err?.stack || err);
  console.error("--- server output ---\n" + serverOutput.slice(-15).join(""));
} finally {
  try { childWs?.close(); } catch {}
  guardian.end();
  await sleep(400);
  try { guardian.proc.kill("SIGTERM"); } catch {}
  try { server.kill("SIGTERM"); } catch {}
  await sleep(200);
  for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  console.log(failed === 0 ? "\nguardian-decision-events: ALL PASS" : `\n✗ guardian-decision-events: ${failed} Prüfung(en) rot`);
  process.exit(failed === 0 ? 0 : 1);
}
