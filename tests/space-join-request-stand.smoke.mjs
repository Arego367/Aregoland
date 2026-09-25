// Der eigene Stand einer Beitrittsanfrage — und die Antwort, die liegen bleibt.
//
// Bis 1220 wurde eine Zusage GENAU EINMAL zugestellt: der Server löschte erst
// die Anfrage-Zeile und schickte dann den `notify`, gepuffert wird seit 379a
// nichts. War der Antragsteller in dem Moment offline, war die Antwort weg —
// und der Rückweg über den Gründer ebenfalls (seine Liste kam aus genau der
// gelöschten Zeile, ein Antwort-Versuch von Hand prallt seit 1157 an der
// Adressaten-Prüfung ab). Auf seinem Gerät blieb die Marke liegen: die Kachel
// stand dauerhaft auf „Angefragt", ohne Grund und ohne Ausweg (P14).
//
// Seit 1220 bleibt die ANTWORT beim Haus liegen, bis sie abgeholt und quittiert
// ist; das Gerät holt sie beim Verbinden. Der Test sichert ab:
//   • Wartende Antwort → die Anfrage gilt weiter als offen (sonst führe der
//     Mensch erneut an, statt hereinzukommen).
//   • The acknowledgement: wire and canonical form, and — by DRIVING the
//     listener's real `applyServerJoinResponse` with a pulled answer — that it
//     runs exactly once and AFTER applying, at every exit (approve, reject,
//     dead house), and not at all when the house could not be stored. Before
//     applying, a crash would lose the answer for good.
//   • Abgeholt wird beim Verbinden; seit 1297 ist das der EINZIGE Weg ins
//     Haus: ein `join_response`-Rahmen aus dem offenen Relay ist nur ein
//     Weckruf zum Abholen — gefahren, nicht gelesen (Abschnitt 1297 unten).
//   • Der Server: `answered` statt Löschen, kein Klartext-Name in der Datenbank,
//     eine Frist für beide Zustände (R6), und dass eine beantwortete Zeile einer
//     neuen Anfrage weicht (sonst verschluckt `INSERT OR IGNORE` sie still).
//   • Der Rest, der wirklich weg ist (verfallen / nie angekommen): die Marke
//     bekommt `closed_at` und BLEIBT liegen (1157-Beleg), nur einmal gestempelt,
//     und wird wieder frei, sobald der Server die Anfrage wieder führt.
//   • Kein Netz / abgelehnter Nachweis / unbrauchbare Antwort → NICHTS ändert
//     sich. Eine abgerissene Verbindung darf keine wartende Anfrage für beendet
//     erklären.
//   • Ohne Marke wird der Server gar nicht erst gefragt (Datensparsamkeit).
//   • Als Quell-Prüfung, weil die Anzeige in einem React-Baum sitzt: die Kachel
//     zeigt den Grund und gibt den Beitreten-Knopf frei — und die Gründer-Liste
//     zeigt ruhig an, was aus seiner Antwort geworden ist (Schritt K).
//
// Läuft als:  npx tsx tests/space-join-request-stand.smoke.mjs

// ── Browser-Globals + localStorage-Shim (vor den Imports) ────────────────────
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

import { readFileSync } from "node:fs";
import path from "node:path";
import { cut, drive, spy, settle, importsFor } from "./harness/source-reader.mjs";

const root = path.resolve(import.meta.dirname, "..");
const src = (rel) => readFileSync(path.join(root, rel), "utf8");

const { savePendingRequest, loadPendingRequests, reconcilePendingRequests, fetchOwnJoinRequests, ackJoinResponse } =
  await import("../src/app/lib/spaces-api.ts");

// Prüft eine ECDSA-Signatur gegen genau die Zeichenkette, die der Server bildet.
// Weicht eine Seite ab, antwortet der Server 401 und der ganze Weg ist tot.
const verifySig = async (jwk, sigB64, canonical) => {
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key,
    Uint8Array.from(Buffer.from(sigB64, "base64")), new TextEncoder().encode(canonical));
};

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

const PENDING_KEY = "aregoland_pending_join_requests";
const USER = "1a2b3c4d5e6f7a8b9c0d1e2f";

// Echtes Schlüsselpaar: die Signatur wird unten wirklich verifiziert.
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const privateKeyJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
const signingKey = { privateKeyJwk };

// ── fetch-Attrappe ──────────────────────────────────────────────────────────
let calls = [];
let responder = () => ({ ok: true, json: async () => ({ space_ids: [] }) });
globalThis.fetch = async (url, init) => {
  calls.push(String(url));
  return responder(String(url), init);
};
const serverSays = (ids) => { responder = () => ({ ok: true, json: async () => ({ space_ids: ids }) }); };

function seed(reqs) {
  store.clear();
  calls = [];
  for (const r of reqs) savePendingRequest(r);
}
const mark = (spaceId, extra = {}) => ({
  space_id: spaceId, space_name: `Haus ${spaceId}`, gruender_id: "gruender-1",
  sent_at: new Date(Date.now() - 60_000).toISOString(), ...extra,
});
const stored = (spaceId) => loadPendingRequests().find(r => r.space_id === spaceId);

// ── Nicht mehr offen → Grund entsteht, Marke bleibt ─────────────────────────
seed([mark("haus-a"), mark("haus-b")]);
serverSays(["haus-b"]);
let next = await reconcilePendingRequests(USER, signingKey, publicKeyJwk);
ok(Array.isArray(next) && next.length === 2, "beide Marken kommen zurück");
ok(typeof stored("haus-a")?.closed_at === "string", "nicht mehr offen → closed_at gesetzt");
ok(!stored("haus-b")?.closed_at, "noch offen → kein closed_at");
ok(stored("haus-a")?.space_name === "Haus haus-a" && stored("haus-a")?.gruender_id === "gruender-1",
  "die Marke bleibt vollständig liegen (1157-Beleg)");
ok(loadPendingRequests().length === 2, "keine Marke wird entfernt");

// ── Der Zeitpunkt wird nur einmal gestempelt ────────────────────────────────
const firstStamp = stored("haus-a").closed_at;
await new Promise(r => setTimeout(r, 5));
await reconcilePendingRequests(USER, signingKey, publicKeyJwk);
ok(stored("haus-a").closed_at === firstStamp, "zweiter Lauf stempelt nicht neu");

// ── Wieder offen → der Grund verschwindet ───────────────────────────────────
serverSays(["haus-a", "haus-b"]);
await reconcilePendingRequests(USER, signingKey, publicKeyJwk);
ok(!stored("haus-a")?.closed_at, "wieder offen → closed_at fällt weg");

// ── Erneutes Anfragen räumt den Grund weg ───────────────────────────────────
seed([mark("haus-a", { closed_at: new Date().toISOString() })]);
savePendingRequest(mark("haus-a"));
ok(!stored("haus-a")?.closed_at, "neue Anfrage überschreibt die geschlossene Marke");

// ── Nichts erfahren → nichts ändern ─────────────────────────────────────────
for (const [name, fail] of [
  ["kein Netz", () => { throw new Error("offline"); }],
  ["Nachweis abgelehnt (401)", () => ({ ok: false, status: 401, json: async () => ({ error: "invalid_signature" }) })],
  ["unbrauchbare Antwort", () => ({ ok: true, json: async () => ({}) })],
  ["kaputtes JSON", () => ({ ok: true, json: async () => { throw new Error("bad json"); } })],
]) {
  seed([mark("haus-a")]);
  responder = fail;
  const res = await reconcilePendingRequests(USER, signingKey, publicKeyJwk);
  ok(res === null, `${name} → null statt einer Antwort`);
  ok(!stored("haus-a")?.closed_at, `${name} → die wartende Anfrage bleibt offen`);
}

// ── Ohne Marke wird gar nicht gefragt ───────────────────────────────────────
seed([]);
serverSays([]);
const leer = await reconcilePendingRequests(USER, signingKey, publicKeyJwk);
ok(Array.isArray(leer) && leer.length === 0, "leere Liste kommt als leere Liste zurück");
ok(calls.length === 0, "ohne eigene Marke fragt niemand den Server");

// ── Der Draht: Pfad, kanonische Form, Signatur ──────────────────────────────
seed([mark("haus-a")]);
serverSays([]);
await reconcilePendingRequests(USER, signingKey, publicKeyJwk);
ok(calls.length === 1, "genau eine Server-Frage je Abgleich");
const url = new URL(calls[0], "https://localhost");
ok(url.pathname === `/join-requests/mine/${USER}`, "Pfad ist /join-requests/mine/<eigene Kennung>");
const qs = url.searchParams;
const ts = Number(qs.get("ts"));
ok(Number.isFinite(ts) && Math.abs(Date.now() - ts) < 5 * 60 * 1000, "Zeitstempel liegt im Fenster des Servers (±5 min)");
ok(JSON.parse(qs.get("pubkey"))?.x === publicKeyJwk.x, "der eigene Public-Key reist mit (selbst-zertifizierender Pfad)");
const canonical = `join-requests-mine|${USER}|${qs.get("ts")}`;
const sigBytes = Uint8Array.from(Buffer.from(qs.get("sig"), "base64"));
const verifyKey = await crypto.subtle.importKey("jwk", publicKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, verifyKey, sigBytes, new TextEncoder().encode(canonical)),
  "die Signatur deckt genau die kanonische Form, die server.js prüft");

// Der Server prüft `join-requests-mine|…` — die Zeichenkette muss auf beiden
// Seiten Zeichen für Zeichen dieselbe sein, sonst kommt immer 401 zurück.
ok(src("signaling-server/server.js").includes("join-requests-mine|${userId}|${ts}"),
  "server.js prüft dieselbe kanonische Form");
ok(/SELECT space_id FROM join_requests WHERE user_id = \? AND status = 'pending'/.test(src("signaling-server/server.js")),
  "der Endpunkt liest nur die EIGENEN offenen Anfragen (kein fremder Stand)");

// ── fetchOwnJoinRequests: nur Zeichenketten kommen durch ────────────────────
responder = () => ({ ok: true, json: async () => ({ space_ids: ["haus-a", 42, null, { x: 1 }, "haus-b"] }) });
const stand = await fetchOwnJoinRequests(USER, signingKey, publicKeyJwk);
ok(stand && stand.openIds.length === 2 && stand.openIds[0] === "haus-a" && stand.openIds[1] === "haus-b",
  "Müll in der Antwort fällt weg, statt als Haus-Kennung zu gelten");
ok(stand && Array.isArray(stand.responses) && stand.responses.length === 0,
  "fehlendes `responses` (Alt-Server) ist eine leere Liste, kein Absturz");

// ── 1220 (liegen bleiben): wartende Antworten ───────────────────────────────
//
// Die Antwort wird nicht mehr genau einmal zugestellt, sondern bleibt beim Haus
// liegen, bis sie abgeholt UND quittiert ist. Zwei Dinge müssen dabei stimmen:
// eine Anfrage mit wartender Antwort darf NICHT als „nicht mehr offen" gelten
// (sonst führe der Mensch erneut an, statt hereinzukommen), und Müll in der
// Antwort-Liste darf nicht als Zusage durchgehen.
responder = () => ({ ok: true, json: async () => ({
  space_ids: [],
  responses: [
    { space_id: "haus-z", action: "approve", gruender_id: "g1", sealed: "enc:pw1:x" },
    { space_id: "haus-y", action: "reject", gruender_id: "g2" },
    { space_id: "haus-x", action: "vielleicht", gruender_id: "g3" },   // erfundene Entscheidung
    { space_id: 42, action: "approve", gruender_id: "g4" },            // keine Kennung
    { action: "approve", gruender_id: "g5" },                          // ohne Haus
    null,
  ],
}) });
const withResp = await fetchOwnJoinRequests(USER, signingKey, publicKeyJwk);
ok(withResp && withResp.responses.length === 2,
  "nur brauchbare Antworten kommen durch (erfundene Entscheidung/Kennung fällt weg)");
ok(withResp && withResp.responses[0].space_id === "haus-z" && withResp.responses[0].action === "approve"
  && withResp.responses[0].sealed === "enc:pw1:x",
  "die Zusage reist mit Entscheidung, Gründer und verschlüsseltem Blob");
ok(withResp && withResp.responses[1].sealed === undefined,
  "ohne `sealed` bleibt das Feld weg, statt leer zu erscheinen");

store.clear();
savePendingRequest({ space_id: "haus-z", space_name: "Z", gruender_id: "g1", sent_at: new Date().toISOString() });
const afterWaiting = await reconcilePendingRequests(USER, signingKey, publicKeyJwk);
ok(afterWaiting && afterWaiting.length === 1 && !afterWaiting[0].closed_at,
  "wartende Antwort → die Anfrage gilt weiter als offen, nicht als geschlossen");

// ── Quittung: Draht und kanonische Form ─────────────────────────────────────
let ackCall = null;
responder = (url, init) => { ackCall = { url, init }; return { ok: true, json: async () => ({ ok: true }) }; };
const acked = await ackJoinResponse(USER, "haus-z", { signingKey, publicKeyJwk });
ok(acked === true, "Quittung meldet Erfolg");
ok(ackCall && ackCall.url.endsWith("/join-request/ack"), "Quittung geht an /join-request/ack");
const ackBody = JSON.parse(ackCall.init.body);
ok(ackBody.user_id === USER && ackBody.space_id === "haus-z",
  "Quittung nennt das eigene Konto und das Haus");
ok(await verifySig(publicKeyJwk, ackBody.signature,
  `join-request-ack|${USER}|haus-z|${ackBody.timestamp}`),
  "die Signatur deckt genau die kanonische Form der Quittung");
ok(src("signaling-server/server.js").includes("join-request-ack|${user_id}|${space_id}|${timestamp}"),
  "server.js prüft dieselbe kanonische Form der Quittung");
responder = () => { throw new Error("kein Netz"); };
ok((await ackJoinResponse(USER, "haus-z", { signingKey, publicKeyJwk })) === false,
  "gescheiterte Quittung meldet das, statt zu werfen");

// ── Quell-Prüfung: Server hält die Antwort, statt sie wegzuwerfen ───────────
const srv = src("signaling-server/server.js");
ok(/UPDATE join_requests\s*\n\s*SET status = 'answered'/.test(srv),
  "Server: Antworten setzen die Zeile auf `answered`, statt sie zu löschen");
ok(/status = 'answered', response_action = \?, response_sealed = \?/.test(srv),
  "Server: Entscheidung und verschlüsselter Blob werden gespeichert");
ok(!/response_space_name|response_gruender_name|response_description/.test(srv),
  "Server: KEIN Klartext-Name der Antwort landet in der Datenbank (S1)");
ok(/DELETE FROM join_requests WHERE user_id = \? AND space_id = \? AND status = 'answered'/.test(srv),
  "Server: erst die Quittung löscht — und nur die beantwortete Zeile");
ok(/DELETE FROM join_requests WHERE user_id = \? AND space_id = \? AND status <> 'pending'/.test(srv),
  "Server: eine beantwortete Zeile weicht einer neuen Anfrage (kein stilles Verschlucken)");
ok(/DELETE FROM join_requests WHERE COALESCE\(beantwortet_am, erstellt_am\) < \?/.test(srv),
  "Server: es gibt eine Frist für beide Zustände (R6)");
ok(/const JOIN_REQUEST_RETENTION_MS = 30 \* 24 \* 60 \* 60 \* 1000/.test(srv),
  "Server: die Frist ist 30 Tage — dieselbe wie auf der Gegenseite");

// ── Quell-Prüfung: Abholen beim Verbinden (React-Hook) ──────────────────────
const inbox = src("src/app/hooks/use-inbox-listener.ts");
ok(/fetchOwnJoinRequests\(identity\.deviceId/.test(inbox),
  "Abholen: beim Verbinden wird der eigene Stand geholt");
ok(/for \(const r of stand\?\.responses \?\? \[\]\) applyServerJoinResponse\(r\)/.test(inbox),
  "Abholen: jede abgeholte Antwort läuft durch `applyServerJoinResponse`");
ok(!/handleMessage\(ws, new MessageEvent\('message', \{\s*data: JSON\.stringify\(\{\s*type: 'join_response'/.test(inbox),
  "1297: keine Antwort wird mehr als Rahmen in `handleMessage` zurückgespielt");

// ── The acknowledgement, driven: after applying, at every exit ─────────────
//
// Until 2373 this was two text checks (a count of `ackThisResponse()` and an
// `indexOf` of the line after `removePendingRequest`). An extra
// `ackThisResponse();` right after its definition — i.e. acknowledging BEFORE
// applying, the exact 1220 bug — kept both green. Now the listener's real
// `applyServerJoinResponse` (since 1297 the only place an answer is applied)
// is cut out and run with a pulled answer; the rest are recording spies.
// Measured is the ORDER in which the branch touches its effects: the answer is
// stored/settled first, the server is told last, and a house that could not be
// stored is not acknowledged at all (the server keeps the answer, 2117).
const LISTENER = "src/app/hooks/use-inbox-listener.ts";
const handler = cut(LISTENER, "applyServerJoinResponse");
ok(!!handler.node, "ack drive: applyServerJoinResponse is cut out of the listener (otherwise the checks below measure nothing)");
const listenerImports = await importsFor(LISTENER, ["admitInboxMessage"]);
const runJoinResponse = async ({ action = "approve", stored: storedOk = true, dead = false, withMark = true } = {}) => {
  const log = [];
  const scope = {
    admitInboxMessage: listenerImports.admitInboxMessage,
    identity: { deviceId: USER, displayName: "Ich", publicKeyJwk, privateKeyJwk: null },
    loadPendingRequests: () => (withMark ? [{ space_id: "haus-q", space_name: "Q", gruender_id: "g1", sent_at: new Date().toISOString() }] : []),
    hasSpaceJoinWish: () => false,
    holdJoinResponse: spy("holdJoinResponse", () => {}, log),
    isSpaceDead: () => dead,
    lookupDirectoryName: async () => "Gruender",
    storeApprovedSpace: spy("storeApprovedSpace", () => storedOk, log),
    removePendingRequest: spy("removePendingRequest", () => {}, log),
    ackJoinResponse: spy("ackJoinResponse", async () => true, log),
    setToast: spy("setToast", () => {}, log),
  };
  const run = drive(handler.text, scope, { log, name: LISTENER });
  try {
    run.value({ space_id: "haus-q", action, gruender_id: "g1" });
  } catch { /* the handler catches on its own */ }
  await settle();
  return log.filter((e) => e.call).map((e) => e.name);
};
const at = (seq, name) => seq.indexOf(name);
const count = (seq, name) => seq.filter((n) => n === name).length;
if (handler.node) {
  const approved = await runJoinResponse({ action: "approve" });
  ok(count(approved, "storeApprovedSpace") === 1 && count(approved, "setToast") === 1,
    `ack drive (counter-probe): an approved answer runs the branch and stores the house (${approved.join(" > ")})`);
  ok(count(approved, "ackJoinResponse") === 1,
    `the answer is acknowledged exactly once (approve: ${count(approved, "ackJoinResponse")}x)`);
  ok(at(approved, "removePendingRequest") > at(approved, "storeApprovedSpace")
    && at(approved, "ackJoinResponse") > at(approved, "removePendingRequest"),
    `acknowledged AFTER applying, not before (approve: ${approved.join(" > ")})`);

  const notStored = await runJoinResponse({ action: "approve", stored: false });
  ok(count(notStored, "storeApprovedSpace") === 1 && count(notStored, "ackJoinResponse") === 0 && count(notStored, "removePendingRequest") === 0,
    `house not stored -> no acknowledgement, the mark stays (the answer comes again) (${notStored.join(" > ")})`);

  const rejected = await runJoinResponse({ action: "reject" });
  ok(count(rejected, "ackJoinResponse") === 1 && at(rejected, "removePendingRequest") > -1
    && at(rejected, "ackJoinResponse") > at(rejected, "removePendingRequest"),
    `a rejection is acknowledged too, after applying (reject: ${rejected.join(" > ")})`);

  const deadHouse = await runJoinResponse({ action: "approve", dead: true });
  ok(count(deadHouse, "storeApprovedSpace") === 0 && count(deadHouse, "ackJoinResponse") === 1 && at(deadHouse, "removePendingRequest") > -1
    && at(deadHouse, "ackJoinResponse") > at(deadHouse, "removePendingRequest"),
    `a dead house is acknowledged after clearing the mark, and not created (dead: ${deadHouse.join(" > ")})`);

  const foreign = await runJoinResponse({ action: "approve", withMark: false });
  ok(foreign.length === 0,
    `an answer without an own mark touches nothing and is not acknowledged (1157) (${foreign.join(" > ")})`);
}

// ── 1297: a `join_response` frame from the relay is only a wake-up ─────────
//
// Measured in 1293b: anyone can join `inbox:<id>` without signing in and send a
// frame the relay passes on verbatim — past the addressee check of
// `/join-request/respond`. Until 1297 that frame decided whether the mark
// falls (`reject`) and who stands as founder under which name (`approve`).
// Now `handleMessage` is DRIVEN with exactly those frames: the only thing it
// may do is ask the server (`pullJoinResponses`); mark, house, toast and hold
// stay untouched. Counter-probe below: what the server hands out IS applied.
{
  const relay = cut(LISTENER, "handleMessage");
  ok(!!relay.node, "1297: handleMessage is cut out of the listener");
  const runRelay = async ({ action, withMark = true, wish = false }) => {
    const log = [];
    const scope = {
      admitInboxMessage: listenerImports.admitInboxMessage,
      identity: { deviceId: USER, displayName: "Ich", publicKeyJwk, privateKeyJwk: null },
      loadPendingRequests: () => (withMark ? [{ space_id: "haus-q", space_name: "Q", gruender_id: "g1", sent_at: new Date().toISOString() }] : []),
      hasSpaceJoinWish: () => wish,
      pullJoinResponses: spy("pullJoinResponses", () => {}, log),
      holdJoinResponse: spy("holdJoinResponse", () => {}, log),
      applyServerJoinResponse: spy("applyServerJoinResponse", () => {}, log),
      storeApprovedSpace: spy("storeApprovedSpace", () => true, log),
      removePendingRequest: spy("removePendingRequest", () => {}, log),
      ackJoinResponse: spy("ackJoinResponse", async () => true, log),
      setToast: spy("setToast", () => {}, log),
    };
    const run = drive(relay.text, scope, { log, name: LISTENER });
    try {
      run.value({ send() {}, close() {} }, { data: JSON.stringify({
        type: "join_response", space_id: "haus-q", action,
        gruender_id: "fremder", gruender_name: "Frau Meier", space_name: "Deine Klasse 7b",
      }) }, undefined);
    } catch { /* the handler catches on its own */ }
    await settle();
    return log.filter((e) => e.call).map((e) => e.name);
  };
  const harmful = ["holdJoinResponse", "applyServerJoinResponse", "storeApprovedSpace", "removePendingRequest", "ackJoinResponse", "setToast"];
  const touched = (seq) => seq.filter((n) => harmful.includes(n));
  if (relay.node) {
    for (const action of ["reject", "approve"]) {
      const seq = await runRelay({ action });
      ok(touched(seq).length === 0,
        `1297: a relayed \`${action}\` against an open mark touches no mark, no house, no toast (touched: ${touched(seq).join(", ") || "nothing"})`);
      ok(seq.filter((n) => n === "pullJoinResponses").length === 1,
        `1297: … it only asks the server for this device's own answers (${seq.join(" > ") || "nothing"})`);
    }
    const stranger = await runRelay({ action: "approve", withMark: false });
    ok(stranger.length === 0, `1157: without a mark or a wish nothing happens, not even a pull (${stranger.join(" > ") || "nothing"})`);
    const child = await runRelay({ action: "approve", withMark: false, wish: true });
    ok(touched(child).length === 0 && child.includes("pullJoinResponses"),
      `1211: a child's own wish without a mark only pulls; holding happens on the server's answer (${child.join(" > ") || "nothing"})`);
  }

  // Counter-probe: the pull applies what the server hands out, one pull at a
  // time — a second occasion while one runs is folded into one follow-up.
  const pull = cut(LISTENER, "pullJoinResponses");
  ok(!!pull.node, "1297: pullJoinResponses is cut out of the listener");
  if (pull.node) {
    const log = [];
    let release;
    const scope = {
      identity: { deviceId: USER, publicKeyJwk },
      unmounted: false,
      joinPull: "idle",
      JOIN_PULL_GAP_MS: 0,
      getSigningKey: () => null,
      fetchOwnJoinRequests: spy("fetchOwnJoinRequests", () => new Promise((r) => { release = () => r({ openIds: [], responses: [{ space_id: "haus-q", action: "approve", gruender_id: "erbe" }] }); }), log),
      applyServerJoinResponse: spy("applyServerJoinResponse", () => {}, log),
    };
    const run = drive(pull.text, scope, { log, name: LISTENER });
    // The follow-up calls itself by name — hand it the driven function.
    scope.pullJoinResponses = run.value;
    run.value(); run.value(); run.value();
    await settle();
    const fetches = () => log.filter((e) => e.call && e.name === "fetchOwnJoinRequests").length;
    ok(fetches() === 1, `1297: three occasions while one pull runs start ONE fetch (${fetches()})`);
    release();
    await settle(); await new Promise((r) => setTimeout(r, 5)); await settle();
    const applied = log.filter((e) => e.call && e.name === "applyServerJoinResponse");
    ok(applied.length >= 1 && applied[0].args[0]?.gruender_id === "erbe",
      "1297 counter-probe: the server's answer is applied — with the founder the SERVER names (an heir too)");
    ok(fetches() === 2, `1297: the folded occasions become exactly one follow-up pull (${fetches()})`);
    release?.();
    await settle();
  }
}

// ── Quell-Prüfung: die Kachel (React-Baum) ──────────────────────────────────
const screen = src("src/app/components/SpacesScreen.tsx");
ok(/const requestOpen = joinRequestSent\.has\(ps\.space_id\) \|\| \(!!ownRequest && !ownRequest\.closed_at\)/.test(screen),
  "Kachel: „Angefragt\" nur noch bei WIRKLICH offener Anfrage");
// 1515: Aus `!waitingGuardian` wurde `wishState === 'none'`. Die Zusage ist
// dieselbe geblieben — der 1220-Grund erscheint nur, wenn sonst nichts anderes
// an der Kachel etwas zu sagen hat —, sie deckt jetzt nur einen Zustand mehr
// ab: eine ÜBERFÄLLIGE Bitte an die Verwalter hat einen eigenen, jüngeren
// Grund und geht vor. Eine ZURÜCKGEZOGENE Bitte sperrt ihn dafür nicht mehr
// aus (bis 1515 tat das jede Bitte, für immer).
ok(/const requestClosed = !alreadyJoined && !requestOpen && wishState === 'none' && !!ownRequest\?\.closed_at/.test(screen),
  "Kachel: der Grund erscheint nur, wenn sonst nichts anderes gilt");
ok(/\{requestClosed && \(\s*<NoticeBox/.test(screen),
  "Kachel: der Grund steht als NoticeBox an der Kachel (kein Toast)");
ok(screen.includes("{t('spaces.joinRequestClosed')}"), "Kachel: der Grund kommt aus den Sprach-Texten");
// 1515: aus dem Zweier- wurde ein Dreier-Ausdruck (die überfällige Bitte bringt
// ihren eigenen Grund mit). Gemessen wird darum die Zuordnung, die 1220 zusagt:
// steht der 1220-Grund, hängt GENAU ER am Knopf.
ok(/aria-describedby=\{[\s\S]{0,200}?requestClosed \? `join-closed-\$\{ps\.space_id\}`/.test(screen),
  "Kachel: der Grund wird zum Beitreten-Knopf vorgelesen (R5)");
ok(/\.then\(next => \{ if \(!cancelled && next\) setPendingRequests\(next\)/.test(screen),
  "Kachel: ohne Auskunft (null) bleibt die Anzeige unverändert");

const de = JSON.parse(src("src/i18n/locales/de.json"));
ok(typeof de.spaces?.joinRequestClosed === "string" && de.spaces.joinRequestClosed.length > 20,
  "der Grund steht als deutscher Text bereit");

// ── Der Gründer sieht den Stand (Schritt K) ─────────────────────────────────
//
// Vor 1220 verschwand der Eintrag im Moment des Antwortens — der Gründer erfuhr
// nie, ob seine Zusage je angekommen ist. Jetzt bleibt er stehen, bis die
// Antwort abgeholt ist, und sagt das ruhig. Drei Regressionen, die sonst still
// durchgingen: die Liste holt die beantworteten Zeilen gar nicht mehr; der
// Eintrag behält seine Ja/Nein-Knöpfe (dann liesse sich zweimal antworten, und
// der Server wiese es mit 403 ab — ein Knopf, der nichts tut); oder die Zahl
// oben zählt die erledigten mit und macht aus der Auskunft eine Aufforderung.
ok(/SELECT \* FROM join_requests WHERE gruender_id = \? AND status IN \('pending', 'answered'\)/.test(srv),
  "Server: die Gründer-Liste zeigt auch die beantworteten Zeilen");
ok(!/SET status = 'answered'[^`]*sealed = NULL/.test(srv),
  "Server: der Name des Anfragenden bleibt im Eintrag stehen (sonst nur noch eine Kennung)");
ok(/const openJoinRequests = spaceJoinRequests\.filter\(r => r\.status !== 'answered'\)/.test(screen),
  "Zahl oben zählt NUR die offenen — keine Aufforderung zu erledigter Arbeit");
ok(/Beitrittsanfragen \(\{openJoinRequests\.length\}\)/.test(screen),
  "die Überschrift nutzt genau diese Zahl");
ok(/const reqAnswered = req\.status === 'answered'/.test(screen),
  "der Eintrag kennt seinen Zustand");
ok(/\{reqAnswered \? \(\s*<Badge tone="neutral">/.test(screen),
  "beantwortet → ruhige Kennzeichnung statt der Ja\/Nein-Knöpfe (Baustein, kein Eigenbau)");
ok(/joinReqAnsweredRejected[\s\S]{0,120}joinReqAnsweredApproved/.test(screen),
  "zugestimmt und abgelehnt werden unterschiedlich benannt");
ok(!/tone="warning"[\s\S]{0,80}reqAnswered/.test(screen) && /reqAnswered\s*\n?\s*\?\s*"bg-surface-2/.test(screen),
  "beantwortet trägt NICHT das Warn-Amber der offenen Anfrage");
ok((screen.match(/status: 'answered', response_action: '(approve|reject)' as const/g) || []).length === 2,
  "nach dem Antworten bleibt der Eintrag stehen, statt lokal zu verschwinden");
ok(typeof de.spaces?.joinReqAnsweredApproved === "string" && typeof de.spaces?.joinReqAnsweredRejected === "string",
  "beide Zustände stehen als deutscher Text bereit");
ok(!/erinner|nachfass|mahn/i.test(de.spaces.joinReqAnsweredApproved + de.spaces.joinReqAnsweredRejected),
  "der Text fordert zu nichts auf — reine Auskunft");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
