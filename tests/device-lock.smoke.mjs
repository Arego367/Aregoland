// Aufgabe 1029 — Geräte-Sperre.
//
// Drei Dinge stehen hier auf dem Spiel:
//
//  1) EIN GESPERRTES GERÄT KOMMT NICHT INS NETZ. „Solange die App gesperrt ist,
//     macht sie gar nichts … also gar keine Verbindung mit Internet" (Aras
//     1018b). Der Riegel sitzt in `window.fetch` UND im WebSocket-Konstruktor —
//     fehlt einer von beiden, geht das Signaling weiter und damit auch P2P.
//
//  2) EIN KAPUTTER SPEICHER-EINTRAG DARF NIEMANDEN AUSSPERREN. Die Sperre ist
//     die härteste Zustandsänderung der App; sie darf nur auf einen bekannten,
//     ausdrücklich gesetzten Grund hin gelten, nie auf Müll oder Halbheiten.
//
//  3) DER RIEGEL ÜBERLEBT DEN NEUSTART. Läge er nur im Arbeitsspeicher, wäre ein
//     Neuladen der Weg daran vorbei — dann wäre die Sperre eine Zierde.
//
// Lauf:  npx tsx tests/device-lock.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Minimal-Browser: localStorage + window + ein zählbarer fetch/WebSocket ────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
};

let realFetchCalls = 0;
let realSocketCalls = 0;
class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  constructor(url) {
    realSocketCalls++;
    this.url = url;
  }
}
const listeners = new Map();
globalThis.window = {
  localStorage: globalThis.localStorage,
  fetch: async () => { realFetchCalls++; return { ok: true }; },
  WebSocket: FakeWebSocket,
  location: { reload: () => {} },
  addEventListener: (t, f) => listeners.set(t, [...(listeners.get(t) ?? []), f]),
  removeEventListener: () => {},
  dispatchEvent: (ev) => { for (const f of listeners.get(ev.type) ?? []) f(ev); return true; },
};
globalThis.CustomEvent = class CustomEvent {
  constructor(type, init) { this.type = type; this.detail = init?.detail; }
};
// Kein Service Worker, keine Hülle — Node bringt selbst ein `navigator` mit
// (nur Getter), darum überschreiben statt zuweisen.
Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });

const {
  DEVICE_LOCK_KEY,
  DEVICE_LOCK_CHANGED_EVENT,
  getDeviceLock,
  isDeviceLocked,
  lockDevice,
  clearDeviceLock,
  installDeviceLockNetworkGate,
} = await import("../src/app/auth/device-lock.ts");

// ── 1. Ausgangslage: offen ───────────────────────────────────────────────────
ok("frisches Gerät ist nicht gesperrt", isDeviceLocked() === false);
ok("ohne Riegel gibt es keinen Zustand", getDeviceLock() === null);

installDeviceLockNetworkGate();

await window.fetch("/version");
ok("offen: fetch geht durch", realFetchCalls === 1);
new window.WebSocket("wss://example/ws");
ok("offen: WebSocket geht durch", realSocketCalls === 1);

// ── 2. Sperren ───────────────────────────────────────────────────────────────
let changedEvents = 0;
window.addEventListener(DEVICE_LOCK_CHANGED_EVENT, () => { changedEvents++; });

await lockDevice("removed");
ok("gesperrt", isDeviceLocked() === true);
ok("Grund steht im Zustand", getDeviceLock()?.reason === "removed");
ok("Zeitpunkt ist vermerkt", typeof getDeviceLock()?.at === "string" && getDeviceLock().at.length > 0);
ok("Oberfläche wird benachrichtigt", changedEvents === 1);

// Der Riegel liegt im SPEICHER, nicht nur im Arbeitsspeicher — sonst wäre ein
// Neustart der Weg daran vorbei.
ok("Riegel überlebt den Neustart (liegt im Speicher)", store.get(DEVICE_LOCK_KEY) !== undefined);

// ── 3. Netz ist dicht ────────────────────────────────────────────────────────
let rejected = false;
try {
  await window.fetch("/identity/revocation-check");
} catch {
  rejected = true;
}
ok("gesperrt: fetch wird abgewiesen", rejected === true);
ok("gesperrt: kein echter fetch lief", realFetchCalls === 1);

// 2941ct: no throw — a throw from an effect landed in AppErrorBoundary instead
// of the lock screen. The gate hands out a dead socket.
let threw = false;
let dead = null;
try {
  dead = new window.WebSocket("wss://example/ws-signal");
} catch {
  threw = true;
}
ok("gesperrt: WebSocket wirft nicht", threw === false);
ok("gesperrt: Socket ist tot (CLOSED)", dead && dead.readyState === 3);
ok("gesperrt: toter Socket ist instanceof WebSocket", dead instanceof window.WebSocket);
let deadUse = true;
try {
  dead.onopen = () => {};
  dead.addEventListener("message", () => {});
  dead.send("x");
  dead.close();
  dead.removeEventListener("message", () => {});
} catch {
  deadUse = false;
}
ok("gesperrt: toter Socket lässt sich bedienen", deadUse);
ok("gesperrt: kein echter Socket entstand", realSocketCalls === 1);

// Die Zustands-Konstanten bleiben, was sie waren — der Riegel hält zu, er baut
// nichts um. Ein Konsument, der `WebSocket.OPEN` vergleicht, darf nicht kippen.
ok("WebSocket.OPEN unverändert", window.WebSocket.OPEN === 1);
ok("WebSocket.CLOSED unverändert", window.WebSocket.CLOSED === 3);

// ── 4. Aufsperren ────────────────────────────────────────────────────────────
clearDeviceLock();
ok("aufgesperrt", isDeviceLocked() === false);
ok("Riegel ist aus dem Speicher weg", store.get(DEVICE_LOCK_KEY) === undefined);
await window.fetch("/version");
ok("aufgesperrt: fetch geht wieder", realFetchCalls === 2);

// ── 5. Müll im Speicher sperrt nicht aus ─────────────────────────────────────
// Das ist die wichtigste Richtung: Unsicherheit sperrt NIE. Ein halb
// geschriebener, fremder oder kaputter Eintrag ist kein Sperr-Befehl.
for (const [label, raw] of [
  ["kein JSON", "{kaputt"],
  ["leeres Objekt", "{}"],
  ["unbekannter Grund", JSON.stringify({ reason: "irgendwas", at: "2026-01-01T00:00:00.000Z" })],
  ["Grund fehlt", JSON.stringify({ at: "2026-01-01T00:00:00.000Z" })],
  ["Grund ist kein Text", JSON.stringify({ reason: 7, at: "2026-01-01T00:00:00.000Z" })],
]) {
  store.set(DEVICE_LOCK_KEY, raw);
  ok(`Müll sperrt nicht aus (${label})`, getDeviceLock() === null);
}

// Ein gültiger Eintrag OHNE Zeitpunkt gilt trotzdem: der Grund ist die Aussage,
// der Zeitpunkt nur Anzeige. Sonst könnte ein verlorenes Feld entsperren.
store.set(DEVICE_LOCK_KEY, JSON.stringify({ reason: "removed" }));
ok("gültiger Grund ohne Zeitpunkt sperrt", getDeviceLock()?.reason === "removed");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
