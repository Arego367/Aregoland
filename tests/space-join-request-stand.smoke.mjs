// Der eigene Stand einer Beitrittsanfrage — die Kehrseite der einmaligen Zusage.
//
// Eine Zusage des Gründers wird GENAU EINMAL zugestellt: der Server löscht erst
// die Anfrage-Zeile und schickt dann den `notify`, gepuffert wird seit 379a
// nichts. War der Antragsteller in dem Moment offline, ist die Antwort weg —
// und der Rückweg über den Gründer ebenfalls (seine Liste kommt aus genau der
// gelöschten Zeile, ein Antwort-Versuch von Hand prallt seit 1157 an der
// Adressaten-Prüfung ab). Auf seinem Gerät blieb die Marke dagegen liegen: die
// Kachel stand dauerhaft auf „Angefragt", ohne Grund und ohne Ausweg (P14).
//
// Seit 1220 liest das Gerät seinen eigenen Stand nach. Der Test sichert ab:
//   • Nicht mehr offen → die Marke bekommt `closed_at` und BLEIBT liegen (sie
//     ist seit 1157 der Beleg für eine doch noch eintreffende Zusage).
//   • Der Zeitpunkt wird nur EINMAL gestempelt — der Grund bleibt stehen, wie er
//     zuerst galt.
//   • Wieder offen → der Grund verschwindet wieder.
//   • Kein Netz / abgelehnter Nachweis / unbrauchbare Antwort → NICHTS ändert
//     sich. Eine abgerissene Verbindung darf keine wartende Anfrage für beendet
//     erklären.
//   • Ohne Marke wird der Server gar nicht erst gefragt (Datensparsamkeit).
//   • Der Draht: Pfad, Kanonische Form und Signatur sind genau das, was der
//     Server prüft — sonst antwortet er 401 und der Grund erschiene nie.
//   • Als Quell-Prüfung, weil die Anzeige in einem React-Baum sitzt: die Kachel
//     zeigt den Grund, gibt den Beitreten-Knopf frei und liest ihn vor.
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

const root = path.resolve(import.meta.dirname, "..");
const src = (rel) => readFileSync(path.join(root, rel), "utf8");

const { savePendingRequest, loadPendingRequests, reconcilePendingRequests, fetchOwnJoinRequests } =
  await import("../src/app/lib/spaces-api.ts");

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
const ids = await fetchOwnJoinRequests(USER, signingKey, publicKeyJwk);
ok(Array.isArray(ids) && ids.length === 2 && ids[0] === "haus-a" && ids[1] === "haus-b",
  "Müll in der Antwort fällt weg, statt als Haus-Kennung zu gelten");

// ── Quell-Prüfung: die Kachel (React-Baum) ──────────────────────────────────
const screen = src("src/app/components/SpacesScreen.tsx");
ok(/const requestOpen = joinRequestSent\.has\(ps\.space_id\) \|\| \(!!ownRequest && !ownRequest\.closed_at\)/.test(screen),
  "Kachel: „Angefragt\" nur noch bei WIRKLICH offener Anfrage");
ok(/const requestClosed = !alreadyJoined && !requestOpen && !waitingGuardian && !!ownRequest\?\.closed_at/.test(screen),
  "Kachel: der Grund erscheint nur, wenn sonst nichts anderes gilt");
ok(/\{requestClosed && \(\s*<NoticeBox/.test(screen),
  "Kachel: der Grund steht als NoticeBox an der Kachel (kein Toast)");
ok(screen.includes("{t('spaces.joinRequestClosed')}"), "Kachel: der Grund kommt aus den Sprach-Texten");
ok(/aria-describedby=\{requestClosed \? `join-closed-\$\{ps\.space_id\}` : undefined\}/.test(screen),
  "Kachel: der Grund wird zum Beitreten-Knopf vorgelesen (R5)");
ok(/\.then\(next => \{ if \(!cancelled && next\) setPendingRequests\(next\)/.test(screen),
  "Kachel: ohne Auskunft (null) bleibt die Anzeige unverändert");

const de = JSON.parse(src("src/i18n/locales/de.json"));
ok(typeof de.spaces?.joinRequestClosed === "string" && de.spaces.joinRequestClosed.length > 20,
  "der Grund steht als deutscher Text bereit");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
