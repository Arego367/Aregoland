// Smoke für den Gruppen-Geräte-Abgleich (menschen-group-members.ts, 1039g).
//
// Aras 1039a: „Auf mein Handy habe ich ein Familien Kreis da und noch ein Test
// einen aber auf Windows App sehe ich die beiden nicht." Ursache: der Gruppen-
// Fanout (`buildGroupRecipients`) richtet sich an die MITGLIEDER, und die eigenen
// Zweitgeräte stehen dort nie drin — Meta, Mitglieder und Chat-Eintrag blieben auf
// dem Gerät liegen, an dem die Gruppe entstand. Jetzt reist der volle Stand über
// den Daten-Verteiler (Topf `group`, LWW, kein Server).
//
// Abgesichert:
//   • Anlegen/Ändern gibt den vollen Stand (Meta + Mitglieder) an die eigenen
//     Geräte weiter; Löschen der Meta gibt eine Lösch-Notiz.
//   • Beim Empfang entstehen Meta, Mitglieder UND Chat-Eintrag — ohne den stünde
//     die Gruppe im Speicher, aber in keiner Liste (genau Aras' Befund).
//   • LWW: ein ÄLTERER Stand überschreibt nichts.
//   • Kein Echo: ein übernommener Stand wird nicht zurückgeschickt (sonst
//     Endlosschleife zwischen zwei Geräten).
//   • Die Lösch-Notiz baut Meta, Mitglieder und Chat-Eintrag restlos ab.
//
// Läuft als:  npm run test:group-device-sync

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

// Gefahren wird über die ECHTE öffentliche Schnittstelle des Daten-Verteilers:
// `buildFullState()` ist, was dieses Gerät hinausgibt, `applySyncState()` der
// Empfangs-Weg eines fremden (= eigenen) Standes. Der Verteiler selbst wird nicht
// gestartet (er zöge Netz + Identität nach) — geprüft wird die Naht dazwischen,
// und genau die fehlte: der Topf `group` gab es gar nicht.
const {
  createGroup, saveGroupMeta, addGroupMember, removeGroupMember, leaveGroup,
  loadGroupMembers, loadGroupMeta, initGroupSync,
} = await import("../src/app/lib/menschen-group-members.ts");
const { loadPersistedChats, savePersistedChat } = await import("../src/app/lib/chats.ts");
const syncEngine = await import("../src/app/lib/sync-engine.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

// 1730t: Der Abgleich fragt seitdem, ob dieses Gerät eine ihm unbekannte Gruppe
// aufnehmen darf (`mayJoinGroup`) — ein Gerät ohne jede Stufe steht vor der
// Mauer. Hier geht es um den Abgleich selbst: ein erwachsenes Konto.
store.set("aregoland_fsk", JSON.stringify({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" }));
initGroupSync();
const { buildFullState, applySyncState } = syncEngine;

/** Was dieses Gerät zu einer Gruppe hinausgibt (Topf `group` im Voll-Stand). */
const stateOf = (id) =>
  (buildFullState((pot) => pot === "group").pots.group ?? []).find((g) => g.id === id) ?? null;
/** Einen Stand von einem anderen EIGENEN Gerät hereinreichen. */
const receive = (group) =>
  applySyncState({ type: "sync_state", full: false, pots: { group: [group] }, ts: new Date().toISOString() }, "test");
/** Eine Lösch-Notiz von einem anderen eigenen Gerät hereinreichen. */
const receiveRemove = (id, atMs) =>
  applySyncState({ type: "sync_state", full: false, pots: {}, removes: { group: [{ id, at: atMs }] }, ts: new Date().toISOString() }, "test");

ok(Array.isArray(buildFullState((pot) => pot === "group").pots.group ?? []), "Topf `group` ist angemeldet");

// ── 1) Anlegen: der volle Stand steht im Topf ───────────────────────────────
const meta = await createGroup({
  name: "Test",
  owner: { deviceId: "ME", displayName: "Ich", role: "owner" },
  members: [{ deviceId: "B", displayName: "Ben" }],
});
savePersistedChat({ id: meta.id, name: "Test", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: meta.id });
const created = stateOf(meta.id);
ok(!!created, "angelegte Gruppe liegt im Topf");
ok(created?.members.length === 2, "Mitglieder reisen mit der Meta (ein Datensatz)");
ok(typeof created?.updatedAt === "string" && created.updatedAt.length > 0, "Stand trägt einen LWW-Anker");

// ── 2) Ändern stempelt neu ──────────────────────────────────────────────────
const before = stateOf(meta.id).updatedAt;
await new Promise((r) => setTimeout(r, 5));
addGroupMember(meta.id, { deviceId: "C", displayName: "Cem" });
ok(stateOf(meta.id).members.length === 3, "neues Mitglied im Stand");
ok(stateOf(meta.id).updatedAt > before, "Änderung stempelt den Anker neu");

// ── 3) Empfang auf dem ZWEITGERÄT: Meta + Mitglieder + Chat-Eintrag ─────────
const FROM_OTHER = {
  id: "group-zweitgeraet0011223344",
  name: "Vom Handy",
  createdAt: "2026-08-01T10:00:00.000Z",
  updatedAt: "2026-08-01T10:00:00.000Z",
  members: [
    { deviceId: "ME", displayName: "Ich", role: "owner" },
    { deviceId: "B", displayName: "Ben", role: "member" },
  ],
};
await receive(FROM_OTHER);
ok(!!loadGroupMeta(FROM_OTHER.id), "fremder (eigener) Stand wird übernommen");
ok(loadGroupMeta(FROM_OTHER.id)?.name === "Vom Handy", "Meta angelegt");
ok(loadGroupMembers(FROM_OTHER.id).length === 2, "Mitglieder angelegt");
const chat = loadPersistedChats().find((c) => c.id === FROM_OTHER.id);
ok(!!chat && chat.isGroup === true, "Chat-Eintrag angelegt — sonst steht die Gruppe in KEINER Liste");
ok(chat?.roomId === FROM_OTHER.id, "roomId = Gruppen-Id (Verlauf/Verbindung hängen daran)");

// ── 4) Kein Echo: der übernommene Stand behält seinen fremden Anker ─────────
ok(stateOf(FROM_OTHER.id)?.updatedAt === FROM_OTHER.updatedAt,
   "übernommener Stand wird NICHT neu gestempelt (sonst Endlos-Pingpong)");

// ── 5) LWW: ein älterer Stand ändert nichts ─────────────────────────────────
await receive({ ...FROM_OTHER, name: "Alt", updatedAt: "2026-07-01T10:00:00.000Z" });
ok(loadGroupMeta(FROM_OTHER.id)?.name === "Vom Handy", "älterer Stand ändert den Namen nicht (LWW)");
await receive({ ...FROM_OTHER, name: "Neu", updatedAt: "2026-08-02T10:00:00.000Z" });
ok(loadGroupMeta(FROM_OTHER.id)?.name === "Neu", "neuerer Stand zieht den Namen nach");

// ── 6) Lösch-Notiz baut restlos ab ──────────────────────────────────────────
await receiveRemove(FROM_OTHER.id, Date.parse("2026-08-03T10:00:00.000Z"));
ok(loadGroupMeta(FROM_OTHER.id) === null, "Lösch-Notiz greift: Meta weg");
ok(loadGroupMembers(FROM_OTHER.id).length === 0, "Mitglieder weg");
ok(!loadPersistedChats().some((c) => c.id === FROM_OTHER.id), "Chat-Eintrag weg");

// ── 7) Verlassen nimmt die Gruppe aus dem Topf ──────────────────────────────
removeGroupMember(meta.id, "C");
ok(stateOf(meta.id)?.members.length === 2, "Entfernen wirkt im Stand");
saveGroupMeta({ ...loadGroupMeta(meta.id), name: "Test 2" });
ok(stateOf(meta.id)?.name === "Test 2", "Umbenennen wirkt im Stand");
leaveGroup(meta.id);
ok(stateOf(meta.id) === null, "verlassene Gruppe ist aus dem Topf raus");

console.log(`\n${fail === 0 ? "OK" : "ROT"} — ${pass} gruen, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
