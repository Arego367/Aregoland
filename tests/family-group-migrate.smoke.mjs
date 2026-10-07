// Smoke für den Familien-Rückbau (family-group-migrate.ts, Aras 1039b).
//
// Es gibt keine automatisch gebildete Familien-Gruppe mehr. Was schon
// geschrieben wurde, MUSS aber stehen bleiben: jede bestehende Familie wird zur
// NORMALEN Gruppe und behält dabei ihre Kennung (`fg-…`) — daran hängen
// Chat-Verlauf, Momente und alle gruppen-gebundenen Inhalte.
//
// Abgesichert:
//   • Die materialisierte Familien-Karte verliert ihre System-Marke (danach sind
//     Umbenennen/Mitglieder/Verlassen in der Oberfläche offen) — Mitglieder,
//     Name und Verlauf bleiben unangetastet.
//   • Ein Familien-Datensatz OHNE Karte (Gerät, das den Kreis nie geöffnet
//     hatte) wird als normale Gruppe angelegt: Chat + Meta + Mitglieder, Name
//     aus dem Ersteller. Rollen: Ersteller=owner, alle anderen=member — die
//     frühere Zwischenrolle für Verwalter (`admin`) fiel mit 1380 weg, und eine
//     Rolle, die man nirgends vergeben kann, darf eine Wanderung nicht doch
//     noch verteilen.
//   • Eine Familie, in der ich NICHT Mitglied bin, wird nicht angelegt.
//   • Die Alt-Speicher fallen: Datensätze, Wartetopf, Sende-Warteschlangen und
//     eine offene Aufnahme-Frage (Zustimmungs-Gate) — sie gehören zu einer
//     Leitung, die es nicht mehr gibt.
//   • Einmalig (2950h): ein Merker hält den Lauf fest; der zweite Lauf ändert
//     nichts mehr, auch wenn der Alt-Speicher wieder auftaucht.
//   • Weg (2) fragt die Aufnahme-Regel (2950h): ein Konto, das einer
//     unbekannten Gruppe nicht allein beitreten darf, bekommt sie hier nicht.
//   • `fg-…` hängt weiter am normalen Gruppen-Pfad: `isGroupId` erkennt die Id
//     (Verbinden beim Öffnen + Sende-Fanout), `saveHistory`/`loadHistory` legen
//     den Verlauf ab — beides über die zentrale Raum-Kennungs-Weiche
//     (room-id.ts). Kennt sie nur `group-`, ist der Verlauf der migrierten
//     Gruppe LEISE weg (die Karte steht da, der Chat geht auf, nur bleibt nichts).
//   • `saveGroupMeta` markiert eine `fg-`-Gruppe NICHT mehr als System-Gruppe.
//
// Läuft als:  npm run test:family-group-migrate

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

// Ein erwachsenes, geprüftes Konto: `mayJoinGroup` sagt „self".
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" }));

const { migrateFamilyGroupsToNormalGroups } = await import("../src/app/lib/family-group-migrate.ts");
const { loadPersistedChats, savePersistedChat, saveHistory, loadHistory } = await import("../src/app/lib/chats.ts");
const {
  loadGroupMembers, saveGroupMembers, loadGroupMeta, saveGroupMeta, isGroupId,
} = await import("../src/app/lib/menschen-group-members.ts");
const { loadPendingShares } = await import("../src/app/lib/share-consent.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const resolve = (id) => ({ A: "Anna", B: "Ben", C: "Kai" }[id] ?? id);
const familyOf = (name) => `Familie von ${name}`;

// ── Ausgangslage: so lag es vor dem Rückbau ─────────────────────────────────
// (1) Familie MIT Karte — Verwalter A (Ersteller, = ich), Kind C. Die Karte
//     wurde vom Kreis-Screen materialisiert, samt Verlauf und System-Marke.
const WITH_CARD = "fg-aaaa0000111122223333";
// (2) Familie OHNE Karte — Ersteller B (der andere Verwalter), ich (A) Mitglied.
const NO_CARD = "fg-bbbb0000111122223333";
// (3) Familie, in der ich NICHT Mitglied bin (Alt-Rest eines anderen Kontos).
const FOREIGN = "fg-cccc0000111122223333";

localStorage.setItem("aregoland_family_groups", JSON.stringify({
  [WITH_CARD]: {
    id: WITH_CARD, creatorId: "A", name: "Unsere Familie", updatedAt: "2026-08-01T10:00:00.000Z",
    members: [{ deviceId: "A", role: "guardian" }, { deviceId: "C", role: "child" }],
  },
  [NO_CARD]: {
    id: NO_CARD, creatorId: "B", updatedAt: "2026-08-02T10:00:00.000Z",
    members: [{ deviceId: "B", role: "guardian" }, { deviceId: "A", role: "guardian" }, { deviceId: "C", role: "child" }],
  },
  [FOREIGN]: {
    id: FOREIGN, creatorId: "B", updatedAt: "2026-08-03T10:00:00.000Z",
    members: [{ deviceId: "B", role: "guardian" }],
  },
}));
// Die Projektion von (1), wie der Kreis-Screen sie geschrieben hat.
savePersistedChat({
  id: WITH_CARD, name: "Unsere Familie", avatarUrl: "", isGroup: true,
  lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: WITH_CARD,
});
saveGroupMeta({ id: WITH_CARD, name: "Unsere Familie", createdAt: "2026-07-01T00:00:00.000Z", system: { kind: "family" } });
saveGroupMembers(WITH_CARD, [
  { deviceId: "A", displayName: "Anna", role: "owner" },
  { deviceId: "C", displayName: "Kai", role: "member" },
]);
saveHistory(WITH_CARD, [{ id: "fg-m1", text: "Hallo Familie", sender: "me", timestamp: "12:00", status: "sent", type: "text" }]);
// Alt-Speicher der abgeschafften Leitung.
localStorage.setItem("aregoland_family_group_hold", JSON.stringify([
  { group: { id: "fg-dddd", creatorId: "B", members: [{ deviceId: "A", role: "guardian" }], updatedAt: "2026-08-01T10:00:00.000Z" }, senderDeviceId: "B", receivedAt: "2026-08-01T10:00:00.000Z" },
]));
localStorage.setItem("aregoland_family_group_pending_A:B", JSON.stringify([{ id: WITH_CARD }]));
localStorage.setItem("aregoland_pending_shares", JSON.stringify([
  { id: "family_group:fg-dddd", kind: "family_group", objectId: "fg-dddd", fromDeviceId: "B", fromName: "Ben", title: "", payload: {}, at: "2026-08-01T10:00:00.000Z" },
  { id: "poll:p1", kind: "poll", objectId: "p1", fromDeviceId: "B", fromName: "Ben", title: "Umfrage", payload: {}, at: "2026-08-01T10:00:00.000Z" },
]));

// ── Rückbau ─────────────────────────────────────────────────────────────────
ok(migrateFamilyGroupsToNormalGroups("A", resolve, "Anna", familyOf) === true, "Rückbau meldet eine Umstellung");

// (1) Karte bleibt, System-Marke fällt.
ok(loadGroupMeta(WITH_CARD)?.system === undefined, "System-Marke der Familien-Karte ist weg");
ok(loadGroupMeta(WITH_CARD)?.name === "Unsere Familie", "Gruppen-Name bleibt");
ok(loadGroupMeta(WITH_CARD)?.createdAt === "2026-07-01T00:00:00.000Z", "Anlege-Datum bleibt");
ok(loadGroupMembers(WITH_CARD).length === 2, "Mitglieder bleiben unangetastet");
ok(loadHistory(WITH_CARD).some((m) => m.id === "fg-m1"), "Chat-Verlauf bleibt erhalten");
ok(loadPersistedChats().some((c) => c.id === WITH_CARD && c.isGroup === true), "Gruppen-Chat bleibt in der Liste");

// (2) Datensatz ohne Karte wird zur normalen Gruppe.
const noCardChat = loadPersistedChats().find((c) => c.id === NO_CARD);
ok(!!noCardChat && noCardChat.isGroup === true, "Familie ohne Karte wird als Gruppe angelegt");
ok(noCardChat?.roomId === NO_CARD, "roomId = Gruppen-Id (Verlauf hängt daran)");
ok(noCardChat?.name === "Familie von Ben", "Karten-Name aus dem Ersteller");
ok(loadGroupMeta(NO_CARD)?.system === undefined, "neu angelegte Gruppe ist KEINE System-Gruppe");
const m2 = loadGroupMembers(NO_CARD);
ok(m2.length === 3, "3 Mitglieder übernommen");
ok(m2.find((m) => m.deviceId === "B")?.role === "owner", "Ersteller B = owner");
ok(m2.find((m) => m.deviceId === "A")?.role === "member", "Verwalter A = member (die Rolle `admin` gibt es seit 1380 nicht mehr)");
ok(m2.find((m) => m.deviceId === "A")?.displayName === "Anna", "eigener Name aus ownName");
ok(m2.find((m) => m.deviceId === "C")?.role === "member", "Kind C = member");
ok(m2.find((m) => m.deviceId === "C")?.displayName === "Kai", "fremder Name via resolveName");

// (3) Fremde Familie bleibt draußen.
ok(!loadPersistedChats().some((c) => c.id === FOREIGN), "Familie ohne eigene Mitgliedschaft wird nicht angelegt");
ok(loadGroupMeta(FOREIGN) === null, "… und bekommt auch keine Meta");

// Alt-Speicher weg.
ok(localStorage.getItem("aregoland_family_groups") === null, "Familien-Datensätze entfernt");
ok(localStorage.getItem("aregoland_family_group_hold") === null, "Wartetopf entfernt");
ok(localStorage.getItem("aregoland_family_group_pending_A:B") === null, "Sende-Warteschlange entfernt");
const shares = loadPendingShares();
ok(!shares.some((s) => s.kind === "family_group"), "offene Familien-Aufnahme-Frage entfernt");
ok(shares.some((s) => s.id === "poll:p1"), "andere offene Fragen bleiben");

// Gruppen-Pfad: die Kennung bleibt ein Gruppen-Raum, sonst wäre der Verlauf
// nach dem Umstieg leise unerreichbar.
ok(isGroupId(WITH_CARD) === true, "isGroupId erkennt fg-… weiter als Gruppen-Raum");
saveHistory(NO_CARD, [{ id: "fg-m2", text: "Neu", sender: "me", timestamp: "12:01", status: "sent", type: "text" }]);
ok(loadHistory(NO_CARD).some((m) => m.id === "fg-m2"), "Verlauf einer fg-Gruppe wird abgelegt und geladen");

// Keine System-Marke mehr aus dem Präfix: eine per Empfangs-Bootstrap angelegte
// fg-Gruppe ist eine ganz normale Gruppe (früher erzwang saveGroupMeta hier
// `system.kind:"family"` und sperrte damit Mitglieder/Name/Verlassen).
saveGroupMeta({ id: "fg-bootstrap112233445566aa", name: "Gruppe X", createdAt: "2026-01-01T00:00:00.000Z" });
ok(loadGroupMeta("fg-bootstrap112233445566aa")?.system === undefined, "saveGroupMeta erzwingt keine Familien-Markierung mehr");

// Idempotent: nichts mehr zu tun.
ok(migrateFamilyGroupsToNormalGroups("A", resolve, "Anna", familyOf) === false, "zweiter Lauf ändert nichts");
ok(loadGroupMembers(WITH_CARD).length === 2, "… und lässt die Mitglieder in Ruhe");
ok(localStorage.getItem("aregoland_family_groups_migrated_v1") !== null, "Einmal-Merker ist gesetzt");

// Einmalig: taucht der Alt-Speicher nach dem Merker wieder auf, legt der Lauf
// nichts mehr an.
const LATE = "fg-eeee0000111122223333";
const legacyLate = JSON.stringify({
  [LATE]: { id: LATE, creatorId: "B", updatedAt: "2026-08-04T10:00:00.000Z",
    members: [{ deviceId: "B", role: "guardian" }, { deviceId: "A", role: "guardian" }] },
});
localStorage.setItem("aregoland_family_groups", legacyLate);
ok(migrateFamilyGroupsToNormalGroups("A", resolve, "Anna", familyOf) === false, "nach dem Merker läuft nichts mehr");
ok(loadGroupMeta(LATE) === null, "… und legt keine Gruppe an");

// Aufnahme-Regel: ein ungeprüftes Konto (`groupAdmission()` = none) bekommt
// eine unbekannte Gruppe auch aus dem Alt-Speicher nicht.
localStorage.removeItem("aregoland_family_groups_migrated_v1");
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 18, verified: false }));
migrateFamilyGroupsToNormalGroups("A", resolve, "Anna", familyOf);
ok(loadGroupMeta(LATE) === null, "ohne Aufnahme-Recht keine Meta");
ok(!loadPersistedChats().some((c) => c.id === LATE), "… und keine Karte");
ok(loadGroupMembers(LATE).length === 0, "… und keine Mitglieder");
// … aber der Datensatz geht dabei nicht verloren: er bleibt im Alt-Speicher,
// der Merker bleibt offen, und mit dem Aufnahme-Recht entsteht die Gruppe beim
// nächsten Start doch noch.
ok(localStorage.getItem("aregoland_family_groups")?.includes(LATE) === true, "zurückgestellter Datensatz bleibt liegen");
ok(localStorage.getItem("aregoland_family_groups_migrated_v1") === null, "… und der Merker bleibt offen");
localStorage.setItem("aregoland_fsk", JSON.stringify({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" }));
ok(migrateFamilyGroupsToNormalGroups("A", resolve, "Anna", familyOf) === true, "mit Aufnahme-Recht holt der nächste Lauf ihn nach");
ok(loadGroupMeta(LATE) !== null && loadPersistedChats().some((c) => c.id === LATE), "… die Gruppe steht jetzt da");
ok(localStorage.getItem("aregoland_family_groups") === null, "… der Alt-Speicher ist leer");
ok(localStorage.getItem("aregoland_family_groups_migrated_v1") !== null, "… und erst jetzt ist der Merker gesetzt");

console.log(`\n${fail === 0 ? "OK" : "ROT"} — ${pass} gruen, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
