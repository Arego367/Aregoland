// Smoke: fortsetzbarer Mesh-Empfang zwischen eigenen Geräten (2916g).
//
// Gefahren wird der ECHTE Byte-Transport (`nest-byte-transport.ts`) zweimal,
// Gerät A und Gerät B, über eine Leitung im Speicher; jedes Gerät mit eigenem
// localStorage und eigener IndexedDB. Geprüft:
//
//   1. Abriss mitten im Empfang: B hat zwei volle Fenster auf der Platte, im
//      RAM liegt nur das angefangene dritte.
//   2. B startet neu; das nächste Angebot desselben Inhalts meldet die zwei
//      Fenster — A schickt NUR den Rest, B setzt zusammen, prüft, legt ab, Ack.
//   3. Falscher Fingerabdruck: kein Ack-ok, nichts abgelegt, Zwischenstand weg.
//   4. Warteschlange: A bietet an, während B aus ist → `mesh:B` wartet; B ist
//      wieder da (onPeerReachable) → geht raus.
//   5. Ältere Gegenseite: ein `need` ohne Bitkarte → alles wird geschickt.
//
// Lauf:  npx tsx tests/nest-mesh-resume.smoke.mjs

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

let failed = 0;
const ok = (label, cond, extra = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (extra ? `  (${extra})` : ""));
  if (!cond) failed++;
};

// ── Je Gerät eigener Speicher (wie media-retrieval.smoke.mjs) ────────────────
const als = new AsyncLocalStorage();
const dev = () => als.getStore() ?? "A";
const on = (d, fn) => als.run(d, fn);
const ls = { A: {}, B: {} };
globalThis.localStorage = new Proxy({}, {
  get(_t, k) {
    const t = ls[dev()];
    if (k === "getItem") return (key) => (key in t ? t[key] : null);
    if (k === "setItem") return (key, v) => { t[key] = String(v); };
    if (k === "removeItem") return (key) => { delete t[key]; };
    if (k === "key") return (i) => Object.keys(t)[i] ?? null;
    if (k === "length") return Object.keys(t).length;
    throw new Error(`localStorage stand-in has no ${String(k)}`);
  },
});
/** IndexedDB je Gerät: DB-Name → Store-Name → Map(Schlüssel → Wert). */
const idb = { A: new Map(), B: new Map() };
const later = (fn) => queueMicrotask(fn);
function request(compute) {
  const r = {};
  later(() => { try { r.result = compute(); r.onsuccess?.(); } catch (e) { r.error = e; r.onerror?.(); } });
  return r;
}
globalThis.indexedDB = {
  open(dbName) {
    const req = {};
    const d = dev();
    later(() => {
      if (!idb[d].has(dbName)) idb[d].set(dbName, new Map());
      const stores = idb[d].get(dbName);
      const keyPaths = new Map();
      const storeApi = (name) => {
        const rows = stores.get(name);
        const keyOf = (v) => v[keyPaths.get(name) ?? "hash"] ?? v.key ?? v.hash;
        return {
          put: (v) => request(() => { rows.set(keyOf(v), v); }),
          get: (k) => request(() => rows.get(k)),
          getKey: (k) => request(() => (rows.has(k) ? k : undefined)),
          delete: (k) => request(() => { rows.delete(k); }),
          getAll: () => request(() => [...rows.values()]),
          createIndex: () => {},
          index: (field) => ({ getAll: (val) => request(() => [...rows.values()].filter((r) => r[field] === val)) }),
        };
      };
      req.result = {
        objectStoreNames: { contains: (n) => stores.has(n) },
        createObjectStore: (n, opts) => { stores.set(n, new Map()); keyPaths.set(n, opts?.keyPath ?? "hash"); return storeApi(n); },
        transaction: (n) => {
          const tx = { objectStore: () => storeApi(n) };
          setTimeout(() => tx.oncomplete?.(), 0);
          return tx;
        },
      };
      // Der Schlüssel-Pfad steht beim Anlegen fest — beim Wieder-Öffnen merken.
      for (const n of stores.keys()) if (!keyPaths.has(n)) keyPaths.set(n, n === "windows" ? "key" : "hash");
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.window = { crypto: globalThis.crypto, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true, __TAURI_INTERNALS__: {} };
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true });

for (const d of ["A", "B"]) {
  ls[d].aregoland_identity = JSON.stringify({ deviceId: d });
  ls[d].aregoland_account_devices = JSON.stringify({
    A: { deviceId: "A", name: "Tablet", isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" },
    B: { deviceId: "B", name: "Handy", isMain: true, updatedAt: "2026-01-01T00:00:00.000Z" },
  });
  ls[d].aregoland_nest_placements = JSON.stringify({
    A: { deviceId: "A", placements: { documents: "all" }, updatedAt: "2026-10-04T00:00:00Z" },
    B: { deviceId: "B", placements: { documents: "all" }, updatedAt: "2026-10-04T00:00:00Z" },
  });
}

const { getNestByteTransport } = await import("../src/app/lib/nest/nest-byte-transport.ts");
const { deriveNestByteMaterial, encryptString } = await import("../src/app/lib/nest/nest-byte-crypto.ts");
const { NEST_WINDOW_CHUNKS } = await import("../src/app/lib/nest/nest-partial-store.ts");
const store = await import("../src/app/lib/nest/nest-byte-store.ts");
const partials = await import("../src/app/lib/nest/nest-partial-store.ts");
const { loadNestQueue } = await import("../src/app/lib/nest/nest-upload-queue.ts");

const CHUNK = 24_000;
const material = await deriveNestByteMaterial("e".repeat(64), "secret-2916g");
const reach = { A: new Set(), B: new Set() };
const devs = {};
/** Mitschnitt der Stücke, die bei B ankommen (je Angebots-ID). */
const chunksAtB = [];
/** Alle Stück-Sendeversuche an B, auch die hinter dem Riss. */
let attemptsToB = 0;
let cutAfter = Infinity; // nach so vielen Stücken an B reißt die Leitung
const A = getNestByteTransport();
const Ctor = Object.getPrototypeOf(A).constructor;
function wire(t, me) {
  t.ownDeviceId = me; t.material = material; t.stopped = false;
  t.ensureMaterial = async () => t.material;
  t.getEndpoints = () => [];
  t.mesh = {
    reachablePeerIds: () => [...reach[me]],
    isReachable: (p) => reach[me].has(p),
    hasDirectChannel: () => false,
    channelBufferedAmount: () => 0,
    sendTo: (p, raw) => {
      if (!reach[me].has(p)) return;
      if (p === "B" && JSON.parse(raw).t === "nc") {
        attemptsToB++;
        if (chunksAtB.length >= cutAfter) return; // Leitung gerissen
        chunksAtB.push(raw);
      }
      setTimeout(() => on(p, () => devs[p].onFrame(raw, me)), 0);
    },
    stop() {}, nudgeAll() {}, setPeers: async () => {},
  };
  devs[me] = t;
  return t;
}
wire(A, "A");
let B = wire(new Ctor(), "B");
const link = (up) => { for (const [x, y] of [["A", "B"], ["B", "A"]]) up ? reach[x].add(y) : reach[x].delete(y); };
const settle = (ms = 50) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash("sha256").update(b).digest("hex");

const total = NEST_WINDOW_CHUNKS * CHUNK * 4 + 5000; // fünf Fenster, das letzte kurz
const file = new Uint8Array(total).map((_, i) => (i * 31 + 11) % 256);
const hash = sha(file);
const chunks = Math.ceil(total / CHUNK);
const windows = Math.ceil(chunks / NEST_WINDOW_CHUNKS);
link(true);

// ── 1. Abriss mitten im Empfang ─────────────────────────────────────────────
{
  cutAfter = NEST_WINDOW_CHUNKS * 2 + 7; // zwei volle Fenster + 7 Stücke vom dritten
  // Den Ack nicht 60 s abwarten: das Senden läuft, wir sehen nach, was bei B liegt.
  void on("A", () => A.sendToPeer("B", hash, "documents", { name: "gross.bin", mime: "application/octet-stream", blob: new Blob([file]) }));
  // Warten, bis A alle Stücke losgeschickt hat (die hinter dem Riss gehen ins Leere).
  for (let i = 0; i < 300 && attemptsToB < chunks; i++) await settle(20);
  // Wait for B's state, not the clock: the pieces open in the core (3835k).
  let held = new Map();
  for (let i = 0; i < 250 && held.size < 2; i++) {
    await settle(20);
    held = await on("B", () => partials.getNestWindows(hash));
  }
  ok("Abriss: zwei volle Fenster liegen auf B's Platte", held.size === 2 && held.has(0) && held.has(1), `${held.size} Fenster`);
  ok("Abriss: das angefangene dritte nur im RAM", [...B.incoming.values()].some((x) => x.windows?.open.has(2)));
  ok("Abriss: noch nichts als Objekt abgelegt", !(await on("B", () => store.hasNestByteObject(hash))));
}

// ── 2. Neustart von B, zweites Angebot → nur der Rest ────────────────────────
{
  B = wire(new Ctor(), "B"); // neuer Prozess: RAM leer, Platte bleibt
  for (const p of A.pending.values()) for (const r of p.ackResolve.values()) r(false); // altes Senden beenden
  cutAfter = Infinity;
  chunksAtB.length = 0;
  const sent = await on("A", () => A.sendToPeer("B", hash, "documents", { name: "gross.bin", mime: "application/octet-stream", blob: new Blob([file]) }));
  ok("Fortsetzen: Ack ok", sent === true);
  ok("Fortsetzen: nur die fehlenden Stücke gingen über die Leitung",
    chunksAtB.length === chunks - 2 * NEST_WINDOW_CHUNKS, `${chunksAtB.length} von ${chunks}`);
  const got = await on("B", () => store.getNestByteObject(hash));
  const bytes = got ? new Uint8Array(await got.blob.arrayBuffer()) : null;
  ok("Fortsetzen: B hält die Datei, Byte für Byte gleich", !!bytes && bytes.length === total && sha(bytes) === hash);
  ok("Fortsetzen: der Zwischenstand ist weg", (await on("B", () => partials.getNestWindows(hash))).size === 0);
}

// ── 3. Falscher Fingerabdruck ───────────────────────────────────────────────
{
  const other = new Uint8Array(CHUNK * 3).map((_, i) => (i * 7) % 256);
  const lie = sha(new Uint8Array([1, 2, 3]));
  const sent = await on("A", () => A.sendToPeer("B", lie, "documents", { name: "x.bin", mime: "application/octet-stream", blob: new Blob([other]) }));
  ok("falscher Fingerabdruck: kein Ack-ok", sent === false);
  ok("falscher Fingerabdruck: nichts abgelegt", !(await on("B", () => store.hasNestByteObject(lie))));
  ok("falscher Fingerabdruck: kein Zwischenstand bleibt", (await on("B", () => partials.getNestWindows(lie))).size === 0);
}

// ── 4. Warteschlange: B aus → mesh:B wartet → B da → geht raus ──────────────
{
  link(false);
  const small = new Uint8Array(50_000).map((_, i) => (i * 3) % 256);
  const res = await on("A", () => A.offerObject({ name: "klein.pdf", mime: "application/pdf", blob: new Blob([small]), area: "documents" }));
  ok("B aus: niemand bestätigt", res.confirmed === 0);
  const q = on("A", () => loadNestQueue());
  ok("B aus: `mesh:B` steht in A's Warteschlange", q.some((i) => i.hash === res.hash && i.targets["mesh:B"]));
  link(true);
  on("A", () => A.kickQueue()); // wie onPeerReachable
  for (let i = 0; i < 100 && on("A", () => loadNestQueue()).length; i++) await settle(20);
  ok("B wieder da: aus der Warteschlange zugestellt", await on("B", () => store.hasNestByteObject(res.hash)));
  ok("B wieder da: Warteschlange leer", on("A", () => loadNestQueue()).length === 0);
}

// ── 5. Ältere Gegenseite: `need` ohne Bitkarte → alles ──────────────────────
{
  const data = new Uint8Array(CHUNK * 2 + 10).map((_, i) => (i * 5) % 256);
  const h = sha(data);
  const seen = [];
  const fakePeer = { onFrame: async () => {} };
  devs.OLD = fakePeer;
  reach.A.add("OLD");
  const orig = A.mesh.sendTo;
  A.mesh.sendTo = (p, raw) => {
    if (p !== "OLD") return orig(p, raw);
    const f = JSON.parse(raw);
    seen.push(f.t);
    if (f.t === "nb" && seen.filter((t) => t === "nb").length === 1) {
      // Antwort einer alten App: nur `need`, ohne `have`.
      void (async () => {
        const offerPlain = await A.decryptFrame(f.iv, f.ct);
        const id = JSON.parse(offerPlain).id;
        const enc = await encryptString(material.key, JSON.stringify({ k: "need", id }));
        setTimeout(() => on("A", () => A.onFrame(JSON.stringify({ t: "nb", sender: "OLD", iv: enc.iv, ct: enc.ct }), "OLD")), 0);
      })();
    }
  };
  void on("A", () => A.sendToPeer("OLD", h, "documents", { name: "a.bin", mime: "application/octet-stream", blob: new Blob([data]) }));
  for (let i = 0; i < 50 && seen.filter((t) => t === "nc").length < 3; i++) await settle(20);
  ok("ältere Gegenseite: alle drei Stücke geschickt", seen.filter((t) => t === "nc").length === 3);
  A.mesh.sendTo = orig;
  for (const p of A.pending.values()) for (const r of p.ackResolve.values()) r(false);
}

console.log(failed ? `\n${failed} Fehler` : "\nalles grün");
process.exit(failed ? 1 : 0);
