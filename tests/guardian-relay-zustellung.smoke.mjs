// Aufgabe 1824 — Die Kind→Verwalter-Warteschlange gegen den ECHTEN Server:
// „zugestellt" heißt, das Verwalter-Gerät hat quittiert — nicht, dass es bei der
// LETZTEN Momentaufnahme online war.
//
// DER BEFUND (gemessen 1824b). Das Kind meldet sich versteckt an und bekommt
// zwischen zwei Momentaufnahmen nichts. Ging ein Verwalter-Gerät dazwischen
// offline, schickte das Kind trotzdem, trug das Gerät als bedient ein und warf
// den Eintrag weg. Bei einem Verwalter mit einem Gerät war die Meldung ganz weg —
// auch nach Neuverbindung beider Seiten ging nichts mehr raus.
//
// WAS HIER LÄUFT. Echter `signaling-server/server.js` auf Wegwerf-Datenbank,
// echte Verknüpfung über `/child-link` (Mit-Verwalter mit Zustimmung), echtes
// Zweitgerät über `/eudi/register` + `/identity/link`. Auf der Kind-Seite das
// echte Modul `guardian-relay-outbox.ts` über die echten Sender aus
// `parent-inbox.ts` — eine Bitte (`requestSpaceJoinApproval`) UND eine
// Info-Meldung (`notifyGuardiansIfChildCloudService`; bis 3023 die Entscheidung
// eines Kindes ab 12, die es nicht mehr gibt). Den Stand aus `auth_ok` gibt
// der Lauf so an `noteGuardianPresence`, wie `use-inbox-listener.ts` es tut
// (Schlüssel + `statuses === true`), und Quittung wie Anmelde-Rahmen so an das
// Modul, wie der Listener sie verteilt.
//
// Die Verwalter-Geräte sind rohe, angemeldete Leitungen. Sie öffnen den Umschlag
// mit dem echten `openGuardianRelay` und quittieren mit dem echten
// `buildGuardianRelayAck` über einen frischen Relay-Socket in `inbox:<Kind>` —
// derselbe Weg wie `relayToInbox`. NICHT gefahren wird damit die Verdrahtung in
// `handleGuardianRelay` (`use-child-actions.ts`, ein React-Hook): dass dort nach
// dem Ablegen quittiert wird, steht im Code, nicht in diesem Lauf.
//
//   Fall 8  ein Verwalter, EIN Gerät, geht zwischen den Momentaufnahmen offline
//           → Meldung bleibt, Weck-Ruf, kommt an, sobald das Gerät zurück ist
//   Fall 8' dasselbe, aufgelöst durch Neuverbindung des Kindes (1824b-Weg)
//   Fall 9  Gegenprobe: Gerät bleibt online → kommt an, Eintrag weg
//   Fall 1  ein Verwalter, ZWEI Geräte, B geht offline → A quittiert, B später
//   Fall 4  zwei Verwalter-PERSONEN, die zweite geht offline (Info-Meldung)
//   Fall 6  Auslöser Geräte-Liste, B offline
//   Ktr. 3  frische Momentaufnahme vor dem Einreihen, B offline → nichts an B,
//           Weck-Ruf, kommt beim nächsten auth_ok
//   Ktr. 3b dasselbe, B kommt zurück, das Kind bleibt verbunden → Anmelde-Rahmen
//   Fall 13 kein Trommeln: eine Anmeldung bringt EINEN Umschlag, nicht vier
//   Fall 11 (1989) der Verwalter koppelt ein ZWEITES Gerät, das Kind kennt es
//           nicht → der Server fächert an das neue Gerät auf, es kann den
//           Umschlag nicht öffnen und quittiert nicht; die Meldung bleibt
//           trotzdem liegen, bis das Kind es kennt
//   Fall 11b (1989f) eine Liste weiter: auch das QUITTIERENDE Gerät kennt sein
//           Geschwister noch nicht (der Geräte-Abgleich hat sie nicht
//           zusammengebracht). Es quittiert trotzdem mit 2, weil die Quittung
//           den Server nach dem EIGENEN Cluster fragt — sonst wäre die Meldung
//           genau hier wieder weg (gemessener Rest von 1989, Deckblatt 1989d)
//   Fall 11c/11d (1989m) der Vermittler rechnet die Zahl klein: er lässt das
//           frische Gerät aus der Antwort weg (11c) oder weist es als
//           Speicher-Gerät aus (11d). Beides löschte die Meldung (1989l). Jetzt
//           trägt die Lüge nicht mehr, weil das koppelnde Gerät das neue in die
//           EIGENE Liste geschrieben hat — und die wird nie subtrahiert. Die
//           Gegenprobe OHNE diesen Eintrag zeigt dieselbe Lüge treffen: das ist
//           die Grenze, die der Koppel-Eintrag verschiebt, und sie steht als
//           Rest-Fläche in Card 4.38
//   Fall 11e (1989m, Q9) ein Konto-Anker, den der Server nie erfahren hat: keine
//           Antwort, keine Zahl, die Warteschlange wird nie leer. Die echte
//           Reparatur (`ensureEudiHashRegistered`) löst es, und der nächste Lauf
//           räumt auch die ältere Meldung mit — die Zahl gilt je GERÄT
//   Fall 11f (1989s) dieselbe Reparatur, aber das Gerät ist ONLINE hinter einer
//           Fehlerseite: `/eudi/recover` antwortet 200 ohne JSON. Der
//           Offline-Rückfall meldete dann den eigenen Hash als „gefunden", und
//           die Nachmeldung übersprang sich selbst. Jetzt zählt nur eine Antwort,
//           die vom SERVER kommt
//
// Jedes Verwalter-Gerät hat darum einen echten Konto-Anker und quittiert mit
// SEINER Identität, SEINEM Konto-Anker und SEINEM Sitzungs-Token; der
// Sitzungs-Token hat einen Modul-Zwischenspeicher und muss über den Setzer
// zurück, sonst trüge das Kind den des Verwalter-Geräts weiter.
//
// Gegenproben (Mutanten, je gefahren und je zurückgenommen):
//   „verschickt = zugestellt" (der Befund)        → Fälle 8, 8', 9, 1, 4, 6 rot
//   Anmelde-Rahmen löst nur einen normalen Lauf aus → Fälle 1, 4, 6, Ktr. 3b rot
//   zurückgekehrtes Gerät mit ausstehender Quittung
//   wird nie erneut bedient                        → Fälle 1, 4, 6 rot
//   1989: „nicht leer" gilt wieder als „vollständig" → Fall 11 + 11b rot (8 Halte)
//   1989f: die Konto-Größe kommt wieder aus der
//   eigenen Liste allein (`ownAccountDeviceCount`) → Fall 11b rot (4 Halte)
//   1989: das Verwalter-Gerät nennt nie eine Zahl   → 12 Halte rot
//   1989m: der Speicher-Merker des Servers darf auch
//   aus der EIGENEN Liste streichen                → Fall 11d rot (2 Halte)
//   1989m: die Zahl kommt nur aus der Server-Antwort,
//   die eigene Liste zählt nicht                   → 5 Halte rot
//   1989m: die Anker-Nachmeldung tut nichts        → Fall 11e rot (3 Halte)
//   1989s: die Nachmeldung glaubt dem Offline-
//   Rückfall wieder („found" statt „vom Server") → Fall 11f rot (2 Halte)
// Die Gegenproben am Abschnitt selbst (ungeprüfte Unterschrift, Zahl an der
// HAUPT-Unterschrift, Maximum statt Ersetzen, Rückfall zurück, Entscheidung (a)
// raus, Speicher-Geräte mitgezählt) fährt der Modul-Lauf,
// `guardian-relay-outbox.smoke.mjs` Abschnitte 12 und 13 — sie brauchen keinen
// Server. Die Reihenfolge des Verbuchens („eine Zeile zu spät") fängt seit
// 1989f nur noch der Modul-Lauf: ohne Zahl räumt das Kind gar nichts mehr,
// also fällt dieser Mutant hier gar nicht mehr auf.
//
// Lauf:  npx tsx tests/guardian-relay-zustellung.smoke.mjs

import { spawn } from "node:child_process";
import { unlinkSync, existsSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { smokePort } from "../signaling-server/test-port.mjs";
import { smokeDbPath } from "../signaling-server/test-db.mjs";

// ── Browser-Umgebung, die der App-Code beim Laden erwartet ────────────────────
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

const TEST_DB = smokeDbPath("guardian-relay-zustellung-smoke.db");
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

// Weck-Rufe des Kindes mitzählen (`sendWakeup` → fetch …/push/wakeup); alles
// andere geht an den Test-Server.
const realFetch = globalThis.fetch;
const wakes = [];
// 1989m: Der Vermittler in der Mitte. `luegner` darf die ANTWORT des echten
// Servers auf `/identity/list` auf dem Rueckweg umschreiben — genau das, was ein
// gewoehnlicher Relay kann, weil die Antwort unsigniertes JSON ist. Die Anfrage
// geht echt hinaus; nur der Rueckweg wird angefasst.
let luegner = null;
// 1989s: Und die zweite Sorte Luege, die keine Luege ueber den INHALT ist: eine
// Antwort, die gar kein JSON traegt. Genau das liefert eine Fehlerseite, ein
// Portal oder ein Proxy, der die API verschluckt — das Geraet ist ONLINE, und
// die Antwort ist trotzdem keine.
let ohneJson = null;
// 5600: how often /eudi/recover went out (Fall 11g).
let recoverCalls = 0;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.includes("/eudi/recover")) recoverCalls++;
  if (url.includes("/push/wakeup")) {
    try { wakes.push(JSON.parse(init.body).target_device_id); } catch { /* egal */ }
    return { ok: true, status: 200, json: async () => ({}) };
  }
  const antwort = await realFetch(url.startsWith("/") ? BASE + url : input, init);
  if (ohneJson && url.includes(ohneJson)) {
    return { ok: true, status: 200, json: async () => { throw new SyntaxError("Unexpected token '<'"); } };
  }
  if (luegner && url.includes("/identity/list") && antwort.ok) {
    const echt = await antwort.json().catch(() => null);
    const verdreht = luegner(echt);
    return { ok: true, status: 200, json: async () => verdreht };
  }
  return antwort;
};

const { WebSocket: WsClient } = await import("../signaling-server/websocket-client.js");
const { signChildLink, signEudiRegister, signIdentityLink, online } = await import("../signaling-server/test-child-identity.mjs");
const { deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const relay = await import("../src/app/lib/guardian-relay-outbox.ts");
const { queryCard: coreQuery, CoreCard: CoreCards } = await import("../src/app/lib/core/app-core.ts");
// 4456bs: the real receipt wait is the core's default.
const ACK_WAIT_MS = coreQuery(CoreCards.Account, { guardianRelay: { q: "defaults" } }).ackWait;
const { openGuardianRelay } = await import("../src/app/lib/guardian-relay-crypto.ts");
const { requestSpaceJoinApproval, notifyGuardiansIfChildCloudService } = await import("../src/app/lib/parent-inbox.ts");
const { getContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");
const { proveRoster } = await import("./harness/prove-roster.mjs");
const { setSessionToken, clearSessionToken, getSessionToken } = await import("../src/app/auth/session-token.ts");
const { ensureEudiHashRegistered } = await import("../src/app/auth/identity.ts");

// Kurze Wartezeit auf die Quittung, wo der Lauf den Weck-Ruf abwartet. In den
// Fällen 1, 4 und 6 gilt die ECHTE (`ACK_WAIT_MS`): sie ist länger als die
// Wiederholungen des Anmelde-Rahmens (bis 9 s), und nur so misst der Lauf, dass
// ein zurückgekehrtes Gerät bedient wird, WÄHREND seine Quittung noch aussteht —
// mit der kurzen Frist schickte ohnehin der nächste Rahmen, und der Fall bliebe
// auch ohne diesen Weg grün (gemessen).
const ACK_WAIT = 1200;
relay.setGuardianRelayAckWaitForTests(ACK_WAIT);

for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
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

async function waitForReady(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverExit) throw new Error(`Server beim Start beendet (code=${serverExit.code})`);
    try {
      const r = await realFetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {}
    await sleep(100);
  }
  throw new Error("server not ready");
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
/** Wartet, bis `cond()` wahr ist (höchstens `ms`) — Server-Wege sind asynchron. */
async function until(cond, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await cond()) return true;
    await sleep(40);
  }
  return !!(await cond());
}
async function post(path, body) {
  const r = await realFetch(`${BASE}${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}

const openSockets = new Set();

/** Ein Schlüsselpaar in beiden Formen: Server-Helfer ({id,jwk,priv}) und App-Identität. */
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

/**
 * Frischer, unangemeldeter Socket in `inbox:<ziel>` — wie `relayToInbox`
 * (`src/app/lib/inbox-relay.ts`), auch mit dessen Wiederholungen nach 0, 1,5, 4
 * und 9 s. Läuft im Hintergrund weiter, wie in der App.
 */
async function relayToInbox(targetId, message) {
  const ws = new WsClient(WS_URL);
  openSockets.add(ws);
  await new Promise((res, rej) => { ws.once("open", res); ws.once("error", rej); });
  ws.send(JSON.stringify({ type: "join", roomId: `inbox:${targetId}` }));
  await sleep(60);
  const text = JSON.stringify(message);
  for (const d of [0, 1500, 4000, 9000]) {
    setTimeout(() => { try { if (ws.readyState === 1) ws.send(text); } catch {} }, d);
  }
  setTimeout(() => { openSockets.delete(ws); try { ws.close(); } catch {} }, 10_500);
}

/** Ein Verwalter-Gerät: angemeldete Leitung, sammelt Umschläge, quittiert. */
class GuardianDevice {
  // `account` sind die Geräte, die DIESES Gerät als seine eigenen kennt — in der
  // App die Konto-Geräte-Liste (`aregoland_account_devices`). Der Lauf legt sie
  // nur um den Quittungs-Bau herum in den gemeinsamen Speicher, so wie er dafür
  // auch die Identität umlegt; alles andere in diesem Prozess gehört dem Kind.
  // `eudi` ist sein Konto-Anker, `token` der Sitzungs-Token aus SEINEM `auth_ok`
  // — beides braucht die Quittung seit 1989f: sie fragt den Server nach dem
  // EIGENEN Cluster dieses Geräts (`/identity/list`), statt der eigenen,
  // womöglich noch nicht abgeglichenen Liste zu glauben.
  constructor(keys, name) {
    this.keys = keys; this.name = name; this.envelopes = []; this.ws = null;
    this.account = [this]; this.eudi = null; this.token = null;
  }
  async up() {
    this.ws = await online(TEST_PORT, this.keys, { fsk: 18, onAuthOk: (m) => { this.token = m.session_token ?? this.token; } });
    openSockets.add(this.ws);
    this.ws.on("message", (m) => {
      try {
        const msg = JSON.parse(m.toString());
        if (msg.type === "child_guardian_relay") this.envelopes.push(msg);
      } catch {}
    });
    await sleep(80);
  }
  async down() {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    openSockets.delete(ws);
    ws.close();
    await sleep(200);
  }
  /** Sich wie die App anmelden: Leitung auf, dann `guardian_pull_child_state` an das Kind. */
  async comeBack(childId) {
    this.envelopes = [];                              // nur zählen, was NACH der Rückkehr kommt
    await this.up();
    // Wie `pullChildGuardianStates` seit 1824i: eine Kennung je ANMELDUNG, die
    // die Wiederholungen von `relayToInbox` mittragen.
    const pullId = `pull-${Math.random().toString(36).slice(2, 10)}`;
    await relayToInbox(childId, { type: "guardian_pull_child_state", child_id: childId, pull_id: pullId });
  }
  /** Den jüngsten Umschlag öffnen — mit DIESER Identität (der App-Code liest sie synchron). */
  async openLatest() {
    const last = this.envelopes[this.envelopes.length - 1];
    if (!last) return null;
    const childIdentity = localStorage.getItem("aregoland_identity");
    localStorage.setItem("aregoland_identity", JSON.stringify(this.keys.identity));
    const pending = openGuardianRelay(last.sealed);
    localStorage.setItem("aregoland_identity", childIdentity);
    const inner = await pending;
    return inner && inner.child_id === last.child_id ? inner : null;
  }
  /** Öffnen und quittieren, wie `handleGuardianRelay` es nach dem Ablegen tut. */
  async openAndAck() {
    const inner = await this.openLatest();
    if (!inner?.relay_id) return inner;
    // Die Quittung entsteht auf DIESEM Gerät: mit seiner Identität und mit
    // SEINER Konto-Geräte-Liste — beides liegt in der App in seinem eigenen
    // Speicher, hier im gemeinsamen. Danach steht wieder der Stand des Kindes da.
    const ack = await this.buildAck(String(inner.child_id), String(inner.relay_id));
    this.lastAck = ack;                               // für die Messung: was die Quittung trug
    await relayToInbox(String(inner.child_id), ack);
    return inner;
  }
  /**
   * Die Quittung entsteht auf DIESEM Gerät: mit seiner Identität, seiner
   * Konto-Geräte-Liste, seinem Konto-Anker und seinem Sitzungs-Token — in der App
   * alles sein eigener Speicher, hier im gemeinsamen. Danach steht wieder der
   * Stand des Kindes da.
   */
  /** Den eigenen Konto-Anker beim Server nachmelden — auf DIESEM Geräte-Stand. */
  async ankerNachmelden(opts) {
    return this.aufDiesemGeraet(() => ensureEudiHashRegistered(opts));
  }
  async buildAck(childId, relayId) {
    return this.aufDiesemGeraet(() => relay.buildGuardianRelayAck(this.keys.identity, childId, relayId));
  }
  /**
   * Etwas AUF DIESEM Geräte-Stand laufen lassen: seine Identität, seine
   * Konto-Geraete-Liste, sein Konto-Anker, sein Sitzungs-Token — in der App
   * alles sein eigener Speicher, hier im gemeinsamen. Danach steht wieder der
   * Stand des Kindes da.
   */
  async aufDiesemGeraet(fn) {
    const vorher = {
      identity: localStorage.getItem("aregoland_identity"),
      roster: localStorage.getItem("aregoland_account_devices"),
      eudi: localStorage.getItem("aregoland_eudi_hash"),
      token: getSessionToken(),
    };
    localStorage.setItem("aregoland_identity", JSON.stringify(this.keys.identity));
    localStorage.setItem("aregoland_account_devices", JSON.stringify(Object.fromEntries(
      this.account.map((d) => [d.keys.id, { deviceId: d.keys.id, publicKeyJwk: d.keys.jwk, isMain: d === this.account[0] }]),
    )));
    if (this.eudi) localStorage.setItem("aregoland_eudi_hash", this.eudi);
    else localStorage.removeItem("aregoland_eudi_hash");
    if (this.token) setSessionToken(this.token);
    else clearSessionToken();
    try {
      return await fn();
    } finally {
      for (const [key, wert] of [
        ["aregoland_identity", vorher.identity],
        ["aregoland_account_devices", vorher.roster],
        ["aregoland_eudi_hash", vorher.eudi],
      ]) {
        if (wert === null) localStorage.removeItem(key);
        else localStorage.setItem(key, wert);
      }
      // Der Token hat einen Modul-Zwischenspeicher — er muss über den Setzer
      // zurück, sonst trüge das Kind den des Verwalter-Geräts weiter.
      if (vorher.token) setSessionToken(vorher.token);
      else clearSessionToken();
    }
  }
}

/** Das Kind: das echte Modul in diesem Prozess, seine Leitung zum echten Server. */
class Child {
  constructor(keys) { this.keys = keys; this.ws = null; }
  async becomeThisDevice(guardianIds, contacts, rosters = {}) {
    store.clear();
    localStorage.setItem("aregoland_identity", JSON.stringify({ ...this.keys.identity, guardians: guardianIds }));
    localStorage.setItem("aregoland_contacts", JSON.stringify(contacts.map((g) => ({
      deviceId: g.keys.id, displayName: g.name, publicKeyJwk: g.keys.jwk, addedAt: "2026-01-01T00:00:00.000Z",
    }))));
    await this.setRosters(rosters);
    relay.resetGuardianRelayOnlineState();
  }
  /**
   * 4456bc: the reports go only to PROVEN guardian devices — a list with more
   * than its owner's own device arrives the app's way (`./harness/prove-roster.mjs`).
   */
  async setRosters(rosters) {
    const out = {};
    for (const [owner, devices] of Object.entries(rosters)) {
      out[owner] = {
        devices: devices.map((d) => ({ deviceId: d.keys.id, publicKeyJwk: d.keys.jwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" })),
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
    }
    localStorage.setItem("aregoland_contact_device_rosters", JSON.stringify(out));
    for (const [owner, devices] of Object.entries(rosters)) {
      const main = devices.find((d) => d.keys.id === owner);
      const others = devices.filter((d) => d.keys.id !== owner);
      if (main && others.length) await proveRoster(main.keys.identity, others.map((d) => d.keys.identity));
    }
  }
  /** Verbinden wie die App: versteckt, Verwalter beobachten, eigene Inbox, Stand an die Warteschlange. */
  async connect(watchIds) {
    let authOk = null;
    const ws = await online(TEST_PORT, this.keys, { watchIds, hideOnlineStatus: true, onAuthOk: (m) => { authOk = m; } });
    openSockets.add(ws);
    this.ws = ws;
    ws.on("message", (m) => {
      let msg;
      try { msg = JSON.parse(m.toString()); } catch { return; }
      // Verteilung wie in use-inbox-listener.ts.
      if (msg.type === "guardian_relay_ack" && typeof msg.child_id === "string") void relay.handleGuardianRelayAck(msg);
      if (msg.type === "guardian_pull_child_state" && typeof msg.child_id === "string") relay.noteGuardianReturned(msg);
    });
    ws.send(JSON.stringify({ type: "join", roomId: `inbox:${this.keys.id}` }));
    globalThis.__aregolandWs = ws;
    await sleep(120);
    const keys = authOk?.keys && typeof authOk.keys === "object" ? authOk.keys : {};
    const ids = new Set(Object.keys(keys));
    for (const [id, on] of Object.entries(authOk?.statuses ?? {})) if (on === true) ids.add(id);
    // 1824i: eine neue Leitung — was über die alte als „Quittung unterwegs" galt,
    // kann nicht mehr kommen (so ruft `use-inbox-listener.ts` es im `auth_ok`).
    relay.noteGuardianPresence([...ids], { reconnected: true });
    await relay.flushGuardianRelayOutbox();
    return [...ids];
  }
  async disconnect() {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    openSockets.delete(ws);
    ws.close();
    await sleep(200);
  }
  queue() { return relay.loadGuardianRelays(); }
}

/** Ein Verwalter-Mensch mit n Geräten; das erste trägt den Konto-Anker. */
let eudiCounter = 0;
async function makeGuardian(name, deviceCount) {
  const devices = [];
  for (let i = 0; i < deviceCount; i++) devices.push(new GuardianDevice(await makeKeys(), `${name}${i + 1}`));
  for (const d of devices) d.account = devices;      // jedes Gerät kennt sein Konto
  // 1989f: JEDER Verwalter bekommt einen Konto-Anker, auch der mit EINEM Gerät —
  // in der App hat jedes Konto einen, und ohne ihn beantwortet `/identity/list`
  // die Frage des Geräts nach seinem eigenen Cluster gar nicht.
  const hash = `eudi-hash-1824-${++eudiCounter}`;
  const reg = await post("/eudi/register", await signEudiRegister(devices[0].keys, hash));
  if (reg.status !== 200) throw new Error(`/eudi/register ${reg.status} ${JSON.stringify(reg.json)}`);
  for (const d of devices.slice(1)) {
    const link = await post("/identity/link", await signIdentityLink(d.keys, hash));
    if (link.status !== 200) throw new Error(`/identity/link ${link.status} ${JSON.stringify(link.json)}`);
  }
  for (const d of devices) d.eudi = hash;
  return devices;
}
async function linkChild(childKeys, guardianKeys, consentFrom = null) {
  const r = await post("/child-link", await signChildLink(childKeys, guardianKeys, consentFrom ? { consentFrom } : {}));
  if (r.status !== 200) throw new Error(`/child-link ${r.status} ${JSON.stringify(r.json)}`);
}

const JOIN = { spaceId: "haus-1824", spaceName: "Fußballverein", gruenderId: "gruender-1824" };

async function closeAll() {
  for (const ws of openSockets) { try { ws.close(); } catch {} }
  openSockets.clear();
  await sleep(150);
}

try {
  await waitForReady();

  // ── Fall 8: ein Verwalter, EIN Gerät, geht zwischen den Momentaufnahmen offline ─
  {
    const [k] = await makeGuardian("K", 1);
    const child = new Child(await makeKeys());
    await k.up();
    await linkChild(child.keys, k.keys);
    await child.becomeThisDevice([k.keys.id], [k], { [k.keys.id]: [k] });
    const seen = await child.connect([k.keys.id]);
    ok(seen.includes(k.keys.id), "Fall 8: Momentaufnahme zeigt das Verwalter-Gerät online");
    await k.down();                                   // offline — das Kind erfährt nichts
    wakes.length = 0;
    requestSpaceJoinApproval(JOIN);                   // Bitte des Kindes
    await relay.flushGuardianRelayOutbox();
    // Fixed wait on purpose: absence check — nothing may be delivered in this window.
    await sleep(300);
    ok(child.queue().length === 1, "Fall 8: die Bitte bleibt in der Warteschlange (vor 1824: weg)");
    ok(child.queue()[0]?.deliveredTo.length === 0, "Fall 8: sie gilt für das Gerät NICHT als zugestellt");
    ok(await until(() => wakes.includes(k.keys.id), ACK_WAIT + 2000), "Fall 8: bleibt die Quittung aus, weckt das Kind das Gerät");
    await k.comeBack(child.keys.id);                  // Gerät zurück, Kind bleibt verbunden
    ok(await until(() => k.envelopes.length > 0), "Fall 8: das zurückgekehrte Gerät bekommt die Bitte, ohne dass das Kind neu verbindet");
    const inner = await k.openAndAck();
    ok(inner?.t === "space_join_request" && inner?.space_id === JOIN.spaceId, "Fall 8: der Umschlag geht auf und trägt die Bitte");
    ok(await until(() => child.queue().length === 0), "Fall 8: mit der Quittung ist die Bitte erledigt");
    await closeAll();
  }

  // ── Fall 8': derselbe Verlust-Fall, aufgelöst durch Neuverbindung des Kindes ──
  // Mit der ECHTEN Quittungs-Frist: das Kind verbindet neu, WÄHREND die Quittung
  // des Geräts noch als unterwegs gilt. Genau diese Lage stand in 1824h (15a) —
  // nach einem Server-Neustart verbanden beide Seiten neu, und es ging trotzdem
  // nichts raus, weil das Gerät weiter als bedient galt. Mit der kurzen Frist
  // liefe die Marke vorher von selbst ab, und der Fall bliebe auch ohne
  // Reparatur grün (gemessen).
  relay.setGuardianRelayAckWaitForTests(ACK_WAIT_MS);
  {
    const [k] = await makeGuardian("L", 1);
    const child = new Child(await makeKeys());
    await k.up();
    await linkChild(child.keys, k.keys);
    await child.becomeThisDevice([k.keys.id], [k], { [k.keys.id]: [k] });
    await child.connect([k.keys.id]);
    await k.down();
    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    // Fixed wait on purpose: absence check — no ack may arrive in this window.
    await sleep(500);                                 // Quittung bleibt aus
    ok(child.queue().length === 1, "Fall 8': ohne Quittung bleibt die Bitte liegen");
    await k.up();                                     // Gerät zurück, OHNE Anmelde-Rahmen
    await child.disconnect();
    // 1824i: KEIN künstlicher App-Neustart mehr. Vorher stand hier
    // `resetGuardianRelayOnlineState()`, und damit maß der Fall die Lage aus
    // 1824h (15a) nicht: das Gerät galt nach dem Neuverbinden weiter als „wartet
    // auf Quittung", und es ging nichts raus. Jetzt räumt das Neuverbinden selbst.
    await child.connect([k.keys.id]);                 // Kind verbindet neu → frischer Stand
    ok(await until(() => k.envelopes.length > 0), "Fall 8': nach Neuverbindung des Kindes geht die Bitte an das Gerät");
    await k.openAndAck();
    ok(await until(() => child.queue().length === 0), "Fall 8': mit der Quittung ist sie erledigt");
    await closeAll();
  }
  relay.setGuardianRelayAckWaitForTests(ACK_WAIT);

  // ── Fall 9: Gegenprobe — das Gerät bleibt online ─────────────────────────────
  {
    const [k] = await makeGuardian("M", 1);
    const child = new Child(await makeKeys());
    await k.up();
    await linkChild(child.keys, k.keys);
    await child.becomeThisDevice([k.keys.id], [k], { [k.keys.id]: [k] });
    await child.connect([k.keys.id]);
    wakes.length = 0;
    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => k.envelopes.length === 1), "Fall 9: das online gebliebene Gerät bekommt die Bitte");
    ok(child.queue().length === 1, "Fall 9: vor der Quittung liegt sie noch");
    await k.openAndAck();
    ok(await until(() => child.queue().length === 0), "Fall 9: mit der Quittung ist sie erledigt");
    // Fixed wait on purpose: absence check — no wake may go out in this window.
    await sleep(ACK_WAIT + 300);
    ok(!wakes.includes(k.keys.id), "Fall 9: ein Gerät, das quittiert hat, wird nicht geweckt");
    await closeAll();
  }

  // ── Fall 1: ein Verwalter, zwei Geräte, B geht offline ───────────────────────
  relay.setGuardianRelayAckWaitForTests(ACK_WAIT_MS);
  {
    const [a, b] = await makeGuardian("G", 2);
    const child = new Child(await makeKeys());
    await a.up();
    await b.up();
    await linkChild(child.keys, a.keys);
    await child.becomeThisDevice([a.keys.id], [a], { [a.keys.id]: [a, b] });
    const seen = await child.connect([a.keys.id, b.keys.id]);
    ok(seen.includes(a.keys.id) && seen.includes(b.keys.id), "Fall 1: Momentaufnahme zeigt beide Geräte online");
    await b.down();
    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => a.envelopes.length === 1), "Fall 1 (Gegenprobe): Gerät A bekommt die Bitte");
    await a.openAndAck();
    ok(await until(() => child.queue()[0]?.deliveredTo.includes(a.keys.id)), "Fall 1: A hat quittiert");
    ok(child.queue().length === 1 && !child.queue()[0].deliveredTo.includes(b.keys.id),
       "Fall 1: für B gilt die Bitte NICHT als zugestellt, sie bleibt liegen");
    await b.comeBack(child.keys.id);
    ok(await until(() => b.envelopes.length > 0), "Fall 1: B bekommt die Bitte, sobald es zurück ist");
    await b.openAndAck();
    ok(await until(() => child.queue().length === 0), "Fall 1: erst mit B's Quittung ist sie erledigt");
    await closeAll();
  }

  // ── Fall 4: zwei Verwalter-Personen, die zweite geht offline (Info-Meldung) ──
  {
    const [p] = await makeGuardian("P", 1);
    const [q] = await makeGuardian("Q", 1);
    const child = new Child(await makeKeys());
    await p.up();
    await q.up();
    await linkChild(child.keys, p.keys);
    await linkChild(child.keys, q.keys, p.keys);
    await child.becomeThisDevice([p.keys.id, q.keys.id], [p, q], { [p.keys.id]: [p], [q.keys.id]: [q] });
    const seen = await child.connect([p.keys.id, q.keys.id]);
    ok(seen.includes(p.keys.id) && seen.includes(q.keys.id), "Fall 4: Momentaufnahme zeigt beide Verwalter online");
    await q.down();
    // Die Info-Meldung gibt es nur von einem Kind unter 12 (3023) — dieses Gerät
    // ist hier eines (keine Stufe gesetzt = 0).
    localStorage.setItem("aregoland_identity", JSON.stringify({ ...JSON.parse(localStorage.getItem("aregoland_identity")), is_child: true }));
    ok(notifyGuardiansIfChildCloudService("webdav", "Eigene Wolke") !== "silent", "Fall 4: die Info-Meldung geht in die Warteschlange");
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => p.envelopes.length === 1), "Fall 4 (Gegenprobe): der erste Verwalter bekommt die Info-Meldung");
    const innerP = await p.openAndAck();
    ok(innerP?.t === "child_cloud_service_added", "Fall 4: es ist die Info-Meldung (keine Bitte)");
    ok(await until(() => child.queue()[0]?.deliveredTo.includes(p.keys.id)), "Fall 4: der erste Verwalter hat quittiert");
    ok(child.queue().length === 1, "Fall 4: für den zweiten Verwalter bleibt die Meldung liegen");
    await q.comeBack(child.keys.id);
    ok(await until(() => q.envelopes.length > 0), "Fall 4: der zweite Verwalter erfährt es, sobald er zurück ist");
    await q.openAndAck();
    ok(await until(() => child.queue().length === 0), "Fall 4: erst dann ist die Meldung erledigt");
    await closeAll();
  }

  // ── Fall 6: Auslöser Geräte-Liste, B offline ─────────────────────────────────
  {
    const [a, b] = await makeGuardian("R", 2);
    const child = new Child(await makeKeys());
    await a.up();
    await b.up();
    await linkChild(child.keys, a.keys);
    await child.becomeThisDevice([a.keys.id], [a], {});     // B dem Kind noch unbekannt
    await child.connect([a.keys.id, b.keys.id]);
    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => a.envelopes.length === 1), "Fall 6: A bekommt die Bitte");
    await a.openAndAck();
    ok(await until(() => child.queue()[0]?.deliveredTo.includes(a.keys.id)), "Fall 6: A hat quittiert, Liste unvollständig → liegt");
    await sleep(ACK_WAIT + 200);
    await b.down();                                   // B geht offline …
    await child.setRosters({ [a.keys.id]: [a, b] });        // … dann kommt die Geräte-Liste
    await relay.flushGuardianRelayOutbox();           // Auslöser wie in use-p2p-handlers.ts
    // Fixed wait on purpose: absence check — nothing may reach B in this window.
    await sleep(300);
    ok(child.queue().length === 1 && !child.queue()[0].deliveredTo.includes(b.keys.id),
       "Fall 6: nach dem Listen-Auslöser gilt die Bitte für B NICHT als zugestellt");
    await b.comeBack(child.keys.id);
    ok(await until(() => b.envelopes.length > 0), "Fall 6: B bekommt sie, sobald es zurück ist");
    await b.openAndAck();
    ok(await until(() => child.queue().length === 0), "Fall 6: mit B's Quittung erledigt");
    await closeAll();
  }

  // ── Fall 13: kein Trommeln — eine Anmeldung, ein Umschlag ───────────────────
  // Gemessen in 1824h: der Anmelde-Rahmen kommt über `relayToInbox` bis zu 4× in
  // 9 s an, und jede Wiederholung löste einen eigenen Lauf aus — ein Gerät, das
  // nicht quittiert, bekam dieselbe Meldung dreimal in 14 s.
  relay.setGuardianRelayAckWaitForTests(ACK_WAIT_MS);
  {
    const [k] = await makeGuardian("U", 1);
    const child = new Child(await makeKeys());
    await k.up();
    await linkChild(child.keys, k.keys);
    await child.becomeThisDevice([k.keys.id], [k], { [k.keys.id]: [k] });
    await child.connect([k.keys.id]);
    await k.down();
    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    await sleep(300);
    // Das Gerät ist zurück, quittiert aber NICHT (taub bei offener Leitung).
    k.envelopes = [];
    await k.up();
    const pullId = `pull-${Math.random().toString(36).slice(2, 10)}`;
    await relayToInbox(child.keys.id, { type: "guardian_pull_child_state", child_id: child.keys.id, pull_id: pullId });
    ok(await until(() => k.envelopes.length >= 1, 6000), "Fall 13: die Anmeldung bringt die Meldung");
    // Fixed wait on purpose: absence check — no second envelope may arrive in this window.
    await sleep(12_000);                              // alle vier Wiederholungen durch
    ok(k.envelopes.length === 1,
       `Fall 13: EIN Umschlag je Anmeldung, nicht einer je Wiederholung (gezählt: ${k.envelopes.length})`);
    await closeAll();
  }
  relay.setGuardianRelayAckWaitForTests(ACK_WAIT);

  // ── Kontrolle 3: frischer Stand VOR dem Einreihen, B offline ─────────────────
  relay.setGuardianRelayAckWaitForTests(ACK_WAIT);
  {
    const [a, b] = await makeGuardian("S", 2);
    const child = new Child(await makeKeys());
    await a.up();
    await linkChild(child.keys, a.keys);
    await child.becomeThisDevice([a.keys.id], [a], { [a.keys.id]: [a, b] });
    const seen = await child.connect([a.keys.id, b.keys.id]);
    ok(seen.includes(a.keys.id) && !seen.includes(b.keys.id), "Kontrolle 3: frischer Stand zeigt B offline");
    wakes.length = 0;
    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => a.envelopes.length === 1), "Kontrolle 3: A bekommt die Bitte");
    ok(wakes.includes(b.keys.id), "Kontrolle 3: das offline gemeldete B wird sofort geweckt");
    await a.openAndAck();
    ok(await until(() => child.queue()[0]?.deliveredTo.includes(a.keys.id)), "Kontrolle 3: A hat quittiert, für B wartet sie");
    await b.up();
    await child.disconnect();
    await child.connect([a.keys.id, b.keys.id]);
    ok(await until(() => b.envelopes.length > 0), "Kontrolle 3: beim nächsten auth_ok geht sie an B");
    await b.openAndAck();
    ok(await until(() => child.queue().length === 0), "Kontrolle 3: mit B's Quittung erledigt");
    await closeAll();
  }

  // ── Kontrolle 3b: Stand sagt B offline, B kommt zurück, Kind bleibt verbunden ─
  // Hier trägt allein der Anmelde-Rahmen: die Momentaufnahme sagt „offline", und
  // das versteckte Kind bekommt keine neue.
  {
    const [a, b] = await makeGuardian("T", 2);
    const child = new Child(await makeKeys());
    await a.up();
    await linkChild(child.keys, a.keys);
    await child.becomeThisDevice([a.keys.id], [a], { [a.keys.id]: [a, b] });
    await child.connect([a.keys.id, b.keys.id]);
    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => a.envelopes.length === 1), "Kontrolle 3b: A bekommt die Bitte");
    await a.openAndAck();
    ok(await until(() => child.queue()[0]?.deliveredTo.includes(a.keys.id)), "Kontrolle 3b: A hat quittiert");
    await b.comeBack(child.keys.id);
    ok(await until(() => b.envelopes.length > 0), "Kontrolle 3b: B bekommt sie über den Anmelde-Rahmen, ohne Neuverbindung des Kindes");
    await b.openAndAck();
    ok(await until(() => child.queue().length === 0), "Kontrolle 3b: mit B's Quittung erledigt");
    await closeAll();
  }

  // ── Fall 11 (Deckblatt 1989): der Verwalter koppelt ein ZWEITES Gerät ────────
  // Der Unterschied zu Fall 1 und Kontrolle 3 ist nicht, dass B offline wäre —
  // B ist online und bekommt vom Server sogar einen Umschlag. Das Kind KENNT es
  // nur nicht: seine Geräte-Liste des Verwalters stammt aus der Zeit, als der
  // noch ein Gerät hatte. Der Lauf misst beides in einem: dass über den Server
  // nichts kommt, was diese Liste nachführt (das Fenster), und was das für die
  // wartende Meldung heißt.
  {
    const a = new GuardianDevice(await makeKeys(), "W1");
    const b = new GuardianDevice(await makeKeys(), "W2");
    const hash = `eudi-hash-1989-${++eudiCounter}`;
    const reg = await post("/eudi/register", await signEudiRegister(a.keys, hash));
    ok(reg.status === 200, "Fall 11: der Verwalter hat einen Konto-Anker");
    a.account = [a];
    a.eudi = hash;
    b.eudi = hash;
    const child = new Child(await makeKeys());
    await a.up();
    await linkChild(child.keys, a.keys);
    await child.becomeThisDevice([a.keys.id], [a], { [a.keys.id]: [a] });   // die Liste kennt NUR A
    await child.connect([a.keys.id]);

    // Der Verwalter koppelt sein zweites Gerät, während das Kind verbunden ist —
    // und B meldet sich beim Kind an, wie es jedes Verwalter-Gerät beim
    // Verbinden tut.
    const link = await post("/identity/link", await signIdentityLink(b.keys, hash));
    ok(link.status === 200, "Fall 11: das zweite Gerät hängt am selben Konto");
    a.account = [a, b];
    b.account = [a, b];
    await b.comeBack(child.keys.id);
    // Fixed wait on purpose: absence check — nothing may update the child's list in this window.
    await sleep(600);
    // DAS FENSTER, an zwei Werten gemessen, die nicht beide leer sein können:
    // der Server kennt B (er fächert gleich an B auf), das Kind kennt es nicht.
    ok(getContactDevices(a.keys.id).length === 1,
       `Fall 11: die Geräte-Liste des Verwalters beim Kind kennt weiterhin nur A (gezählt: ${getContactDevices(a.keys.id).length})`);

    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => a.envelopes.length >= 1), "Fall 11: A bekommt die Bitte");
    ok(await until(() => b.envelopes.length >= 1), "Fall 11: der Server fächert sie AUCH an B auf — es gehört zum Konto");
    ok((await b.openLatest()) === null, "Fall 11: B kann den Umschlag nicht öffnen, er ist nicht für B verschlossen");
    await a.openAndAck();
    ok(await until(() => child.queue()[0]?.deliveredTo.includes(a.keys.id)), "Fall 11: A hat quittiert");
    // Fixed wait on purpose: absence check — the entry must not be cleared in this window.
    await sleep(500);
    ok(child.queue().length === 1,
       "Fall 11: die Bitte bleibt liegen, solange B sie nicht hat (der Befund: sie war weg)");

    // Und sie erreicht B, sobald das Kind B kennt — die Geräte-Liste kommt über
    // die P2P-Linie, hier wie in Fall 6 als Auslöser gesetzt.
    await child.setRosters({ [a.keys.id]: [a, b] });
    await relay.flushGuardianRelayOutbox();
    // Fixed wait on purpose: absence check — nothing may reach B in this window.
    await sleep(300);
    ok(child.queue().length === 1 && !child.queue()[0].deliveredTo.includes(b.keys.id),
       "Fall 11: sie gilt für B weiterhin NICHT als zugestellt");
    await b.comeBack(child.keys.id);
    ok(await until(() => b.envelopes.length > 0), "Fall 11: B bekommt sie, sobald das Kind es kennt");
    const innerB = await b.openLatest();
    ok(innerB?.t === "space_join_request" && innerB?.space_id === JOIN.spaceId,
       "Fall 11: und jetzt geht der Umschlag bei B auf");
    await b.openAndAck();
    ok(await until(() => child.queue().length === 0), "Fall 11: erst mit B's Quittung ist sie erledigt");
    await closeAll();
  }

  // ── Fall 11b (1989d/1989f): auch das QUITTIERENDE Gerät kennt B noch nicht ──
  // Der Unterschied zu Fall 11 ist eine Liste weiter: dort war die Geräte-Liste
  // beim KIND veraltet, hier ist es zusätzlich die Konto-Liste auf dem Gerät, das
  // quittiert. Sie kommt über den Geräte-Abgleich zwischen den eigenen Geräten,
  // und direkt nach dem Koppeln hat A B noch nicht getroffen. Sagte A dann seine
  // eigene Zahl („1"), ginge die Rechnung beim Kind auf und die Meldung wäre weg —
  // gemessen als offener Rest von 1989 (1989d). Die Quittung fragt darum den
  // Server nach dem EIGENEN Cluster dieses Geräts.
  {
    const a = new GuardianDevice(await makeKeys(), "X1");
    const b = new GuardianDevice(await makeKeys(), "X2");
    const hash = `eudi-hash-1989-${++eudiCounter}`;
    ok((await post("/eudi/register", await signEudiRegister(a.keys, hash))).status === 200,
       "Fall 11b: der Verwalter hat einen Konto-Anker");
    a.account = [a];                                  // A kennt nur sich selbst …
    b.account = [a, b];
    a.eudi = hash;
    b.eudi = hash;
    const child = new Child(await makeKeys());
    await a.up();
    await linkChild(child.keys, a.keys);
    await child.becomeThisDevice([a.keys.id], [a], { [a.keys.id]: [a] });
    await child.connect([a.keys.id]);

    ok((await post("/identity/link", await signIdentityLink(b.keys, hash))).status === 200,
       "Fall 11b: das zweite Gerät hängt am selben Konto");
    await b.up();
    // Fixed wait on purpose: absence check — A must not learn of B in this window.
    await sleep(300);
    // … und kennt es immer noch nicht: der Geräte-Abgleich zwischen A und B hat
    // nicht stattgefunden. Genau das ist die Lage, die der Befund beschreibt.
    ok(a.account.length === 1, "Fall 11b: die Konto-Liste auf A kennt B noch nicht");

    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => a.envelopes.length >= 1), "Fall 11b: A bekommt die Bitte");
    await a.openAndAck();
    ok(a.lastAck?.devices === 2,
       `Fall 11b: A quittiert mit 2, obwohl seine eigene Liste 1 sagt (genannt: ${a.lastAck?.devices})`);
    ok(await until(() => child.queue()[0]?.deliveredTo.includes(a.keys.id)), "Fall 11b: A hat quittiert");
    // Fixed wait on purpose: absence check — the entry must not be cleared in this window.
    await sleep(500);
    ok(child.queue().length === 1,
       "Fall 11b: die Bitte bleibt liegen (der Rest-Befund: A sagte 1 und sie war weg)");

    // Jetzt holt der Geräte-Abgleich auf, und A teilt seine Liste mit dem Kind.
    a.account = [a, b];
    await child.setRosters({ [a.keys.id]: [a, b] });
    await b.comeBack(child.keys.id);
    ok(await until(() => b.envelopes.length > 0), "Fall 11b: B bekommt sie, sobald das Kind es kennt");
    await b.openAndAck();
    ok(await until(() => child.queue().length === 0), "Fall 11b: erst mit B's Quittung ist sie erledigt");
    await closeAll();
  }

  // ── Fall 11c/11d (1989m): der Vermittler rechnet die Zahl klein ─────────────
  // Die Zahl entstand aus der eigenen Liste UND der Server-Antwort. Solange die
  // eigene Liste das frisch gekoppelte Gerät noch nicht kennt, IST die Antwort
  // die Zahl — und sie ist unsigniertes JSON. Der Tester hat zwei Wege gefahren
  // (1989l): das Gerät weglassen, oder es als Speicher-Gerät ausweisen. Beide
  // löschten die Meldung.
  //
  // Seit 1989m schreibt das koppelnde Gerät das neue in die EIGENE Liste, aus
  // dem selbst gescannten Schlüssel. Dann trägt die Lüge nicht mehr: die eigene
  // Liste wird nie subtrahiert, die Server-Antwort kann nur addieren.
  for (const [nr, name, verdrehen] of [
    ["11c", "der Vermittler lässt das neue Gerät aus", (echt, weg) => ({
      linked_identities: (echt?.linked_identities ?? []).filter((z) => z.device_id !== weg),
    })],
    ["11d", "der Vermittler weist es als Speicher-Gerät aus", (echt, weg) => ({
      linked_identities: (echt?.linked_identities ?? []).map((z) =>
        z.device_id === weg ? { ...z, is_storage_device: 1 } : z),
    })],
  ]) {
    // Gegenprobe zuerst: OHNE Koppel-Eintrag trifft die Lüge — das ist der
    // Befund des Testers, und er zeigt, dass der Fall diese Stelle misst.
    for (const mitKoppelEintrag of [false, true]) {
      const a = new GuardianDevice(await makeKeys(), `${nr}A`);
      const b = new GuardianDevice(await makeKeys(), `${nr}B`);
      const hash = `eudi-hash-1989-${++eudiCounter}`;
      await post("/eudi/register", await signEudiRegister(a.keys, hash));
      a.eudi = hash; b.eudi = hash;
      // Die eigene Liste von A: mit Koppel-Eintrag kennt sie B, ohne ihn nicht.
      a.account = mitKoppelEintrag ? [a, b] : [a];
      const child = new Child(await makeKeys());
      await a.up();
      await linkChild(child.keys, a.keys);
      await child.becomeThisDevice([a.keys.id], [a], { [a.keys.id]: [a] });
      await child.connect([a.keys.id]);
      await post("/identity/link", await signIdentityLink(b.keys, hash));
      await b.up();

      luegner = (echt) => verdrehen(echt, b.keys.id);
      requestSpaceJoinApproval(JOIN);
      await relay.flushGuardianRelayOutbox();
      ok(await until(() => a.envelopes.length >= 1), `Fall ${nr}: A bekommt die Bitte`);
      await a.openAndAck();
      // Waits on the child booking A's ack, not a fixed 600 ms: under gate load the clock lost (2585).
      await until(() => child.queue().length === 0 || child.queue()[0]?.deliveredTo.includes(a.keys.id));
      // Fixed wait on purpose: absence check — the entry must not be cleared in this window.
      await sleep(600);
      luegner = null;
      if (mitKoppelEintrag) {
        ok(a.lastAck?.devices === 2,
           `Fall ${nr}: ${name} — die Quittung nennt trotzdem 2 (genannt: ${a.lastAck?.devices})`);
        ok(child.queue().length === 1,
           `Fall ${nr}: … und die Meldung bleibt liegen`);
      } else {
        ok(a.lastAck?.devices === 1,
           `Fall ${nr} (Gegenprobe ohne Koppel-Eintrag): die Lüge trägt, die Quittung nennt 1 (genannt: ${a.lastAck?.devices})`);
        ok(child.queue().length === 0,
           `Fall ${nr} (Gegenprobe): … und die Meldung ist weg — das ist die Stelle, die der Koppel-Eintrag schließt`);
      }
      await closeAll();
    }
  }

  // ── Fall 11e (1989m, Q9): der Konto-Anker, den der Server nie erfahren hat ──
  // `registerEudiHash` meldet ihn genau einmal best-effort. Schlug das fehl,
  // antwortet `/identity/list` nie, die Quittung nennt nie eine Zahl, und die
  // Warteschlange des Kindes wird nie wieder leer (gemessen 1989l, Q9).
  {
    const a = new GuardianDevice(await makeKeys(), "Q9");
    const hash = `eudi-hash-1989-${++eudiCounter}`;          // NICHT registriert
    a.eudi = hash;
    a.account = [a];
    const child = new Child(await makeKeys());
    await a.up();
    await linkChild(child.keys, a.keys);
    await child.becomeThisDevice([a.keys.id], [a], { [a.keys.id]: [a] });
    await child.connect([a.keys.id]);
    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => a.envelopes.length >= 1), "Fall 11e: A bekommt die Bitte");
    await a.openAndAck();
    // Waits on the child booking A's ack, not a fixed 500 ms: under gate load the clock lost (2585).
    await until(() => child.queue().length === 0 || child.queue()[0]?.deliveredTo.includes(a.keys.id));
    // Fixed wait on purpose: absence check — the entry must not be cleared in this window.
    await sleep(500);
    ok(a.lastAck?.devices === undefined,
       "Fall 11e: ohne server-bekannten Anker nennt die Quittung keine Zahl");
    ok(child.queue().length === 1 && child.queue()[0].deliveredTo.includes(a.keys.id),
       "Fall 11e: zugestellt, aber nicht geräumt — die Warteschlange wird nie leer");

    // Die Reparatur an der Ursache, mit der ECHTEN Funktion: `ensureEudiHashRegistered`
    // prüft den lokalen Anker gegen den Server und meldet ihn nach. Der App-Start
    // ruft sie seit 1989m für JEDES Konto; DASS er sie ruft, steht im Code und
    // ist hier nicht gefahren (React-Montage) — gefahren ist, was sie tut.
    await a.ankerNachmelden();
    requestSpaceJoinApproval({ ...JOIN, spaceId: "haus-1989-q9" });
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => a.envelopes.length >= 2), "Fall 11e: die nächste Bitte geht raus");
    await a.openAndAck();
    ok(a.lastAck?.devices === 1,
       `Fall 11e: jetzt nennt die Quittung die Zahl (genannt: ${a.lastAck?.devices})`);
    ok(await until(() => child.queue().length === 1), "Fall 11e: die neue Meldung ist mit ihrer Quittung erledigt");
    // Die ÄLTERE liegt noch: zu ihr wird nichts mehr geschickt, also kommt für
    // sie auch keine Quittung mehr — die Zahl gilt aber je GERÄT, und der
    // nächste Lauf liest sie. Genau das steht am `noteAccountSize`-Kommentar.
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => child.queue().length === 0),
       "Fall 11e: … und der nächste Lauf räumt auch die ältere — die Zahl gilt je Gerät, nicht je Eintrag");
    await closeAll();
  }
  // ── Fall 11f (1989s): die Nachmeldung darf nicht ueber sich selbst steigen ──
  // Der Anker ist nur lokal, das Geraet ist ONLINE — aber hinter einer
  // Fehlerseite: `/eudi/recover` antwortet 200 ohne JSON. Der Offline-Rueckfall
  // von `recoverByEudiHash` meldet dann den EIGENEN Hash als gefunden, und die
  // Nachmeldung las das als „der Server kennt ihn" und tat nichts (gemessen
  // 1989s im echten Browser). Seit 1989s zaehlt nur eine Antwort, die vom
  // SERVER kommt.
  {
    const a = new GuardianDevice(await makeKeys(), "F1");
    const hash = `eudi-hash-1989-${++eudiCounter}`;          // NICHT registriert
    a.eudi = hash;
    a.account = [a];
    const child = new Child(await makeKeys());
    await a.up();
    await linkChild(child.keys, a.keys);
    await child.becomeThisDevice([a.keys.id], [a], { [a.keys.id]: [a] });
    await child.connect([a.keys.id]);

    // Hinter der Fehlerseite: die Nachmeldung laeuft, und sie muss trotzdem
    // registrieren — sonst bleibt das Geraet in genau dem Zustand, den sie
    // beheben soll.
    ohneJson = "/eudi/recover";
    await a.ankerNachmelden();
    ohneJson = null;

    requestSpaceJoinApproval(JOIN);
    await relay.flushGuardianRelayOutbox();
    ok(await until(() => a.envelopes.length >= 1), "Fall 11f: A bekommt die Bitte");
    await a.openAndAck();
    ok(a.lastAck?.devices === 1,
       `Fall 11f: der Anker wurde trotz der Fehlerseite nachgemeldet, die Quittung nennt die Zahl (genannt: ${a.lastAck?.devices})`);
    ok(await until(() => child.queue().length === 0), "Fall 11f: … und die Meldung ist erledigt");
    await closeAll();
  }
  // ── Fall 11g (5600): a quick run of app starts must not hammer /eudi/recover ──
  // Diagnose #333: 13 starts in two minutes each asked /eudi/recover and ran
  // into the per-anchor brake (429). The start path passes `reuseRecent`: a
  // server confirmation of this anchor stands for hours, overlapping calls
  // share one request; pairing (no option) still asks the server every time.
  {
    const a = new GuardianDevice(await makeKeys(), "G1");
    const hash = `eudi-hash-5600-${++eudiCounter}`;
    a.eudi = hash;
    a.account = [a];
    await a.up();
    recoverCalls = 0;
    await a.ankerNachmelden({ reuseRecent: true });              // first start: asks, registers
    await a.ankerNachmelden({ reuseRecent: true });              // second start: server now confirms
    ok(recoverCalls === 2, `Fall 11g: the first two starts ask the server (asked: ${recoverCalls})`);
    recoverCalls = 0;
    for (let i = 0; i < 13; i++) await a.ankerNachmelden({ reuseRecent: true });
    ok(recoverCalls === 0, `Fall 11g: 13 further starts after the confirmation ask nothing (asked: ${recoverCalls})`);
    recoverCalls = 0;
    await a.aufDiesemGeraet(() => Promise.all([1, 2, 3].map(() => ensureEudiHashRegistered())));
    ok(recoverCalls === 1, `Fall 11g: overlapping fresh checks share one request (asked: ${recoverCalls})`);
    recoverCalls = 0;
    await a.ankerNachmelden();
    ok(recoverCalls === 1, `Fall 11g: pairing (no option) still asks the server (asked: ${recoverCalls})`);
    await closeAll();
  }
} catch (err) {
  failed++;
  console.error(err?.stack || err);
  console.error("--- server output ---\n" + serverOutput.slice(-15).join(""));
} finally {
  await closeAll();
  try { server.kill("SIGTERM"); } catch {}
  await sleep(200);
  for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  console.log(failed === 0 ? "\nguardian-relay-zustellung: ALL PASS" : `\n✗ guardian-relay-zustellung: ${failed} Prüfung(en) rot`);
  process.exit(failed === 0 ? 0 : 1);
}
