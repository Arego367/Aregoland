// Smoke for "remove group" (src/app/lib/group-teardown.ts, 11.26).
//
// The finding behind it (support #111): a group could not be removed in the
// circle, and the only way (group profile → "leave group") cleared only the
// master data. Moments, pinboard, polls, costs, budget, who-brings-what, area
// switches, chat history and everything waiting stayed behind — invisible, but
// there (R6).
//
// Held:
//   • purgeGroupContentLocal clears EVERY per-group pot, including the waiting
//     packets in the line outboxes.
//   • A SECOND group stays untouched (no clear-cut).
//   • removeGroupForMe calls the fanout callback BEFORE it clears.
//   • The master data (meta + members + chat entry) are gone afterwards.
//   • (2373c) A waiting group chat message in the pair room with a member is
//     gone after leaving; the other group's and the 1:1 message stay.
//
// Runs as:  npm run test:group-teardown

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
// Kein indexedDB: der Anhang-Griff fängt das ab (die Bytes bleiben dann liegen)
// — genau der dokumentierte Pfad, der Rest der Räumung darf nicht daran hängen.

const { purgeGroupContentLocal, removeGroupForMe } = await import("../src/app/lib/group-teardown.ts");
const { loadGroupMeta, loadGroupMembers, saveGroupMeta, saveGroupMembers, initGroupSync } = await import("../src/app/lib/menschen-group-members.ts");
const { groupRemovedByMe, readmitGroup } = await import("../src/app/lib/group-removal.ts");
const { loadPersistedChats, savePersistedChat, loadHistory, saveHistory } = await import("../src/app/lib/chats.ts");
const { loadPinboardEntries, loadPinboardPending } = await import("../src/app/lib/pinboard.ts");
const { loadPolls, loadPollPending } = await import("../src/app/lib/poll.ts");
const { loadBringLists, loadBringPending } = await import("../src/app/lib/bring-list.ts");
const { loadExpenses, loadSettlements, loadCostPending } = await import("../src/app/lib/cost-split.ts");
const { listBudgetConfigs, loadBudgetPending } = await import("../src/app/lib/group-budget.ts");
const { enabledGroupAreas, hiddenGroupAreas, loadGroupAreasPending } = await import("../src/app/lib/group-areas.ts");
const { loadMoments } = await import("../src/app/lib/moments.ts");
const { loadTimetablePlans, loadTimetablePending } = await import("../src/app/lib/group-timetable.ts");
const { initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");
const { getGroupSettings, setGroupSettings } = await import("../src/app/lib/menschen-groups.ts");
const { isChatMuted, setChatMuted } = await import("../src/app/lib/chat-mute.ts");
const { readDraft, writeDraft } = await import("../src/app/lib/drafts.ts");
const { loadCallLog } = await import("../src/app/lib/calls.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

// Die Bereichs-Toepfe anmelden (1655): seit dort raeumt jeder Bereich mit einer
// Loesch-Notiz an die EIGENEN Geraete. Ohne Anmeldung ist die Notiz ein No-op,
// und der Verteiler schreibt das laut auf stderr — ein gruener Lauf saehe dann
// aus wie ein kaputter. Geprueft wird die Notiz selbst in
// `group-area-sync.smoke.mjs`; hier geht es weiter um die Raeumung.
initGroupAreaContentSync();

// Echte Gruppen-Kennungen: der Verlauf wird nur für erkannte Raum-Sorten
// geschrieben (`isStorableRoom`, Präfix `group-`).
const G = "group-weg";    // die Gruppe, die entfernt wird
const K = "group-bleibt"; // eine zweite Gruppe — sie muss unangetastet bleiben
const ROOM = "room-mit-mitglied"; // Pair-Room zu einem Mitglied (Outboxen)
const now = "2026-08-18T10:00:00.000Z";

/** Beide Gruppen mit dem gleichen Satz an Inhalten befüllen. */
function seed(gid) {
  saveGroupMeta({ id: gid, name: gid, createdAt: now });
  saveGroupMembers(gid, [{ deviceId: "me", displayName: "Ich", role: "owner" }, { deviceId: "du", displayName: "Du" }]);
  savePersistedChat({ id: gid, name: gid, avatarUrl: "", isGroup: true, lastMessage: "hi", roomId: gid, time: "10:00", sortKey: 1, unreadCount: 0 });
  saveHistory(gid, [{ id: `m-${gid}`, text: "hallo", sender: "me", timestamp: now, isOwn: true }]);

  // Inhalts-Töpfe direkt in den Speicher — die Schreib-Wege haben Absender- und
  // Mitglieds-Prüfungen, die hier nichts prüfen sollen.
  const put = (key, arr) => {
    const cur = JSON.parse(localStorage.getItem(key) ?? "[]");
    localStorage.setItem(key, JSON.stringify([...cur, ...arr]));
  };
  put("aregoland_pinboard", [{ id: `pin-${gid}`, groupId: gid, authorDeviceId: "me", authorName: "Ich", text: "Zettel", order: 1, createdAt: now, updatedAt: now }]);
  put("aregoland_polls", [{ id: `poll-${gid}`, groupId: gid, question: "Wann?", options: [], votes: [], createdBy: "me", createdAt: now, updatedAt: now }]);
  put("aregoland_bring_lists", [{ id: `bring-${gid}`, groupId: gid, title: "Grillen", items: [], createdBy: "me", createdAt: now, updatedAt: now }]);
  put("aregoland_cost_expenses", [{ id: `exp-${gid}`, groupId: gid, note: "Pizza", amountCents: 900, payerDeviceId: "me", payerName: "Ich", participants: [], splitMode: "equal", createdBy: "me", createdAt: now, updatedAt: now }]);
  put("aregoland_cost_settlements", [{ id: `set-${gid}`, groupId: gid, fromDeviceId: "du", fromName: "Du", toDeviceId: "me", toName: "Ich", amountCents: 450, status: "claimed", createdBy: "du", createdAt: now, updatedAt: now }]);
  put("aregoland_budget_ledger", [{ id: `bud-${gid}`, groupId: gid, memberDeviceId: "me", kind: "expense", amountCents: 200, date: "2026-08-18", createdAt: now, updatedAt: now }]);
  put("aregoland_group_timetable", [{ id: `tt-${gid}`, groupId: gid, name: "4b", nameUpdatedAt: now, source: "own", alternating: false, settingsUpdatedAt: now, slots: [], lessons: [], createdBy: "me", createdAt: now }]);
  put("aregoland_moments", [{ id: `mom-${gid}`, groupId: gid, authorDeviceId: "me", authorName: "Ich", text: "Moment", recipients: [], createdAt: now, updatedAt: now }]);

  const configs = JSON.parse(localStorage.getItem("aregoland_budget_config") ?? "{}");
  configs[`${gid}:me`] = { groupId: gid, memberDeviceId: "me", limitCents: 5000, updatedAt: now, setBy: "me" };
  localStorage.setItem("aregoland_budget_config", JSON.stringify(configs));

  const areas = JSON.parse(localStorage.getItem("aregoland_group_area_config") ?? "{}");
  areas[gid] = { groupId: gid, enabled: ["pinboard", "costs"], updatedAt: now, setBy: "me" };
  localStorage.setItem("aregoland_group_area_config", JSON.stringify(areas));
  const hidden = JSON.parse(localStorage.getItem("aregoland_group_area_hidden") ?? "{}");
  hidden[gid] = ["moments"];
  localStorage.setItem("aregoland_group_area_hidden", JSON.stringify(hidden));

  setGroupSettings(gid, { hideCallButtons: true });
  setChatMuted(gid, true);
  writeDraft(`chat:${gid}`, "halb getippt");
  writeDraft(`kreis-pinboard:${gid}`, "halber Zettel");

  // Anruf-Log (contactId = die Gruppen-Kennung bei einem Gruppen-Anruf).
  const log = JSON.parse(localStorage.getItem("aregoland_call_log") ?? "[]");
  log.push({ id: `call-${gid}`, contactId: gid, contactName: gid, callType: "audio", direction: "outgoing", timestamp: 1, durationSeconds: 5 });
  localStorage.setItem("aregoland_call_log", JSON.stringify(log));

  // Wartende Pakete in der Leitung zu einem Mitglied — beide Gruppen im SELBEN
  // Room, damit der Filter beweisen muss, dass er nach Gruppe trennt.
  const push = (key, item) => {
    const cur = JSON.parse(localStorage.getItem(key) ?? "[]");
    localStorage.setItem(key, JSON.stringify([...cur, item]));
  };
  push(`aregoland_pinboard_pending_${ROOM}`, { id: `pin-${gid}`, groupId: gid, updatedAt: now });
  push(`aregoland_poll_pending_${ROOM}`, { id: `poll-${gid}`, groupId: gid, updatedAt: now });
  push(`aregoland_bring_pending_${ROOM}`, { id: `bring-${gid}`, groupId: gid, updatedAt: now });
  push(`aregoland_cost_pending_${ROOM}`, { kind: "expense", item: { id: `exp-${gid}`, groupId: gid } });
  push(`aregoland_budget_pending_${ROOM}`, { kind: "entry", item: { id: `bud-${gid}`, groupId: gid } });
  push(`aregoland_group_areas_pending_${ROOM}`, { groupId: gid, enabled: [], updatedAt: now, setBy: "me" });
  push(`aregoland_group_timetable_pending_${ROOM}`, { id: `tt-${gid}`, groupId: gid, nameUpdatedAt: now });
  push(`aregoland_moments_pending_${ROOM}`, { kind: "post", momentId: `mom-${gid}`, moment: { id: `mom-${gid}` } });
}

seed(G);
seed(K);

// Vorbedingung: alles da (sonst prüft der Test unten nichts).
ok(loadPinboardEntries(G).length === 1 && loadPolls(G).length === 1 && loadTimetablePlans(G).length === 1, "Aufbau: Inhalte der Gruppe liegen");
ok(loadGroupAreasPending(ROOM).length === 2, "Aufbau: beide Gruppen warten in derselben Leitung");

// ── 1. Aufruf-Reihenfolge: der Rückruf läuft VOR dem Räumen ─────────────────
//
// Gemessen wird hier NUR die Reihenfolge der Aufrufe — mit einem Rückruf, der
// synchron liest. Ob der ECHTE Fanout dabei wirklich Empfänger bekommt, sagt
// diese Zeile nicht: er liest hinter einem `await`, und genau daran ging der
// Austritt bis 1484 verloren, während diese Zeile grün blieb. Wer das wissen
// will, schaut in `tests/group-leave-fanout.smoke.mjs` — dort läuft der echte
// Versand mit.
let membersAtAnnounce = -1;
removeGroupForMe(G, () => { membersAtAnnounce = loadGroupMembers(G).length; });
ok(membersAtAnnounce === 2, "der Rückruf läuft, solange die Mitglieder-Liste noch steht");

// ── 2. Stammdaten weg ────────────────────────────────────────────────────────
ok(loadGroupMeta(G) === null, "Gruppen-Meta weg");
ok(loadGroupMembers(G).length === 0, "Mitglieder weg");
ok(!loadPersistedChats().some((c) => c.id === G), "Chat-Eintrag weg");
ok(loadHistory(G).length === 0, "Chat-Verlauf weg");

// ── 3. Inhalts-Töpfe weg ─────────────────────────────────────────────────────
ok(loadPinboardEntries(G).length === 0, "Pinnwand weg");
ok(loadPolls(G).length === 0, "Abstimmungen weg");
ok(loadBringLists(G).length === 0, "Wer-bringt-was weg");
ok(loadTimetablePlans(G).length === 0, "Stundenplan weg");
ok(loadExpenses(G).length === 0, "Kosten weg");
ok(loadSettlements(G).length === 0, "Ausgleiche weg");
ok(listBudgetConfigs(G).length === 0, "Budget-Konfiguration weg");
ok(!loadMoments().some((m) => m.groupId === G), "Momente weg");
ok(enabledGroupAreas(G).length === 0 && hiddenGroupAreas(G).length === 0, "Bereichs-Schalter weg");
ok(getGroupSettings(G).hideCallButtons === false, "Gruppen-Einstellung zurück auf Standard");
ok(!isChatMuted(G), "Stummschaltung weg");
ok(readDraft(`chat:${G}`) === "" && readDraft(`kreis-pinboard:${G}`) === "", "Entwürfe weg");
ok(!loadCallLog().some((e) => e.contactId === G), "Anruf-Einträge weg");

// ── 4. Wartende Pakete dieser Gruppe weg ─────────────────────────────────────
ok(!loadPinboardPending(ROOM).some((e) => e.groupId === G), "wartende Pinnwand weg");
ok(!loadPollPending(ROOM).some((p) => p.groupId === G), "wartende Abstimmung weg");
ok(!loadBringPending(ROOM).some((l) => l.groupId === G), "wartende Bring-Liste weg");
ok(!loadTimetablePending(ROOM).some((pl) => pl.groupId === G), "wartender Stundenplan weg");
ok(!loadCostPending(ROOM).some((p) => p.item?.groupId === G), "wartende Kosten weg");
ok(!loadBudgetPending(ROOM).some((p) => p.item?.groupId === G), "wartendes Budget weg");
ok(!loadGroupAreasPending(ROOM).some((c) => c.groupId === G), "wartender Bereichs-Stand weg");
const momPending = () => JSON.parse(localStorage.getItem(`aregoland_moments_pending_${ROOM}`) ?? "[]");
ok(!momPending().some((p) => p.momentId === `mom-${G}`), "wartender Moment weg");

// ── 5. Die zweite Gruppe ist unangetastet ────────────────────────────────────
ok(loadGroupMeta(K) !== null, "zweite Gruppe: Meta bleibt");
ok(loadPersistedChats().some((c) => c.id === K), "zweite Gruppe: Chat-Eintrag bleibt");
ok(loadPinboardEntries(K).length === 1, "zweite Gruppe: Pinnwand bleibt");
ok(loadPolls(K).length === 1, "zweite Gruppe: Abstimmung bleibt");
ok(loadBringLists(K).length === 1, "zweite Gruppe: Bring-Liste bleibt");
ok(loadTimetablePlans(K).length === 1, "zweite Gruppe: Stundenplan bleibt");
ok(loadExpenses(K).length === 1 && loadSettlements(K).length === 1, "zweite Gruppe: Kosten bleiben");
ok(listBudgetConfigs(K).length === 1, "zweite Gruppe: Budget bleibt");
ok(loadMoments().some((m) => m.groupId === K), "zweite Gruppe: Momente bleiben");
ok(enabledGroupAreas(K).length === 2 && hiddenGroupAreas(K).length === 1, "zweite Gruppe: Bereichs-Schalter bleiben");
ok(getGroupSettings(K).hideCallButtons === true, "zweite Gruppe: Einstellung bleibt");
ok(isChatMuted(K), "zweite Gruppe: Stummschaltung bleibt");
ok(readDraft(`chat:${K}`) === "halb getippt", "zweite Gruppe: Entwurf bleibt");
ok(loadCallLog().some((e) => e.contactId === K), "zweite Gruppe: Anruf-Eintrag bleibt");
ok(loadPinboardPending(ROOM).some((e) => e.groupId === K), "zweite Gruppe: Wartendes bleibt in der Leitung");
ok(loadHistory(K).length === 1, "zweite Gruppe: Chat-Verlauf bleibt");
ok(momPending().some((p) => p.momentId === `mom-${K}`), "zweite Gruppe: wartender Moment bleibt");

// ── 6. Ohne Fanout und ohne Stammdaten läuft die Räumung trotzdem ────────────
// Das ist der Weg auf dem ZWEITGERÄT: dort kommt nur die Lösch-Notiz an, die
// Stammdaten sind schon weg — die Inhalte müssen trotzdem fallen.
purgeGroupContentLocal(K);
ok(loadPinboardEntries(K).length === 0 && loadPolls(K).length === 0, "purgeGroupContentLocal räumt auch ohne Stammdaten");
ok(!loadPersistedChats().some((c) => c.id === K), "purgeGroupContentLocal nimmt den Chat-Eintrag mit");

// ── 7. Unbekannte/leere Kennung tut nichts ───────────────────────────────────
removeGroupForMe("");
purgeGroupContentLocal("group-gibt-es-nicht");
ok(true, "leere/unbekannte Kennung wirft nicht");

// ── 8. Die Entfernung bleibt ENTFERNT (1599) ─────────────────────────────────
// Aras: „Auf Handy habe ich Gruppe gelöscht aber am Windows PC ist es nicht
// angekommen." Die Zustellung war es nicht — die ist an zwei echten Geräten
// über alle drei Formen gemessen (Live, Delta, Voll-Stand) und heil. Was
// fehlte, war die DAUER: ein einziges Paket eines verbliebenen Mitglieds legte
// Meta, Mitglieder und Karte wieder an, und `syncUpsert` räumte dabei die
// Lösch-Notiz mit weg. Getroffen hat das genau EIN Gerät, weil der
// Mitglieder-Fanout je Person ein Gerät wählt — von aussen sieht das aus wie
// „auf dem PC nicht angekommen".
//
// Gefahren wird über die Schreib-Stellen selbst, nicht über den Hook: dort
// sitzt der Riegel (**S12**), und die drei Wege zurück (Meta, Mitglieder,
// Karte) sind genau die drei, die eine Gruppe sichtbar machen.
initGroupSync(); // ohne angemeldeten Topf entsteht gar keine Lösch-Notiz

const W = "group-1599entfernt0000000";
const wieder = () => {
  saveGroupMeta({ id: W, name: "Familie", createdAt: "2026-01-01T00:00:00.000Z" });
  saveGroupMembers(W, [{ deviceId: "ICH", displayName: "Ich", role: "owner" }]);
  savePersistedChat({ id: W, name: "Familie", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: W });
};
const steht = () => ({
  meta: loadGroupMeta(W) !== null,
  mitglieder: loadGroupMembers(W).length > 0,
  karte: loadPersistedChats().some((c) => c.id === W),
});

wieder();
const vorher = steht();
// Anker: ohne ihn wäre jede Abwesenheits-Prüfung darunter trivial wahr.
ok(vorher.meta && vorher.mitglieder && vorher.karte, "8: die Gruppe steht vor dem Entfernen");

removeGroupForMe(W);
ok(groupRemovedByMe(W), "8: die Lösch-Notiz steht — Anker für alles Folgende");

wieder(); // genau das, was der Empfangs-Weg bei einem Paket eines Mitglieds tut
const danach = steht();
ok(!danach.meta, "8: die Meta bleibt weg");
ok(!danach.mitglieder, "8: die Mitglieder bleiben weg — sonst stünde sie ohne Karte da");
ok(!danach.karte, "8: die Karte bleibt weg — sie allein zeigt die Gruppe im Kreis");

// Gegenprobe A — der Riegel greift NUR bei der entfernten Gruppe. Ohne sie
// wäre oben auch ein Riegel grün, der schlicht jede Gruppe abweist.
const F = "group-1599unbeteiligt0000";
saveGroupMeta({ id: F, name: "Andere", createdAt: "2026-01-01T00:00:00.000Z" });
saveGroupMembers(F, [{ deviceId: "ICH", displayName: "Ich", role: "owner" }]);
savePersistedChat({ id: F, name: "Andere", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: F });
ok(loadGroupMeta(F) !== null && loadGroupMembers(F).length > 0 && loadPersistedChats().some((c) => c.id === F),
   "8: eine Gruppe ohne Lösch-Notiz entsteht unverändert");

// Gegenprobe B — der Weg zurück. Eine echte Wieder-Aufnahme (Einladung, nach
// allen Rechte- und Stufen-Schranken) hebt die Notiz auf, und danach entsteht
// die Gruppe ganz normal. Ohne diese Prüfung wäre ein Riegel grün, der einen
// Menschen für 180 Tage aus seiner eigenen Gruppe aussperrt.
readmitGroup(W);
ok(!groupRemovedByMe(W), "8: die Wieder-Aufnahme hebt die Lösch-Notiz auf");
wieder();
const zurueck = steht();
ok(zurueck.meta && zurueck.mitglieder && zurueck.karte, "8: nach der Wieder-Aufnahme entsteht die Gruppe wieder");

// ── 9. The group chat outbox of the left group is cleared (2373c) ──────────
// A group chat message waits in the PAIR room with each member, under the
// member's device ID — not under the group ID. The sections above never seeded
// one, so `forgetGroupQueuesLocal` could drop its clearing unnoticed. Seeded
// here for two groups plus a 1:1 message to the same person; leaving one group
// must clear exactly its message.
{
  const { settle } = await import("./harness/source-reader.mjs");
  const { savePendingMessage } = await import("../src/app/lib/chats.ts");
  const { loadOrders, initDeliveryQueueSync } = await import("../src/app/lib/delivery-queue.ts");
  const { initSendingLedgerSync } = await import("../src/app/lib/sending-ledger.ts");
  initDeliveryQueueSync();
  initSendingLedgerSync();
  const ME = "a1a1a1a1a1a1a1a1a1a1a1a1";
  const THEM = "b1b1b1b1b1b1b1b1b1b1b1b1";
  const PAIR = [ME, THEM].sort().join(":");
  store.set("aregoland_identity", JSON.stringify({ deviceId: ME, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  const X = "group-2373-leave", Y = "group-2373-stay";
  for (const gid of [X, Y]) {
    saveGroupMeta({ id: gid, name: gid, createdAt: now });
    saveGroupMembers(gid, [{ deviceId: ME, displayName: "Me", role: "owner" }, { deviceId: THEM, displayName: "Them" }]);
    savePendingMessage(PAIR, `txt-${gid}`, "hello", gid);
  }
  savePendingMessage(PAIR, "txt-direct", "one to one");
  const waiting = (id) => loadOrders(THEM).some((o) => o.receipt === id);
  ok(waiting(`txt-${X}`) && waiting(`txt-${Y}`) && waiting("txt-direct"),
    "9: precondition — both group messages and the 1:1 message wait for the member");
  removeGroupForMe(X);
  await settle();
  ok(!waiting(`txt-${X}`), "9: leaving → the group chat message waiting for the member is gone");
  ok(waiting(`txt-${Y}`), "9: the other group's waiting message stays");
  ok(waiting("txt-direct"), "9: the 1:1 message to the same person stays");
}

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
