// Aufgabe 859 — Gruppen-Ungelesen-Zähler.
//
// Vorbestehender Bug aller Gruppen-Chats (`group-`/`fg-`): Im Empfang bei
// GESCHLOSSENEM Chat zählte der Handler erst hoch (incrementChatUnread) und zog
// DANACH Vorschau + Sortierung nach (updateChatLastMessage). updateChatLastMessage
// nullte dabei den Ungelesen-Zähler als versteckte Nebenwirkung — der gerade
// hochgezählte Punkt war sofort wieder weg, geschlossene Gruppen-Chats zeigten
// nie einen Ungelesen-Punkt. (Der 1:1-Pfad rief die beiden in umgekehrter
// Reihenfolge und traf zufällig richtig.)
//
// Fix: updateChatLastMessage fasst den Zähler NICHT mehr an (nur noch Vorschau +
// Sortierung, wie applyMirroredChatPreview). Damit ist die Reihenfolge keine
// Falle mehr — kein Empfangspfad kann sie noch falsch treffen. clearChatUnread
// bleibt der einzige Weg, den Zähler zu nullen (Chat öffnen / Peer-Clear).
//
// Gegenprobe (rot ohne den Fix): In chats.ts `updateChatLastMessage` wieder
// `unreadCount: 0` in das `updated`-Objekt aufnehmen → Test 1 und Test 3 werden
// rot (der Zähler wird beim Vorschau-Nachziehen wieder genullt).
//
// Lauf:  npx tsx tests/group-unread-counter.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz (localStorage + IndexedDB), wie chat-history-quota.smoke.mjs ─
function makeLocalStorage() {
  const t = {};
  return {
    getItem: (k) => (k in t ? t[k] : null),
    setItem: (k, v) => { t[k] = String(v); },
    removeItem: (k) => { delete t[k]; },
    get length() { return Object.keys(t).length; },
  };
}
const rows = new Map();
function makeIndexedDB() {
  const store = {
    put: (v) => { rows.set(v.id, v); return {}; },
    get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
    getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
    delete: (k) => { rows.delete(k); return {}; },
    indexNames: { contains: () => true },
    createIndex: () => {},
  };
  return {
    open: () => {
      const req = {};
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => false },
          createObjectStore: () => store,
          transaction: () => {
            const tx = { objectStore: () => store };
            queueMicrotask(() => tx.oncomplete?.());
            return tx;
          },
          onversionchange: null,
        };
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
}

globalThis.localStorage = makeLocalStorage();
globalThis.indexedDB = makeIndexedDB();
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const {
  savePersistedChat, loadPersistedChats,
  incrementChatUnread, clearChatUnread, updateChatLastMessage, getTotalUnread, getGroupUnread,
} = await import("../src/app/lib/chats.ts");

const reset = () => localStorage.removeItem("aregoland_chats");
const makeChat = (id, isGroup) => ({
  id, name: isGroup ? "Gruppe" : "Kontakt", avatarUrl: "", isGroup,
  lastMessage: "", time: "12:00", sortKey: 1, unreadCount: 0, roomId: id,
});
const find = (id) => loadPersistedChats().find((c) => c.id === id);

// ── 1) KERN: geschlossener Gruppen-Empfang (Handler-Sequenz) ─────────────────
// Genau die Reihenfolge aus use-p2p-handlers: erst hochzählen, dann Vorschau.
{
  reset();
  const gid = "group-a";
  savePersistedChat(makeChat(gid, true));
  incrementChatUnread(gid);                    // Empfang bei geschlossenem Chat: +1
  updateChatLastMessage(gid, "Anna: hallo");   // Vorschau + Sortierung NACH dem Zählen
  ok("Gruppen-Chat behält nach Empfang einen Ungelesen-Punkt", find(gid)?.unreadCount === 1);
  // 1039h: Gruppen stehen nicht mehr in der Menschen-Liste, also zählt sie der
  // Menschen-Zähler auch nicht mehr — er meldete sonst etwas, das dort gar nicht
  // auffindbar ist. Die Gruppe zählt `getGroupUnread()` an der Kreis-Kachel.
  ok("… der Menschen-Zähler zählt ihn NICHT (Gruppe lebt im Kreis)", getTotalUnread() === 0);
  ok("… der Kreis-Zähler zählt ihn", getGroupUnread() === 1);
  ok("… Vorschau wurde trotzdem gesetzt", find(gid)?.lastMessage === "Anna: hallo");
}

// ── 2) Reihenfolge ist keine Falle mehr ──────────────────────────────────────
// Der 1:1-Pfad ruft in umgekehrter Reihenfolge (Vorschau zuerst). Ergebnis muss
// identisch sein — die Trennung Vorschau/Zähler macht die Reihenfolge unkritisch.
{
  reset();
  const gid = "group-b";
  savePersistedChat(makeChat(gid, true));
  updateChatLastMessage(gid, "Ben: hi");
  incrementChatUnread(gid);
  ok("Umgekehrte Reihenfolge ergibt denselben Ungelesen-Punkt", find(gid)?.unreadCount === 1);
}

// ── 3) KONTRAKT: updateChatLastMessage fasst den Zähler nie an ────────────────
// Der eigentliche Fix. Ein bestehender Zähler (3) darf beim Vorschau-Nachziehen
// nicht verschwinden. (Gegenprobe: `unreadCount: 0` wieder einbauen → rot.)
{
  reset();
  const gid = "group-c";
  savePersistedChat(makeChat(gid, true));
  incrementChatUnread(gid);
  incrementChatUnread(gid);
  incrementChatUnread(gid);                     // 3 ungelesen
  updateChatLastMessage(gid, "Cara: neue Nachricht");
  ok("updateChatLastMessage lässt einen bestehenden Zähler (3) unangetastet", find(gid)?.unreadCount === 3);
}

// ── 4) clearChatUnread nullt weiterhin (Öffnen / Peer-Clear) ──────────────────
{
  reset();
  const gid = "group-d";
  savePersistedChat(makeChat(gid, true));
  incrementChatUnread(gid);
  incrementChatUnread(gid);
  clearChatUnread(gid);
  ok("clearChatUnread nullt den Zähler (Chat geöffnet / Peer hat geleert)", find(gid)?.unreadCount === 0);
}

// ── 5) Vorschau + Sortierung funktionieren weiter ────────────────────────────
{
  reset();
  savePersistedChat(makeChat("x", false));
  savePersistedChat(makeChat("y", false));     // y liegt durch unshift vorne
  updateChatLastMessage("x", "neu");           // x muss nach vorne wandern
  const all = loadPersistedChats();
  ok("updateChatLastMessage schiebt den Chat nach vorne", all[0]?.id === "x");
  ok("… und setzt die Vorschau", all[0]?.lastMessage === "neu");
  ok("… sortKey ist gesetzt", (all[0]?.sortKey ?? 0) > 0);
}

console.log(failed === 0 ? "\nALLE TESTS GRÜN" : `\n${failed} FEHLGESCHLAGEN`);
process.exit(failed === 0 ? 0 : 1);
