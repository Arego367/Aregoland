// Aufgabe 901 — Chat-Rückholung: Zustimmung, Übertragung, gemeinsame Termine.
//
// Geprüft wird das ECHTE Modul (`history-restore.ts` + `calendar-resync.ts`)
// über einen localStorage-Shim — kein Transport, kein React. Die Fragen, um die
// es geht:
//
//  1. Fragt ein FREMDER, entsteht gar keine Frage (Kanal-Bindung).
//  2. Nichts tun IST das Nein: ohne ausdrückliches „Ja" wird nichts erteilt.
//  3. Ein „Nein" schickt nichts zurück und hält denselben Chat danach still.
//  4. Ein „Ja" gibt NUR geschriebene Nachrichten dieses einen Chats heraus —
//     keine Medien, keine Anruf-Zeilen, nichts aus anderen Chats.
//  5. Ungefragt hereingereichter Verlauf wird NICHT übernommen (sonst könnte
//     ein Kontakt Sätze erfinden, die drüben als „von mir" stehen).
//  6. Beim Übernehmen werden die SEITEN GEDREHT und der Block kommt VOR den
//     Verlauf, der inzwischen entstanden ist.
//  7. Ein Abbruch mittendrin hinterlässt NICHTS Halbes — und der zweite Anlauf
//     dupliziert nicht.
//  8. Gemeinsame Termine: nur was den Fragenden betrifft, nur ab heute.
//
// Lauf:  npx tsx tests/history-restore.smoke.mjs

// localStorage-Shim, der sich beim AUFZÄHLEN wie das echte verhält: der Browser
// legt die Schlüssel als aufzählbare Eigenschaften ab, `Object.keys(localStorage)`
// liefert also die gespeicherten Schlüssel (die App nutzt das an mehreren
// Stellen, u.a. beim Suchen wartender Aufträge). Ein Map-Shim mit Methoden-
// Objekt täte das NICHT — dort käme die Methodenliste zurück und die
// Schlüssel-Suche liefe still ins Leere. Darum: Werte direkt als aufzählbare
// Eigenschaften, die Methoden nicht-aufzählbar daneben.
const store = {};
const isValueKey = (k) => Object.getOwnPropertyDescriptor(store, k)?.enumerable === true;
Object.defineProperties(store, {
  getItem: { value: (k) => (isValueKey(k) ? store[k] : null) },
  setItem: { value: (k, v) => { Object.defineProperty(store, k, { value: String(v), enumerable: true, configurable: true, writable: true }); } },
  removeItem: { value: (k) => { if (isValueKey(k)) delete store[k]; } },
  clear: { value: () => { for (const k of Object.keys(store)) delete store[k]; } },
  key: { value: (i) => Object.keys(store)[i] ?? null },
  length: { get: () => Object.keys(store).length },
});
globalThis.localStorage = store;
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = false;
const expect = (label, actual, expected) => {
  if (actual !== expected) {
    console.error(`X ${label}\n  erwartet: ${expected}\n  bekommen: ${actual}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

// 3897a: card 5's event store and day frame run in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const {
  canAskForHistory,
  noteRestoreAsk,
  isRestoreAskOpen,
  noteIncomingRestoreRequest,
  getIncomingRestoreRequest,
  acceptRestoreRequest,
  declineRestoreRequest,
  loadRestoreGrant,
  buildRestorePackets,
  stageRestorePacket,
  clearRestoreStateForRoom,
} = await import("../src/app/lib/history-restore.ts");

const {
  buildCalendarResync,
  loadCalendarResync,
  sendCalendarResyncPackets,
} = await import("../src/app/lib/calendar-resync.ts");

// ── Aufbau ───────────────────────────────────────────────────────────────────

const ME = "aa".repeat(16);
const ANNA = "bb".repeat(16);
const FREMD = "cc".repeat(16);
const ROOM = [ME, ANNA].sort().join(":");
const ANDERER_ROOM = [ME, FREMD].sort().join(":");

const msg = (id, sender, text, extra = {}) => ({
  id, text, sender, timestamp: "10:0" + (id.length % 10), status: "sent", type: "text", ...extra,
});

function reset() {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Ich" }));
  localStorage.setItem("aregoland_contacts", JSON.stringify([
    { deviceId: ANNA, displayName: "Anna", addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
}

// Verlauf, wie ihn ANNA hat: ihre Nachrichten sind bei ihr 'me'.
function annaHistory() {
  return [
    msg("m1", "me", "Hallo!"),
    msg("m2", "them", "Hi Anna"),
    msg("m3", "me", "Foto:", { type: "image", mediaId: "med-1" }),
    msg("m4", "them", "Schön!"),
    { id: "m5", text: "", sender: "me", timestamp: "10:05", status: "sent", type: "call", callDirection: "outgoing", callMediaType: "audio", callDurationSeconds: 12 },
    msg("m6", "me", "Bis morgen"),
  ];
}

// ── 1 + 2 + 4: Frage, Zustimmung, Umfang ────────────────────────────────────

reset();
localStorage.setItem("aregoland_msg_" + ROOM, JSON.stringify(annaHistory()));
localStorage.setItem("aregoland_msg_" + ANDERER_ROOM, JSON.stringify([msg("x1", "me", "geheim")]));

expect(
  "Fremder ohne Kontakt-Bindung erzeugt gar keine Frage",
  noteIncomingRestoreRequest({ requestId: "r0", canonicalRoomId: ANDERER_ROOM, transportRoomId: ANDERER_ROOM, fromDeviceId: FREMD }),
  false,
);

expect(
  "Bekannter Kontakt mit gemeinsamem Verlauf stellt die Frage",
  noteIncomingRestoreRequest({ requestId: "r1", canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: ANNA, fromName: "Anna" }),
  true,
);
expect("Frage steht im richtigen Chat", getIncomingRestoreRequest(ROOM)?.requestId, "r1");
expect("Nichts tun = nichts erteilt", loadRestoreGrant(ROOM), null);

const granted = acceptRestoreRequest(ROOM);
expect("Ja erteilt genau diese Anfrage", granted?.grant.requestId, "r1");
// 4349b: the yes is laid into the travelling pot by the delivery door (the
// hook's `deliverRestore`), not by `acceptRestoreRequest` — laid here as the door does.
expect("das Ja selbst legt noch nichts ab (die Tür tut es)", loadRestoreGrant(ROOM), null);
const { addRestoreGrantPending } = await import("../src/app/lib/chat-signals.ts");
expect("die Tür legt das Ja in den Topf", addRestoreGrantPending(ROOM, { requestId: granted.grant.requestId, grantedAt: granted.grant.grantedAt }), true);
expect("Ja liegt als Auftrag bereit", loadRestoreGrant(ROOM)?.requestId, "r1");
expect("Frage ist nach dem Ja weg", getIncomingRestoreRequest(ROOM), null);

const packets = buildRestorePackets(ROOM);
const flat = packets.flat();
expect("Nur geschriebene Nachrichten reisen (Bild + Anruf bleiben)", flat.length, 4);
expect("kein Medium dabei", flat.some((m) => m.mediaId || m.type === "image"), false);
expect("keine Anruf-Zeile dabei", flat.some((m) => m.type === "call"), false);
expect("Reihenfolge bleibt chronologisch", flat.map((m) => m.id).join(","), "m1,m2,m4,m6");
expect("nichts aus einem anderen Chat", flat.some((m) => m.id === "x1"), false);

// Beim Gebenden GELÖSCHTES bleibt gelöscht: gesendet wird ausschließlich der
// heutige Stand seines Verlaufs — eine Rückholung darf nichts wiederbeleben,
// was jemand bewusst entfernt hat.
localStorage.setItem(
  "aregoland_msg_" + ROOM,
  JSON.stringify(annaHistory().filter((m) => m.id !== "m4")),
);
expect(
  "beim Gebenden Gelöschtes reist nicht mit",
  buildRestorePackets(ROOM).flat().map((m) => m.id).join(","),
  "m1,m2,m6",
);
localStorage.setItem("aregoland_msg_" + ROOM, JSON.stringify(annaHistory()));

// ── 3: Nein ist still und hält den Chat danach ruhig ────────────────────────

reset();
localStorage.setItem("aregoland_msg_" + ROOM, JSON.stringify(annaHistory()));
noteIncomingRestoreRequest({ requestId: "r2", canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: ANNA });
declineRestoreRequest(ROOM);
expect("Nein: Frage weg", getIncomingRestoreRequest(ROOM), null);
expect("Nein: nichts geht zurück", loadRestoreGrant(ROOM), null);
expect(
  "Nein: erneute Anfrage prallt in der Ruhezeit ab",
  noteIncomingRestoreRequest({ requestId: "r3", canonicalRoomId: ROOM, transportRoomId: ROOM, fromDeviceId: ANNA }),
  false,
);

// ── 5: ungefragt hereingereichter Verlauf wird nicht übernommen ─────────────

reset();
expect("ohne eigene Anfrage ist kein Fenster offen", isRestoreAskOpen(ROOM), false);

// ── 6 + 7: Seitenwechsel, Block-Reihenfolge, Abbruch, Entdopplung ───────────

reset();
expect("leerer Chat darf fragen", canAskForHistory(ROOM), true);
const ask = noteRestoreAsk(ROOM, ROOM);
expect("nach dem Absenden ist das Antwort-Fenster offen", isRestoreAskOpen(ROOM, ask.requestId), true);
expect("fremde Anfrage-Nummer passt nicht ins Fenster", isRestoreAskOpen(ROOM, "andere"), false);

// Die Antwort kommt oft erst am nächsten Tag: der Gefragte sieht die Frage erst,
// wenn er den Chat öffnet. Ein kurzes Fenster würde genau den Normalfall
// wegwerfen — der Fragende stünde ohne Erklärung wieder vor einem leeren Chat.
const askKey = "aregoland_history_restore_ask_" + ROOM;
const stored = JSON.parse(localStorage.getItem(askKey));
const setAskedAt = (msAgo) =>
  localStorage.setItem(askKey, JSON.stringify({ ...stored, askedAt: Date.now() - msAgo }));
setAskedAt(20 * 60 * 60 * 1000);
expect("Antwort am nächsten Tag wird noch angenommen", isRestoreAskOpen(ROOM, ask.requestId), true);
setAskedAt(8 * 24 * 60 * 60 * 1000);
expect("uralte Anfrage ist zu", isRestoreAskOpen(ROOM, ask.requestId), false);
localStorage.setItem(askKey, JSON.stringify(stored));

// Zwischen Frage und Antwort trifft eine frische Nachricht ein.
localStorage.setItem("aregoland_msg_" + ROOM, JSON.stringify([msg("neu", "them", "Bin wieder da")]));

// Erst NUR Paket 1 von 2 (Abbruch mittendrin).
const p0 = [msg("m1", "me", "Hallo!"), msg("m2", "them", "Hi Anna")];
const p1 = [msg("m4", "them", "Schön!"), msg("m6", "me", "Bis morgen")];
expect("halbe Sendung schreibt nichts", stageRestorePacket({ canonicalRoomId: ROOM, requestId: ask.requestId, idx: 0, total: 2, messages: p0 }), 0);
expect(
  "nach dem Abbruch steht der Chat unverändert",
  JSON.parse(localStorage.getItem("aregoland_msg_" + ROOM)).map((m) => m.id).join(","),
  "neu",
);

// Zweiter Anlauf: der Gebende schickt ALLES noch einmal.
stageRestorePacket({ canonicalRoomId: ROOM, requestId: ask.requestId, idx: 0, total: 2, messages: p0 });
const added = stageRestorePacket({ canonicalRoomId: ROOM, requestId: ask.requestId, idx: 1, total: 2, messages: p1 });
expect("vollständige Sendung wird als Block übernommen", added, 4);

const restored = JSON.parse(localStorage.getItem("aregoland_msg_" + ROOM));
expect("kein Doppel nach dem zweiten Anlauf", restored.length, 5);
expect("zurückgeholtes steht VOR dem Neuen", restored.map((m) => m.id).join(","), "m1,m2,m4,m6,neu");
expect("Seitenwechsel: ihr 'me' ist bei mir 'them'", restored.find((m) => m.id === "m1").sender, "them");
expect("Seitenwechsel: ihr 'them' ist bei mir 'me'", restored.find((m) => m.id === "m2").sender, "me");
expect("Fenster ist nach der Übernahme zu", isRestoreAskOpen(ROOM), false);
expect("gefüllter Chat fragt nicht mehr", canAskForHistory(ROOM), false);

clearRestoreStateForRoom(ROOM);

// ── 8: gemeinsame Termine ───────────────────────────────────────────────────

reset();
const iso = (offsetDays) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

localStorage.setItem("aregoland_calendar_events", JSON.stringify([
  { id: "e-mit-anna", title: "Kino", date: iso(3), startTime: "20:00", duration: "2h", reminder: "none", color: "blue",
    organizerDeviceId: ME, invitees: [{ deviceId: ANNA, displayName: "Anna", status: "accepted" }] },
  { id: "e-privat", title: "Arzt", date: iso(4), startTime: "09:00", duration: "1h", reminder: "none", color: "blue",
    organizerDeviceId: ME },
  { id: "e-fremd", title: "Team", date: iso(5), startTime: "09:00", duration: "1h", reminder: "none", color: "blue",
    organizerDeviceId: ME, invitees: [{ deviceId: FREMD, displayName: "Carl", status: "pending" }] },
  { id: "e-alt", title: "Vergangen", date: iso(-3), startTime: "09:00", duration: "1h", reminder: "none", color: "blue",
    organizerDeviceId: ME, invitees: [{ deviceId: ANNA, displayName: "Anna", status: "accepted" }] },
]));
localStorage.setItem("aregoland_calendar_invitations", JSON.stringify([
  { eventId: "e-von-anna", title: "Grillen", date: iso(6), startTime: "18:00", duration: "2h",
    organizerDeviceId: ANNA, organizerName: "Anna", myStatus: "accepted", receivedAt: "2026-01-01T00:00:00.000Z" },
  { eventId: "e-von-carl", title: "Fremd", date: iso(6), startTime: "18:00", duration: "2h",
    organizerDeviceId: FREMD, organizerName: "Carl", myStatus: "pending", receivedAt: "2026-01-01T00:00:00.000Z" },
]));

const resync = buildCalendarResync({ peerId: ANNA, myDeviceId: ME, myName: "Ich" });
expect("nur der gemeinsame Termin geht zurück", resync.invites.map((i) => i.eventId).join(","), "e-mit-anna");
expect("privater Termin bleibt hier", resync.invites.some((i) => i.eventId === "e-privat"), false);
expect("Termin mit Dritten bleibt hier", resync.invites.some((i) => i.eventId === "e-fremd"), false);
expect("vergangener Termin bleibt hier", resync.invites.some((i) => i.eventId === "e-alt"), false);
expect("ihr eigener Termin geht ihr zurück", resync.own.map((o) => o.eventId).join(","), "e-von-anna");
expect("Zu-/Absage reist mit", resync.own[0]?.myStatus, "accepted");

// Privacy-Shield: nicht auf der Whitelist → nur Zeitblock, kein Titel.
localStorage.setItem("aregoland_calendar_events", JSON.stringify([
  { id: "e-shield", title: "Geheim", date: iso(2), startTime: "12:00", duration: "1h", reminder: "none", color: "blue",
    organizerDeviceId: ME, shielded: true, shieldedRecipients: [],
    invitees: [{ deviceId: ANNA, displayName: "Anna", status: "pending" }] },
]));
const shielded = buildCalendarResync({ peerId: ANNA, myDeviceId: ME, myName: "Ich" });
expect("Privacy-Shield hält beim Zurückholen", shielded.invites[0]?.blocked, true);
expect("Privacy-Shield gibt keinen Titel preis", shielded.invites[0]?.title, "");

// ── 9: die Termin-Antwort darf nicht still verloren gehen ───────────────────
//
// Die Anfrage kommt inhaltsfrei auch über eine noch UNGEPRÜFTE Leitung herein,
// das Senden der Termine ist aber fail-closed geriegelt. Blockt der Riegel im
// falschen Moment, muss der Auftrag LIEGENBLEIBEN — der Fragende holt es nicht
// nach: er darf nur fragen, solange sein Verlauf leer ist, und der füllt sich
// gerade durch die Rückholung.

localStorage.setItem("aregoland_calendar_events", JSON.stringify([
  { id: "e1", title: "Kino", date: iso(3), startTime: "20:00", duration: "2h", reminder: "none", color: "blue",
    organizerDeviceId: ME, invitees: [{ deviceId: ANNA, displayName: "Anna", status: "accepted" }] },
]));
localStorage.setItem("aregoland_calendar_invitations", JSON.stringify([]));

// 4349c: the order lies in the travelling pot (`chat-signals.ts`, queue
// `resync`) and the queue run clears it; the packets are built fresh from
// this device's calendar for each run (`sendCalendarResyncPackets`).
const { addCalendarResyncPending } = await import("../src/app/lib/chat-signals.ts");
const lay = (requestId, createdAt = Date.now()) => addCalendarResyncPending(ROOM, { requestId, createdAt });
const deliver = (send) =>
  sendCalendarResyncPackets({ requestId: "r-cal-1", peerId: ANNA, myDeviceId: ME, myName: "Ich", send });

expect("der Auftrag liegt im Topf", lay("r-cal-1"), true);
expect("Auftrag liegt bereit", loadCalendarResync(ROOM)?.requestId, "r-cal-1");

// Riegel zu: nichts geht raus — der Auftrag ist der Schlange, er bleibt.
let versuche = 0;
expect("Riegel zu → nichts raus", await deliver(async () => { versuche++; return false; }), "kept");
expect("… und wurde wirklich versucht", versuche, 1);
expect("… der Auftrag liegt noch", loadCalendarResync(ROOM)?.requestId, "r-cal-1");

// Leitung steht: jetzt geht alles raus.
const raus = [];
expect("Leitung offen → ausgeliefert", await deliver(async (p) => { raus.push(p); return true; }), "done");
expect("… mit dem gemeinsamen Termin", raus.flatMap((p) => p.invites).map((i) => i.eventId).join(","), "e1");
expect("… unter der Anfrage-Nummer", raus.every((p) => p.requestId === "r-cal-1"), true);

// Abgelaufener Auftrag räumt sich selbst weg (sonst zöge er ewig Verbindungen hoch).
lay("r-cal-alt", Date.now() - 8 * 24 * 60 * 60 * 1000);
expect("uralter Auftrag räumt sich weg", loadCalendarResync(ROOM), null);

// Nichts Gemeinsames zu geben → nichts geht hinaus (die Schlange räumt dann).
localStorage.setItem("aregoland_calendar_events", JSON.stringify([]));
expect("nichts zu geben → nichts", await deliver(async () => true), "nothing");

process.exit(failed ? 1 : 0);
