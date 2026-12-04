// Aufgabe 1830 — Rückholweg ohne Nest.
//
// Ein eigenes Gerät, dem die Bytes eines Chat-Anhangs fehlen, holt sie von
// einem eigenen Gerät, das sie hat — ohne eingetragene Nest-Adresse, ohne Server.
//
// Gefahren wird der ECHTE Byte-Transport (`nest-byte-transport.ts`), zweimal
// instanziiert (A = Tablet ohne Bytes, B = Handy mit Bytes), verbunden über
// eine Leitung im Speicher statt WebRTC. Verschlüsselung, Stückelung,
// Fingerabdruck-Prüfung und Absage laufen wie im Gerät. Jedes Gerät hat seinen
// eigenen Schlüssel- und IndexedDB-Speicher (AsyncLocalStorage trennt sie), sonst
// fände A die Bytes „lokal" bei B und die Messung wäre wertlos.
//
// Geprüft:
//  1. Vorher-Messung (Stand vor 1830, als Gegenprobe gehalten): der Nest-Weg
//     `fetchBytesFromNest` findet einen Chat-Anhang NIE — weder über seine
//     Kennung noch über den Fingerabdruck seiner Bytes.
//  2. Halter-Topf: B meldet am Speicher-Punkt, A übernimmt B's Eimer, nennt B —
//     aber nie ein Gerät außerhalb des Konto-Rosters und nie einen alten Stand
//     seiner EIGENEN Eimer.
//  3. B erreichbar → A holt, legt unter DERSELBEN Id ab, Bytes gleich, A meldet
//     sich selbst als Halter, Ereignis gefeuert.
//  4. B nicht erreichbar → Zustand „unreachable" mit B, Holen `false` sofort.
//  4b. 1830f: niemand meldet — gemeldet ist nicht dasselbe wie vorhanden. Ein
//     erreichbares Gerät macht daraus den Such-Knopf (und die Runde holt
//     wirklich), keines den Satz mit dem Weg heraus; ein Ende gibt es erst bei
//     einem Konto mit nur diesem Gerät.
//  5. B meldet, hat aber nichts mehr → Absage statt Frist, B räumt seinen Eintrag.
//  6. Gegenproben am Empfang: Angebot eines NICHT gefragten Geräts, falsche
//     Stück-Zahl → abgelehnt; verfälschte Bytes kommen nie an.
//  7. 1830c: ein Nachsenden mit Bytes füllt einen bytelosen Eintrag — nur wenn
//     hier nichts liegt und der Typ passt, nie über ein Vorhandenes.
//  8. Voll-Stand des Chat-Spiegels trägt Medien-Einträge (ohne Bytes).
//  9. Quell-Riegel: keine Chat-/Haus-Blase zeigt mehr das endlose „Wird geladen".
//
// Lauf:  npx tsx tests/media-retrieval.smoke.mjs

import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
const ok = (label, cond, extra = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (extra ? `  (${extra})` : ""));
  if (!cond) failed++;
};

// ── Zwei Geräte in einem Prozess ──────────────────────────────────────────────
const als = new AsyncLocalStorage();
const dev = () => als.getStore() ?? "A";
const ls = { A: {}, B: {} };
/** 5788: whole rewrites of the holders store, per device. */
const holderWrites = { A: 0, B: 0 };
globalThis.localStorage = new Proxy({}, {
  get(_t, k) {
    const t = ls[dev()];
    if (k === "getItem") return (key) => (key in t ? t[key] : null);
    if (k === "setItem") return (key, v) => { if (key === "aregoland_media_holders") holderWrites[dev()]++; t[key] = String(v); };
    if (k === "removeItem") return (key) => { delete t[key]; };
    if (k === "key") return (i) => Object.keys(t)[i] ?? null;
    if (k === "length") return Object.keys(t).length;
    // Anything else goes red, not empty — a missing method answered
    // `undefined` once and hid a whole sweep (2118).
    throw new Error(`localStorage stand-in has no ${String(k)}`);
  },
  ownKeys: () => Object.keys(ls[dev()]),
  getOwnPropertyDescriptor: (_t, k) => (k in ls[dev()] ? { enumerable: true, configurable: true, value: ls[dev()][k] } : undefined),
});
const idb = { A: new Map(), B: new Map() };
function tableOf(name) {
  const d = idb[dev()];
  if (!d.has(name)) d.set(name, new Map());
  return d.get(name);
}
globalThis.indexedDB = {
  open(name) {
    const req = {};
    queueMicrotask(() => {
      const store = {
        put: (v, k) => { tableOf(name).set(k ?? v.hash ?? v.id, v); return {}; },
        getAllKeys: () => { const r = {}; queueMicrotask(() => { r.result = [...tableOf(name).keys()]; r.onsuccess?.(); }); return r; },
        get: (k) => { const r = {}; queueMicrotask(() => { r.result = tableOf(name).get(k); r.onsuccess?.(); }); return r; },
        getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = tableOf(name).has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
        count: (k) => { const r = {}; queueMicrotask(() => { r.result = tableOf(name).has(k) ? 1 : 0; r.onsuccess?.(); }); return r; },
        delete: (k) => { tableOf(name).delete(k); return {}; },
        openCursor: () => {
          const r = {};
          const rows = [...tableOf(name).entries()];
          let i = 0;
          const step = () => queueMicrotask(() => {
            const row = rows[i++];
            r.result = row ? {
              key: row[0], value: row[1], continue: step,
              delete: () => { tableOf(name).delete(row[0]); },
              update: (v) => { tableOf(name).set(row[0], v); },
            } : null;
            r.onsuccess?.();
          });
          step();
          return r;
        },
        indexNames: { contains: () => true },
        createIndex: () => {},
        index: () => ({
          openKeyCursor: (range) => {
            const r = {};
            const origin = range?.lower?.[0];
            const rows = [...tableOf(name).values()].filter((v) => v.origin === origin);
            let i = 0;
            const step = () => queueMicrotask(() => {
              const v = rows[i++];
              r.result = v ? { key: [v.origin, v.kind, v.storedAt], primaryKey: v.id, continue: step } : null;
              r.onsuccess?.();
            });
            step();
            return r;
          },
        }),
      };
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => store,
        // Abschluss erst nach allen Mikro-Schritten: ein Cursor läuft sonst über
        // einen schon abgeschlossenen Vorgang.
        transaction: () => { const tx = { objectStore: () => store }; setTimeout(() => tx.oncomplete?.(), 0); return tx; },
        close() {},
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
const events = [];
globalThis.window = {
  // 3835k: the core's randomness is looked up on `window` first (as in a webview).
  crypto: globalThis.crypto,
  __TAURI_INTERNALS__: {},
  dispatchEvent: (e) => { events.push({ dev: dev(), type: e.type, detail: e.detail }); return true; },
  addEventListener() {}, removeEventListener() {},
};
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const keep = setInterval(() => {}, 1000);
const on = (d, fn) => als.run(d, fn);

// Identität + Konto-Roster beider Geräte (B heißt „Handy").
for (const d of ["A", "B"]) {
  ls[d].aregoland_identity = JSON.stringify({ deviceId: d });
  ls[d].aregoland_account_devices = JSON.stringify({
    A: { deviceId: "A", name: "Tablet", isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" },
    B: { deviceId: "B", name: "Handy", isMain: true, updatedAt: "2026-01-01T00:00:00.000Z" },
  });
}

const { getNestByteTransport } = await import("../src/app/lib/nest/nest-byte-transport.ts");
const { deriveNestByteMaterial, sha256Hex } = await import("../src/app/lib/nest/nest-byte-crypto.ts");
const chatMedia = await import("../src/app/lib/chat-media.ts");
const holders = await import("../src/app/lib/media-holders.ts");
const retrieval = await import("../src/app/lib/media-retrieval.ts");
const { chatMirrorPot } = await import("../src/app/lib/chat-mirror-sync.ts");

// Anschluss wie in `initMediaHolderSync`, ohne den Verteiler anzuwerfen.
chatMedia.setChatMediaHoldingListener(holders.noteMediaHoldingSoon);

// ── Transport-Paar über eine Leitung im Speicher ─────────────────────────────
const material = await deriveNestByteMaterial("e".repeat(64), "secret-1830");
const reach = { A: new Set(), B: new Set() };
const devs = {};
const A = getNestByteTransport();
const Ctor = Object.getPrototypeOf(A).constructor;
function wire(t, me) {
  t.ownDeviceId = me; t.material = material; t.materialSecret = null; t.stopped = false;
  // Seit 2916f holt der Transport sein Material bei JEDER Nutzung (Rotation);
  // ohne Konto im Test liefert die Naht das feste Test-Material.
  t.ensureMaterial = async () => t.material;
  t.getEndpoints = () => []; // KEIN Nest
  t.mesh = {
    reachablePeerIds: () => [...reach[me]],
    isReachable: (p) => reach[me].has(p),
    hasDirectChannel: () => false,
    channelBufferedAmount: () => 0,
    sendTo: (p, raw) => {
      if (!reach[me].has(p)) return;
      setTimeout(() => on(p, () => devs[p].onFrame(raw, me)), 0);
    },
    stop() {}, nudgeAll() {}, setPeers: async () => {},
  };
  devs[me] = t;
  return t;
}
wire(A, "A");
const B = wire(new Ctor(), "B");
const link = (up) => { for (const [x, y] of [["A", "B"], ["B", "A"]]) up ? reach[x].add(y) : reach[x].delete(y); };

const photo = new Uint8Array(180_000).map((_, i) => (i * 13 + 7) % 256); // 8 Stücke
const photoId = chatMedia.newChatMediaId();
const dataUrl = "data:image/jpeg;base64," + Buffer.from(photo).toString("base64");

// ── 1. Vorher-Messung: der Nest-Weg kennt keine Chat-Anhänge ─────────────────
await on("B", () => chatMedia.putChatMedia({ id: photoId, kind: "photo", origin: "direct", dataUrl, storedAt: new Date().toISOString() }));
link(true);
{
  const t0 = Date.now();
  const byId = await on("A", () => A.fetchBytesFromNest(photoId));
  ok("Nest-Weg über die Medien-Kennung: nichts, keine Anfrage verlässt A", byId === null && Date.now() - t0 < 50);
  const photoHash = await sha256Hex(photo);
  const byHash = await on("A", () => Promise.race([
    A.fetchBytesFromNest(photoHash),
    new Promise((r) => setTimeout(() => r("offen"), 1500)),
  ]));
  ok("Nest-Weg über den Fingerabdruck: B schweigt, obwohl es das Foto im Chat-Speicher hält", byHash === "offen");
  // Laufende Nest-Bitte abräumen, sie hinge sonst bis zu ihrer Frist.
  for (const w of A.wanted.values()) { clearTimeout(w.timer); w.resolve(null); }
  A.wanted.clear();
}

// ── 2. Halter-Topf ───────────────────────────────────────────────────────────
const bucket = holders.mediaHolderBucketOf(photoId);
const bItem = JSON.parse(ls.B.aregoland_media_holders)[`B|${bucket}`];
ok("B meldet am Speicher-Punkt: sein Eimer nennt das Foto", !!bItem && bItem.ids.includes(photoId));
ok("A kennt vor dem Abgleich keinen Halter", on("A", () => holders.mediaHoldersOf(photoId)).length === 0);
ok("A übernimmt B's Eimer", on("A", () => holders.mediaHolderPot.applyUpsert(bItem, { live: true })) === true);
ok("A nennt B als Halter", JSON.stringify(on("A", () => holders.mediaHoldersOf(photoId))) === '["B"]');
ok("derselbe Stand noch einmal wird nicht übernommen", on("A", () => holders.mediaHolderPot.applyUpsert(bItem, { live: true })) === false);
{
  const own = { deviceId: "A", bucket, ids: [photoId], updatedAt: new Date(Date.now() + 60_000).toISOString() };
  ok("ein fremd gereichter Stand von A's EIGENEM Eimer wird nie übernommen", on("A", () => holders.mediaHolderPot.applyUpsert(own, { live: true })) === false);
  const stranger = { deviceId: "Z", bucket, ids: [photoId], updatedAt: new Date().toISOString() };
  on("A", () => holders.mediaHolderPot.applyUpsert(stranger, { live: true }));
  ok("ein Gerät außerhalb des Konto-Rosters wird nicht genannt", JSON.stringify(on("A", () => holders.mediaHoldersOf(photoId))) === '["B"]');
  const wrongBucket = { deviceId: "B", bucket: (bucket + 1) % 64, ids: [photoId], updatedAt: new Date().toISOString() };
  ok("eine Kennung im falschen Eimer wird abgewiesen", holders.mediaHolderPot.accept(wrongBucket, "B") === false);
}

// ── 3. B erreichbar → A holt ─────────────────────────────────────────────────
{
  const st = on("A", () => retrieval.missingMediaState(photoId));
  ok("Zustand „reachable“ nennt B mit Namen", st.kind === "reachable" && st.holder.deviceId === "B" && st.holder.name === "Handy");
  events.length = 0;
  const t0 = Date.now();
  const got = await on("A", () => retrieval.retrieveChatMedia({ mediaId: photoId, type: "image", origin: "direct" }));
  const ms = Date.now() - t0;
  ok("A holt das Foto ohne Nest", got === true, `${ms} ms`);
  const stored = await on("A", () => chatMedia.getChatMediaBlob(photoId));
  const bytes = stored ? new Uint8Array(await stored.arrayBuffer()) : null;
  ok("abgelegt unter DERSELBEN Id, Bytes gleich", !!bytes && bytes.length === photo.length && Buffer.compare(Buffer.from(bytes), Buffer.from(photo)) === 0);
  ok("Ankunft wird gemeldet (offene Blase liest neu)", events.some((e) => e.dev === "A" && e.type === chatMedia.CHAT_MEDIA_ARRIVED_EVENT && e.detail?.mediaId === photoId));
  const aItem = JSON.parse(ls.A.aregoland_media_holders)[`A|${bucket}`];
  ok("A meldet sich jetzt selbst als Halter", !!aItem && aItem.ids.includes(photoId));
  ok("nichts im Nest-Speicher von A abgelegt", !idb.A.get("aregoland-nest-bytes")?.size);
}

// ── 4. B nicht erreichbar ────────────────────────────────────────────────────
const photo2Id = chatMedia.newChatMediaId();
await on("B", () => chatMedia.putChatMedia({ id: photo2Id, kind: "photo", origin: "direct", dataUrl, storedAt: new Date().toISOString() }));
on("A", () => holders.mediaHolderPot.applyUpsert(JSON.parse(ls.B.aregoland_media_holders)[`B|${holders.mediaHolderBucketOf(photo2Id)}`], { live: true }));
link(false);
{
  const st = on("A", () => retrieval.missingMediaState(photo2Id));
  ok("Zustand „unreachable“ nennt, welches Gerät es hätte", st.kind === "unreachable" && st.holders.length === 1 && st.holders[0].name === "Handy");
  const t0 = Date.now();
  const got = await on("A", () => retrieval.retrieveChatMedia({ mediaId: photo2Id, type: "image", origin: "direct" }));
  ok("Holen ohne erreichbares Gerät: false, ohne Wartezeit", got === false && Date.now() - t0 < 50);
  globalThis.window.__TAURI_INTERNALS__ = undefined;
  const web = on("A", () => retrieval.missingMediaState(photo2Id));
  ok("im Browser: „app-only“ mit Gerät statt eines Knopfs, der nichts kann", web.kind === "app-only" && web.holders[0].deviceId === "B");
  globalThis.window.__TAURI_INTERNALS__ = {};
}

// ── 4b. Niemand meldet: gemeldet ist nicht dasselbe wie vorhanden (1830f) ────
// B hält die Bytes, meldet sie aber NICHT — so steht jedes Gerät da, das die
// Datei vor 1830 abgelegt hat oder noch die alte App-Fassung fährt.
{
  const hiddenId = chatMedia.newChatMediaId();
  chatMedia.setChatMediaHoldingListener(null); // alte Fassung: kein Halter-Eintrag
  await on("B", () => chatMedia.putChatMedia({ id: hiddenId, kind: "photo", origin: "direct", dataUrl, storedAt: new Date().toISOString() }));
  chatMedia.setChatMediaHoldingListener(holders.noteMediaHoldingSoon);
  ok("Vorbedingung: niemand meldet die Datei", on("A", () => holders.mediaHoldersOf(hiddenId)).length === 0);

  link(false);
  const off = on("A", () => retrieval.missingMediaState(hiddenId));
  ok("keines meldet, keines erreichbar → „others-offline“ mit Weg heraus", off.kind === "others-offline");

  link(true);
  const st = on("A", () => retrieval.missingMediaState(hiddenId));
  ok("keines meldet, aber ein eigenes Gerät ist erreichbar → „ask“ (Knopf statt Schlusssatz)", st.kind === "ask");
  const got = await on("A", () => retrieval.retrieveChatMedia({ mediaId: hiddenId, type: "image", origin: "direct" }));
  const stored = await on("A", () => chatMedia.getChatMediaBlob(hiddenId));
  const bytes = stored ? new Uint8Array(await stored.arrayBuffer()) : null;
  ok("und die Runde holt die Bytes wirklich — vom ungemeldeten Halter", got === true && !!bytes && Buffer.compare(Buffer.from(bytes), Buffer.from(photo)) === 0);

  // Leere Runde: niemand hat die Datei, der Knopf verspricht nur das Suchen.
  const nowhereId = chatMedia.newChatMediaId();
  ok("Runde ohne Fund: kein Ja, nichts abgelegt",
    await on("A", () => retrieval.retrieveChatMedia({ mediaId: nowhereId, type: "image", origin: "direct" })) === false
    && await on("A", () => chatMedia.isChatMediaAbsent(nowhereId)));

  // Im Browser ist Erreichbarkeit nicht messbar — die Stelle sagt nur, was sie weiß.
  globalThis.window.__TAURI_INTERNALS__ = undefined;
  const web = on("A", () => retrieval.missingMediaState(nowhereId));
  ok("im Browser ohne Halter: „app-only“ ohne Gerät statt eines Endes", web.kind === "app-only" && web.holders.length === 0);
  globalThis.window.__TAURI_INTERNALS__ = {};

  // Ein Konto mit nur DIESEM Gerät — erst hier ist ein Ende wahr.
  const roster = ls.A.aregoland_account_devices;
  ls.A.aregoland_account_devices = JSON.stringify({ A: JSON.parse(roster).A });
  link(false);
  ok("Konto mit nur diesem Gerät → „none“", on("A", () => retrieval.missingMediaState(nowhereId)).kind === "none");
  ls.A.aregoland_account_devices = roster;
}

// ── 5. B meldet, hat aber nichts mehr → Absage ───────────────────────────────
link(true);
{
  // B verliert die Bytes an seinem Speicher-Punkt vorbei (so wie ein Bestand vor
  // dem Anschluss) — seine Meldung steht noch.
  idb.B.get("aregoland-chat-media").delete(photo2Id);
  ok("Vorbedingung: B meldet photo2 noch", JSON.parse(ls.B.aregoland_media_holders)[`B|${holders.mediaHolderBucketOf(photo2Id)}`].ids.includes(photo2Id));
  const t0 = Date.now();
  const got = await on("A", () => retrieval.retrieveChatMedia({ mediaId: photo2Id, type: "image", origin: "direct" }));
  const ms = Date.now() - t0;
  ok("B sagt ab: A gibt sofort auf statt bis zur Frist zu warten", got === false && ms < 1000, `${ms} ms`);
  ok("B räumt seine falsche Meldung selbst", !JSON.parse(ls.B.aregoland_media_holders)[`B|${holders.mediaHolderBucketOf(photo2Id)}`].ids.includes(photo2Id));
  ok("A hat nichts abgelegt", await on("A", () => chatMedia.isChatMediaAbsent(photo2Id)));
}

// ── 6. Gegenproben am Empfang ────────────────────────────────────────────────
{
  const sent = [];
  const origSend = A.sendControl.bind(A);
  A.sendControl = async (peer, msg) => { sent.push(msg); return origSend(peer, msg); };
  const pId = chatMedia.newChatMediaId();
  // Kein Wunsch offen → ein Angebot mit mediaId wird abgelehnt.
  await on("A", () => A.handleControl({ k: "offer", id: "x1", hash: "0".repeat(64), area: "photos", name: pId, mime: "image/jpeg", size: 10, chunks: 1, mediaId: pId }, "B"));
  ok("ungefragtes Angebot → skip", sent.at(-1)?.k === "skip" && A.incoming.size === 0);
  // Wunsch offen, aber das Angebot kommt von einem nicht gefragten Gerät.
  const pending = on("A", () => A.fetchHeldMedia(pId));
  await on("A", () => A.handleControl({ k: "offer", id: "x2", hash: "0".repeat(64), area: "photos", name: pId, mime: "image/jpeg", size: 10, chunks: 1, mediaId: pId }, "Z"));
  ok("Angebot eines nicht gefragten Geräts → skip", sent.at(-1)?.k === "skip" && !A.incoming.has("x2"));
  await on("A", () => A.handleControl({ k: "offer", id: "x3", hash: "0".repeat(64), area: "photos", name: pId, mime: "image/jpeg", size: 100_000, chunks: 999, mediaId: pId }, "B"));
  ok("falsche Stück-Zahl → skip", sent.at(-1)?.k === "skip" && !A.incoming.has("x3"));
  A.resolveWantedMedia(pId, null);
  await pending;
  A.sendControl = origSend;

  // Verfälschte Bytes: B schickt ein Stück mit anderem (gültig verschlüsseltem) Inhalt.
  const p3 = chatMedia.newChatMediaId();
  await on("B", () => chatMedia.putChatMedia({ id: p3, kind: "photo", origin: "direct", dataUrl, storedAt: new Date().toISOString() }));
  const { encryptBytes } = await import("../src/app/lib/nest/nest-byte-crypto.ts");
  // Stück 0 wird unterwegs gegen ein gültig verschlüsseltes, aber ANDERES getauscht.
  const bogus = await encryptBytes(material.key, new Uint8Array(24_000).fill(1));
  const origChunk = A.handleChunk.bind(A);
  A.handleChunk = async (payload, from) => origChunk(payload.idx === 0 ? { ...payload, iv: bogus.iv, ct: bogus.ct } : payload, from);
  const t0 = Date.now();
  const got = await on("A", () => Promise.race([
    retrieval.retrieveChatMedia({ mediaId: p3, type: "image", origin: "direct" }),
    new Promise((r) => setTimeout(() => r("offen"), 2500)),
  ]));
  ok("verfälschte Bytes (Fingerabdruck passt nicht) kommen nie an", got !== true && await on("A", () => chatMedia.isChatMediaAbsent(p3)), `${got} nach ${Date.now() - t0} ms`);
  A.handleChunk = origChunk;
  A.resolveWantedMedia(p3, null);
}

// ── 7. 1830c: Nachsenden füllt einen bytelosen Eintrag ───────────────────────
{
  const id = chatMedia.newChatMediaId();
  const existing = { id: "m1", sender: "them", type: "image", mediaId: id };
  const filled = await on("A", () => chatMedia.fillMissingChatMedia(existing, { type: "image", fileData: dataUrl }, "direct"));
  const blob = await on("A", () => chatMedia.getChatMediaBlob(id));
  ok("bytelos + Nachsenden mit Bytes → unter der Id des Eintrags gefüllt", filled === true && !!blob && blob.size === photo.length);
  const again = await on("A", () => chatMedia.fillMissingChatMedia(existing, { type: "image", fileData: "data:image/jpeg;base64,AAAA" }, "direct"));
  const still = await on("A", () => chatMedia.getChatMediaBlob(id));
  ok("liegt schon etwas → nie überschrieben", again === false && still.size === photo.length);
  const id2 = chatMedia.newChatMediaId();
  const typeMismatch = await on("A", () => chatMedia.fillMissingChatMedia({ id: "m2", sender: "them", type: "audio", mediaId: id2 }, { type: "image", fileData: dataUrl }, "direct"));
  ok("anderer Nachrichten-Typ → nicht gefüllt", typeMismatch === false && await on("A", () => chatMedia.isChatMediaAbsent(id2)));
  const noBytes = await on("A", () => chatMedia.fillMissingChatMedia({ id: "m3", sender: "them", type: "image", mediaId: chatMedia.newChatMediaId() }, { type: "image" }, "direct"));
  ok("Nachsenden ohne Bytes → nichts", noBytes === false);
  const src = fs.readFileSync(path.resolve(import.meta.dirname, "../src/app/hooks/use-p2p-handlers.ts"), "utf8");
  const at = src.indexOf("const already = loadHistory(roomId).find((m) => m.id === msgId);");
  const guard = src.indexOf("already.sender === 'them'", at);
  const ext = src.indexOf("await externalizeMedia(", at);
  warnPoint(at > 0 && guard > at && ext > guard, "Empfang: nur ein Eintrag DIESES Kontakts wird gefüllt, und vor dem Ablegen einer neuen Nachricht");
  const gAt = src.indexOf("const alreadyInGroup = msg.senderMsgId");
  const gGuard = src.indexOf("alreadyInGroup.senderDeviceId === msg.senderDeviceId", gAt);
  const gExt = src.indexOf("await externalizeMedia(", gAt);
  warnPoint(gAt > 0 && gGuard > gAt && gExt > gGuard, "Gruppen-Empfang: nur ein Eintrag desselben Absender-Geräts wird gefüllt, vor dem Ablegen");
}

// ── 8. Voll-Stand des Chat-Spiegels trägt Medien-Einträge ohne Bytes ─────────
{
  const room = "A:contact-1";
  const { saveHistory, listHistoryRoomIds } = await import("../src/app/lib/chats.ts");
  on("A", () => saveHistory(room, [
    { id: "t1", text: "hallo", sender: "them", timestamp: "2026-01-01T10:00:00.000Z", type: "text" },
    { id: "p1", text: "", sender: "them", timestamp: "2026-01-01T10:01:00.000Z", type: "image", mediaId: photoId },
    { id: "old", text: "", sender: "them", timestamp: "2026-01-01T09:00:00.000Z", type: "image", fileData: "data:image/png;base64,AAAA" },
  ], { mirror: false }));
  const state = on("A", () => chatMirrorPot.readState()).filter((x) => on("A", () => listHistoryRoomIds()).includes(x.roomId));
  ok("Voll-Stand: Medien-Eintrag mit mediaId reist mit", state.some((x) => x.message.id === "p1" && x.message.mediaId === photoId && !x.message.fileData));
  ok("Voll-Stand: Bestand mit Bytes in der Nachricht bleibt draußen", !state.some((x) => x.message.id === "old"));
}

// ── 10. 1759: Anhänge an Kreis-Einträgen und Freigabe-Aufgaben ──────────────
// Derselbe Weg, nicht ein zweiter: der Anhang-Speicher meldet in denselben
// Halter-Topf, und dasselbe `mreq` beantwortet ihn.
{
  const att = await import("../src/app/lib/group-attachments.ts");
  att.setAttachmentHoldingListener(holders.noteMediaHoldingSoon);
  link(true);

  // B legt den Foto-Beweis ab; A war dabei nicht da (keine Leitung, kein Fächern).
  link(false);
  const attId = att.newAttachmentId();
  const putOk = await on("B", () => att.putAttachment(attId, { dataUrl, mime: "image/jpeg", groupId: "task-1", scope: "task" }));
  const attBucket = holders.mediaHolderBucketOf(attId);
  const bAtt = JSON.parse(ls.B.aregoland_media_holders)[`B|${attBucket}`];
  ok("Anhang: B meldet am Speicher-Punkt in denselben Halter-Topf", putOk === true && !!bAtt && bAtt.ids.includes(attId));
  const potBytes = ls.B.aregoland_media_holders.length;
  ok("im Topf reisen nur Kennungen, nie Bytes", potBytes < 4_000 && !ls.B.aregoland_media_holders.includes(dataUrl.slice(30, 90)), `${potBytes} Zeichen bei ${photo.length} Bytes Foto`);
  ok("A kennt den Anhang nicht, und keine Freigabe-Aufgabe liegt auf A",
    await on("A", () => att.hasAttachment(attId)) === false && !ls.A.aregoland_tasks);

  // Später treffen sich die beiden.
  on("A", () => holders.mediaHolderPot.applyUpsert(bAtt, { live: true }));
  link(true);
  const st = on("A", () => retrieval.missingMediaState(attId));
  ok("Anhang: Zustand „reachable“ nennt B", st.kind === "reachable" && st.holder.deviceId === "B");
  events.length = 0;
  const got = await on("A", () => retrieval.retrieveAttachment({ attachmentId: attId, groupId: "task-1", scope: "task" }));
  const onA = await on("A", () => att.getAttachment(attId));
  const bytesA = onA ? Buffer.from(onA.dataUrl.split(";base64,")[1], "base64") : null;
  ok("Anhang kommt NACH dem verpassten Moment an — ohne dass die Aufgabe auf A liegt (1759g)", got === true && !!onA);
  ok("Fingerabdruck gleich, abgelegt unter DERSELBEN Id",
    !!bytesA && await sha256Hex(new Uint8Array(bytesA)) === await sha256Hex(photo));
  ok("Container kommt vom Fragenden: groupId + scope der Aufgabe", onA?.groupId === "task-1" && onA?.scope === "task" && onA?.mime === "image/jpeg");
  ok("Anhang-Ereignis gefeuert (die Stelle liest neu)", events.some((e) => e.dev === "A" && e.type === att.ATTACHMENT_EVENT));
  ok("A meldet sich jetzt selbst als Halter", JSON.parse(ls.A.aregoland_media_holders)[`A|${attBucket}`]?.ids.includes(attId));
  ok("nichts im Nest-Speicher von A abgelegt", !idb.A.get("aregoland-nest-bytes")?.size);
  const bigLs = Object.entries(ls.A).filter(([, v]) => String(v).length > 50_000).map(([k]) => k);
  ok("kein localStorage-Eintrag auf A trägt die Bytes", bigLs.length === 0, bigLs.join(","));

  // Ungemeldeter Halter (ältere Fassung): die Runde findet ihn trotzdem.
  const hiddenAtt = att.newAttachmentId();
  att.setAttachmentHoldingListener(null);
  await on("B", () => att.putAttachment(hiddenAtt, { dataUrl, mime: "image/jpeg", groupId: "g-1" }));
  att.setAttachmentHoldingListener(holders.noteMediaHoldingSoon);
  ok("Anhang ungemeldet, eigenes Gerät erreichbar → „ask“", on("A", () => retrieval.missingMediaState(hiddenAtt)).kind === "ask");
  ok("und die Runde holt ihn wirklich",
    await on("A", () => retrieval.retrieveAttachment({ attachmentId: hiddenAtt, groupId: "g-1" })) === true
    && (await on("A", () => att.getAttachment(hiddenAtt)))?.groupId === "g-1");

  // Abgleich nach dem Start: meldet den ungemeldeten, räumt KEINEN gemeldeten Anhang.
  await on("B", () => holders.reconcileMediaHolders());
  const bStore = JSON.parse(ls.B.aregoland_media_holders);
  ok("Abgleich meldet einen Anhang, der vor dem Anschluss abgelegt wurde",
    bStore[`B|${holders.mediaHolderBucketOf(hiddenAtt)}`]?.ids.includes(hiddenAtt));
  ok("Abgleich räumt die Meldung eines vorhandenen Anhangs nicht weg", bStore[`B|${attBucket}`]?.ids.includes(attId));

  // Ohne erreichbares Gerät: nichts, sofort.
  link(false);
  const noneId = att.newAttachmentId();
  const t0 = Date.now();
  ok("Anhang ohne erreichbares Gerät: false, ohne Wartezeit",
    await on("A", () => retrieval.retrieveAttachment({ attachmentId: noneId, groupId: "g-1" })) === false && Date.now() - t0 < 50);
  link(true);
  ok("eine Kennung falscher Form wird gar nicht erst gefragt",
    await on("A", () => A.fetchHeldMedia("att-xyz")) === null);

  // B räumt den Container → Meldung weg; eine Anfrage bekommt eine Absage.
  await on("B", () => att.deleteAttachmentsForGroup("task-1"));
  ok("Löschen am Speicher-Punkt nimmt die Meldung zurück",
    !JSON.parse(ls.B.aregoland_media_holders)[`B|${attBucket}`].ids.includes(attId));
  const t1 = Date.now();
  const fresh = att.newAttachmentId();
  ok("B hat den Anhang nicht → Absage statt Frist",
    await on("A", () => A.fetchHeldMedia(fresh)) === null && Date.now() - t1 < 1000, `${Date.now() - t1} ms`);

  // EIN Weg: im Transport genau eine Stelle, die `mreq` schickt, und keine zweite Anfrage-Art.
  const transport = fs.readFileSync(path.resolve(import.meta.dirname, "../src/app/lib/nest/nest-byte-transport.ts"), "utf8");
  warnPoint(
    (transport.match(/k: "mreq", id/g) ?? []).length === 1 && !/k: "areq"|attachment_req/.test(transport), "Transport: genau eine Sende-Stelle für `mreq`, keine eigene Anhang-Anfrage");
  const retrievalSrc = fs.readFileSync(path.resolve(import.meta.dirname, "../src/app/lib/media-retrieval.ts"), "utf8");
  warnPoint(!/loadTasks/.test(retrievalSrc), "Rückholen fragt die Aufgaben-Liste nicht (kein zweiter Riegel, 1759g)");
  const handlers = fs.readFileSync(path.resolve(import.meta.dirname, "../src/app/hooks/use-p2p-handlers.ts"), "utf8");
  const recvAt = handlers.indexOf("manager.onAttachment(");
  warnPoint(recvAt > 0 && /scope: 'task' as const/.test(handlers.slice(recvAt, recvAt + 2500)), "Empfang behält `scope` am Blob (1759f)");
}

// ── 8b. 5788: a sweep's burst of notes is ONE write of the holders store ─────
// An orphan sweep at start told 241 notes in a loop, each a whole rewrite
// (34 MB, an 8-s block at page load). The listener gathers them per task.
{
  const ids = Array.from({ length: 40 }, () => chatMedia.newChatMediaId());
  const before = holderWrites.B;
  await on("B", async () => {
    for (const id of ids) holders.noteMediaHoldingSoon(id, true);
    await Promise.resolve();
  });
  const store = JSON.parse(ls.B.aregoland_media_holders);
  ok("Stapel aus 40 Meldungen: der Halter-Topf wird einmal geschrieben", holderWrites.B - before === 1, `${holderWrites.B - before} Schreibvorgänge`);
  ok("Stapel: jede Meldung steht im Topf", ids.every((id) => store[`B|${holders.mediaHolderBucketOf(id)}`]?.ids.includes(id)));
  const mid = holderWrites.B;
  await on("B", async () => {
    for (const id of ids) holders.noteMediaHoldingSoon(id, false);
    await Promise.resolve();
  });
  const after = JSON.parse(ls.B.aregoland_media_holders);
  ok("Stapel aus 40 Löschungen: einmal geschrieben, keine Meldung bleibt",
    holderWrites.B - mid === 1 && ids.every((id) => !after[`B|${holders.mediaHolderBucketOf(id)}`]?.ids.includes(id)), `${holderWrites.B - mid} Schreibvorgänge`);
  const wiring = fs.readFileSync(path.resolve(import.meta.dirname, "../src/app/lib/media-holders.ts"), "utf8");
  warnPoint(/setChatMediaHoldingListener\(noteMediaHoldingSoon\)/.test(wiring) && /setAttachmentHoldingListener\(noteMediaHoldingSoon\)/.test(wiring),
    "Die Medien-Speicher melden gesammelt (`noteMediaHoldingSoon`), nicht je Medium ein Schreiben (5788)");
}

// ── 9. Quell-Riegel ──────────────────────────────────────────────────────────
{
  const read = (f) => fs.readFileSync(path.resolve(import.meta.dirname, "..", f), "utf8");
  const chat = read("src/app/components/ChatScreen.tsx");
  const space = read("src/app/components/SpacesScreen.tsx");
  warnPoint(!/t\(['"]chat\.mediaLoading['"]\)/.test(chat), "ChatScreen: kein „Wird geladen“ mehr außerhalb der Fehlt-Stelle");
  warnPoint(!/t\(['"]chat\.mediaLoading['"]\)/.test(space), "SpacesScreen: kein „Wird geladen“ mehr außerhalb der Fehlt-Stelle");
  const kreis = read("src/app/components/KreisScreen.tsx");
  const plan = read("src/app/components/GroupTimetableSection.tsx");
  const approval = read("src/app/components/TaskApprovalDialogs.tsx");
  warnPoint(
    (kreis.match(/<MissingAttachmentNotice\s/g) ?? []).length === 2
    && (plan.match(/<MissingAttachmentNotice\s/g) ?? []).length === 1
    && /<MissingAttachmentNotice\s[^>]*scope="task"/.test(approval), "alle vier Anhang-Stellen tragen die Fehlt-Stelle mit Hol-Knopf (1759, 1881)");
  // 0.1.69: kein Wort, das eine Ankunft verspricht, und kein Satz über die Welt
  // an einer Stelle, deren Bytes fehlen. Die alten Schlüssel sind aus allen
  // Sprachen weg, und keine Stelle ruft sie mehr.
  const gone = ["kreis.pinboardPhotoLoading", "kreis.timetableImageWaiting", "kreis.momentMediaLoading",
    "day.approvalPhotoMissing", "day.approvalPhotoMissingHint"];
  const localeDir = path.resolve(import.meta.dirname, "../src/i18n/locales");
  const locales = fs.readdirSync(localeDir).filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(localeDir, f), "utf8")));
  const lookup = (obj, key) => key.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), obj);
  warnPoint(
    gone.every((k) => !kreis.includes(`"${k}"`) && !plan.includes(`"${k}"`) && !approval.includes(`"${k}"`)
      && locales.every((l) => lookup(l, k) === undefined)), "kein „lädt“/„unterwegs“/„nicht angekommen“ mehr an einer Anhang-Stelle (0.1.69)");
  const receiptFn = kreis.slice(kreis.indexOf("function CostReceipt("), kreis.indexOf("/** Der Kosten-teilen-Bereich"));
  const receiptNoBytes = receiptFn.slice(receiptFn.indexOf("if (!url) {"), receiptFn.indexOf("  return (\n    <>\n      <button"));
  warnPoint(
    receiptNoBytes.length > 0 && !/<button|aria-expanded/.test(receiptNoBytes)
    && /kreis\.costReceiptWord/.test(receiptNoBytes) && /<MissingAttachmentNotice\s/.test(receiptNoBytes), "Kosten-Beleg ohne Bytes: kein Knopf und kein `aria-expanded`, dafür Wort und Zeile (R5, 0.1.69)");
  const diary = read("src/app/components/DiaryScreen.tsx");
  const readMedia = diary.slice(diary.indexOf("function ReadMedia("));
  warnPoint(
    !/\?\s*<VoiceNote[^>]*\/>\s*:\s*null/.test(readMedia) && /common\.notOnDevice\.photos/.test(readMedia)
    && /missing=\{!media\.voices\[id\]\}/.test(readMedia), "Tagebuch: fehlende Fotos und Sprachnotizen fallen nicht still weg (0.1.69)");
  // 1881k: am Tagebuch sucht ein Knopf in der eigenen Wolke — nur, wenn es die
  // Runde gibt, und über denselben Zeilen-Knopf. Die Sprachnotiz nennt sich beim
  // Namen und trägt kein zweites Symbol.
  const cloudFn = diary.slice(diary.indexOf("function DiaryCloudSearch("), diary.indexOf("function DiaryPhoto("));
  warnPoint(
    /isDiaryCloudSearchable\(\)/.test(cloudFn) && /if \(!available \|\| ids\.length === 0\) return null;/.test(cloudFn)
    && /<FetchRowButton/.test(cloudFn) && /common\.notOnDevice\.cloudEmpty/.test(cloudFn) && !/<button/.test(diary.slice(diary.indexOf("function DiaryCloudSearch("), diary.indexOf("function DiaryCloudSearch(") + cloudFn.length))
    && (diary.match(/<DiaryCloudSearch /g) ?? []).length === 4, "Tagebuch: „In deiner Wolke suchen“ nur bei eingerichteter Wolke, als `FetchRowButton`, leere Runde sagt es (0.1.69)");
  const voiceFn = diary.slice(diary.indexOf("function VoiceNote("), diary.indexOf("function DiaryCloudSearch("));
  warnPoint(
    /<NotOnDeviceSentence glyph=\{false\}[^>]*common\.notOnDevice\.voice/.test(voiceFn) && !/notOnDevice\.file/.test(diary), "Sprachnotiz ohne Bytes: „Die Sprachnotiz …“, ohne Bild-Glyph neben dem Mikrofon (0.1.69)");
  const tile = kreis.slice(kreis.indexOf("function MomentTileMedia("));
  warnPoint(
    /kind === "photo" && settled\) \{[^}]*<ImagePlaceholder decorative/.test(tile)
    && !/NotOnDeviceSentence/.test(tile.slice(0, tile.indexOf("\n}\n"))), "Moment-Kachel: nach dem Nachsehen der Platzhalter, kein Satz (0.1.69)");
  const moment = kreis.slice(kreis.indexOf("function MomentFullMedia("), kreis.indexOf("function MomentTileMedia("));
  warnPoint(
    /settled && \(\s*<StorageCheckNotice/.test(moment) && /common\.notOnDevice\.(video|photo)/.test(moment), "Moment-Vollansicht sagt den Satz erst nach dem Nachsehen (0.1.69, P13)");
  warnPoint((chat.match(/<MissingMediaNotice /g) ?? []).length >= 4 && (space.match(/<MissingMediaNotice /g) ?? []).length >= 4, "beide Bildschirme nutzen die Fehlt-Stelle");
  const notice = read("src/app/components/MissingMediaNotice.tsx");
  // Der Knopf steht in EINER Komponente, die Chat-Blase und Anhang-Stellen teilen.
  const btnFn = notice.indexOf("function MediaFetchButton(");
  const body = notice.slice(btnFn);
  const reachableAt = body.indexOf('state.kind === "reachable"');
  const askAt = body.indexOf('state.kind === "ask"');
  const buttonAt = notice.indexOf("<button");
  const rowFn = notice.indexOf("export function FetchRowButton(");
  warnPoint(
    btnFn > 0 && rowFn > btnFn && buttonAt > rowFn && notice.indexOf("<button", buttonAt + 1) === -1
    && /if \(!action\) return null;\s*return \(\s*<FetchRowButton/.test(notice.slice(btnFn, rowFn)), "genau ein Knopf in der Datei, in `FetchRowButton`; der Hol-Knopf reicht ihn erst hinter `if (!action) return null` durch");
  const ladenAt = body.indexOf('"chat.mediaMissing.reachable"');
  warnPoint(
    reachableAt > 0 && askAt > reachableAt && ladenAt > reachableAt && ladenAt < askAt
    && (notice.match(/chat\.mediaMissing\.reachable/g) ?? []).length === 1, "„Original laden“ nur, wo ein Halter meldet UND erreichbar ist; der Such-Knopf daneben (P16)");
  warnPoint(
    /:\s*null;/.test(body.slice(askAt)), "jeder andere Zustand fällt auf `null` durch — kein Knopf, der nichts halten kann");
  const chatNotice = notice.slice(notice.indexOf("export function MissingMediaNotice("), notice.indexOf("export function MissingAttachmentNotice("));
  const attNotice = notice.slice(notice.indexOf("export function MissingAttachmentNotice("), notice.indexOf("export function NotOnDeviceSentence("));
  warnPoint(
    /phase === "absent"/.test(attNotice)
    && /state\.kind === "reachable" \|\| state\.kind === "ask"\s*\?\s*<MediaFetchButton /.test(attNotice)
    && /:\s*<NotOnDeviceSentence text=\{[^}]*missingStateText\(t, state\)/.test(attNotice), "die Anhang-Stelle zeigt den Knopf nur in `reachable`/`ask` und sonst den Satz aus 10.14a — nie `null` nach dem Nachsehen");
  warnPoint(
    (notice.match(/"chat\.mediaMissing\.none"/g) ?? []).length === 1
    && (notice.match(/missingStateText\(t, state\)/g) ?? []).length >= 3, "Blase und Anhang-Stelle teilen EINE Satz-Quelle für die Zustände ohne Knopf");
  warnPoint(
    /if \(state\.kind === "reachable" \|\| state\.kind === "ask"\) \{\s*return <MediaFetchButton /.test(chatNotice), "die Chat-Blase zeigt den Knopf nur in `reachable`/`ask`");
  // Seit 1966 meldet das Hintergrund-Stück die Töpfe beim Start an, nicht mehr App.tsx.
  const startLauf = read("src/app/components/BackgroundPiece.tsx");
  warnPoint(/initMediaHolderSync\(\)/.test(startLauf), "Halter-Topf ist beim Start angemeldet");
  const de = JSON.parse(read("src/i18n/locales/de.json"));
  const mm = de.chat?.mediaMissing ?? {};
  warnPoint(
    ["deviceNamed", "deviceUnnamed", "reachable", "loadAria", "unreachableOne", "unreachableMany", "appOnly",
     "ask", "askAria", "searching", "othersOffline", "appOnlyUnknown", "none", "failed"].every((k) => typeof mm[k] === "string" && mm[k]), "alle Texte der Fehlt-Stelle stehen auf Deutsch da");
}

// ── 11. Tagebuch: „In deiner Wolke suchen" (1881k) ─────────────────────────
// Eigener Prozess mit eigenem Browser-Ersatz: der Tagebuch-Speicher darf den
// Speicher-Ersatz dieses Laufs nicht teilen. Läuft hier mit, damit er im Gate steht.
{
  const { spawnSync } = await import("node:child_process");
  const run = spawnSync(process.execPath, ["--import", "tsx", path.resolve(import.meta.dirname, "diary-cloud-search.smoke.mjs")], {
    encoding: "utf8",
    timeout: 60_000,
  });
  const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  for (const line of out.split("\n").filter((l) => /^[✓✗] /.test(l))) console.log("  " + line);
  ok("Tagebuch-Wolke: `tests/diary-cloud-search.smoke.mjs` grün", run.status === 0 && /alles grün/.test(out));
}

// ── 12. Speicher nicht lesbar (2756): „konnte nicht nachsehen" statt „liegt nicht" ──
// Own process, own browser storage stand-in that fails on purpose.
{
  const { spawnSync } = await import("node:child_process");
  const run = spawnSync(process.execPath, ["--import", "tsx", path.resolve(import.meta.dirname, "storage-unreadable.smoke.mjs")], {
    encoding: "utf8",
    timeout: 60_000,
  });
  const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  for (const line of out.split("\n").filter((l) => /^[✓✗] |^\s*WARN-POINT/.test(l))) console.log("  " + line.trim());
  ok("Speicher nicht lesbar: `tests/storage-unreadable.smoke.mjs` grün", run.status === 0 && /alles grün/.test(out));
}

// ── 13. Der Nest-Weg, versiegelt (4307h): ein echtes Nest hält das Foto nur als
//    Ciphertext unter seiner Adresse; die Liste öffnet die versiegelte Meta
//    hier (Name, Typ, Bereich), das Zurückholen öffnet die Stücke hier.
{
  const { once } = await import("node:events");
  const { mkdtempSync, rmSync, readdirSync, readFileSync, statSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { createFsStorage } = await import("../daemon/nest/fs-storage.js");
  const { openNestStore } = await import("../daemon/nest/account-store.js");
  const { createNestStorage } = await import("../daemon/nest/nest-storage.js");
  const { startByteServer } = await import("../daemon/nest/byte-server.js");
  const { smokePort } = await import("../signaling-server/test-port.mjs");
  const { nestRestKeys, nestRestAddress } = await import("../src/app/lib/nest/nest-rest-crypto.ts");
  const { uploadToNest } = await import("../src/app/lib/nest/nest-piece-client.ts");
  const SECRET = "secret-1830";
  const ndir = mkdtempSync(path.join(tmpdir(), "media-retrieval-nest-"));
  const nstore = openNestStore(ndir);
  const nest = createNestStorage({ backend: createFsStorage(ndir), store: nstore, limitBytes: null });
  const port = await smokePort();
  const nh = startByteServer({ cfg: { bytePort: port, byteHost: "127.0.0.1", byteMaxBytes: 1 << 20, allowedOrigins: "", dataDir: ndir }, nestStorage: nest, accountSecret: SECRET, store: nstore, account: { deviceId: "NEST-1830" } });
  await once(nh.server, "listening");
  const nurl = `http://127.0.0.1:${port}`;
  try {
    const N = new Ctor();
    const mat = { ...material, rest: await nestRestKeys('4307abababababababababababababababababababababababababababababab') };
    N.ownDeviceId = "A"; N.stopped = false; N.material = mat; N.ensureMaterial = async () => mat; N.matFor = async () => mat;
    N.getEndpoints = () => [{ url: nurl, deviceId: "NEST-1830" }];
    const pic = new Uint8Array(150_000).map((_, i) => (i * 31 + 3) % 251);
    const picHash = await sha256Hex(pic);
    const up = await on("A", () => uploadToNest(nurl, mat, { hash: picHash, area: "photos", name: "Urlaub-1830.jpg", mime: "image/jpeg", blob: new Blob([pic]) }));
    ok("Nest-Weg versiegelt: hochgeladen", up.kind === "ok" && !!up.ctHash, JSON.stringify(up));
    ok("Nest-Weg versiegelt: das Nest hält es unter der Adresse, nicht unter dem Fingerabdruck",
      !!nest.restObject(await nestRestAddress(mat.rest, picHash)) && !nest.holds(picHash));
    const list = await on("A", () => N.listNestObjects("photos"));
    const row = list.find((o) => o.hash === picHash);
    ok("Nest-Weg versiegelt: die Liste nennt Name, Typ und Größe aus der Meta", !!row && row.name === "Urlaub-1830.jpg" && row.mime === "image/jpeg" && row.sizeBytes === pic.length, JSON.stringify(row));
    ok("Nest-Weg versiegelt: ein anderer Bereich listet es nicht", !(await on("A", () => N.listNestObjects("videos"))).some((o) => o.hash === picHash));
    const blob = await on("A", () => N.loadNestObjectBlob(picHash, "image/jpeg"));
    ok("Nest-Weg versiegelt: zurückgeholt = dieselben Bytes", !!blob && Buffer.from(await blob.arrayBuffer()).equals(Buffer.from(pic)));
    nstore.db.pragma("wal_checkpoint(PASSIVE)");
    const files = [];
    const walk = (d) => { for (const n of readdirSync(d)) { const p = path.join(d, n); if (statSync(p).isDirectory()) walk(p); else files.push(p); } };
    walk(ndir);
    const leak = files.some((f) => { const b = readFileSync(f); return b.includes(Buffer.from("Urlaub-1830")) || b.includes(Buffer.from(picHash)) || b.includes(Buffer.from(pic.subarray(5000, 5064))); });
    ok("Nest-Weg versiegelt: weder Name noch Fingerabdruck noch Inhalt liegen lesbar auf dem Nest", !leak);
  } finally {
    nh.close();
    nstore.close();
    rmSync(ndir, { recursive: true, force: true });
  }
}

// ── Schlüssel-Rotation (2916f): nach dem Wechsel des Konto-Geheimnisses liest
//    der Transport noch, was ein Geschwister mit dem ALTEN Schlüssel schickt —
//    vorher fielen solche Rahmen still weg, bis zum Neustart.
{
  const { encryptString } = await import("../src/app/lib/nest/nest-byte-crypto.ts");
  const rotated = await deriveNestByteMaterial("e".repeat(64), "secret-1830-neu");
  const foreign = await deriveNestByteMaterial("e".repeat(64), "fremd");
  const R = new Ctor();
  R.material = rotated; R.prevMaterial = material;
  R.ensureMaterial = async () => R.material;
  const oldFrame = await encryptString(material.key, "alt");
  const newFrame = await encryptString(rotated.key, "neu");
  const strange = await encryptString(foreign.key, "fremd");
  ok("Rotation: Rahmen mit dem neuen Schlüssel gelesen", (await R.decryptFrame(newFrame.iv, newFrame.ct)) === "neu");
  ok("Rotation: Rahmen mit dem alten Schlüssel noch gelesen (Schonfrist)", (await R.decryptFrame(oldFrame.iv, oldFrame.ct)) === "alt");
  ok("Rotation: fremder Schlüssel bleibt draußen", (await R.decryptFrame(strange.iv, strange.ct)) === null);
}

clearInterval(keep);
console.log(failed ? `\n${failed} Fehler` : "\nalles grün");
process.exit(failed ? 1 : 0);
