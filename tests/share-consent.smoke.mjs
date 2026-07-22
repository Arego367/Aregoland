// Smoke-Test für „Zustimmung beim Teilen" (src/app/lib/share-consent.ts, Aufgabe 864).
//
// Abgesichert (das einheitliche Empfangs-Gate):
//   • Neues Geteiltes eines Kontakts wird GEPARKT (held), erscheint nicht sofort.
//   • Re-Announce derselben Sache dedupt (1 Eintrag, kein zweiter „Neu"-Toast).
//   • Inkrementelle Features (Kosten/Pinnwand/Budget) SAMMELN ihre Einzel-Pakete
//     unter EINER Abfrage — beim Annehmen werden ALLE Posten angewendet (kein Verlust).
//   • Annehmen ruft den Feature-Apply und räumt die Abfrage weg.
//   • Ablehnen merkt sich die Ablehnung → Re-Announce wird still verworfen (dropped).
//   • Schon bekanntes Objekt (isKnown) = Update → sofort anwenden (apply), kein Parken.
//   • Vom EIGENEN Konto (Zweitgerät, am AUTHENTIFIZIERTEN Peer) → nie fragen (apply);
//     ein gefälschter fromDeviceId=eigene ID über einen fremden Kanal greift NICHT.
//   • Verwalter → eigenes Kind → sofort rein (apply), auch bei FSK 6; ein Fremder, der
//     die Verwalter-ID über seinen eigenen Kanal einträgt, löst den Bypass NICHT aus.
//   • Gesperrtes Kind (FSK unter 12) von einem NICHT-Verwalter → still verworfen (dropped).
//   • reconcile wendet ein inzwischen bekanntes geparktes Item an und räumt es dann ab.
//
// Läuft als:  npx tsx tests/share-consent.smoke.mjs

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

const {
  gateIncomingShare,
  registerShareHandler,
  acceptPendingShare,
  declinePendingShare,
  reconcilePendingShares,
  loadPendingShares,
  PENDING_SHARE_ADDED_EVENT,
} = await import("../src/app/lib/share-consent.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

// ── Test-Handler ──────────────────────────────────────────────────────────────
// bring_list: ganzes Objekt je Paket (kein accumulate) — „bekannt" über eine Menge.
const knownIds = new Set();
const appliedIds = [];
registerShareHandler("bring_list", {
  isKnown: (p) => knownIds.has(p.list.id),
  apply: (p) => appliedIds.push(p.list.id),
});
// cost: EIN Posten je Paket, gesammelt unter der Gruppen-Abfrage (accumulate).
const costKnown = new Set();
const costApplied = [];
registerShareHandler("cost", {
  isKnown: (p) => costKnown.has(p.items[0]?.item.groupId),
  accumulate: (ex, inc) => ({ items: [...ex.items, ...inc.items] }),
  apply: (p) => { for (const it of p.items) costApplied.push(it.item.id); },
});

// calendar: Ablehnen hat eine feature-eigene Aktion (RSVP-Absage) — `onDecline`.
const calDeclined = [];
registerShareHandler("calendar", {
  isKnown: () => false,
  apply: () => {},
  onDecline: (p) => calDeclined.push(p.invite.eventId),
});

let addedEvents = 0;
globalThis.addEventListener(PENDING_SHARE_ADDED_EVENT, () => { addedEvents += 1; });

const setIdentity = (obj) => localStorage.setItem("aregoland_identity", JSON.stringify(obj));
const setAnchors = (arr) => localStorage.setItem("aregoland_guardian_anchors", JSON.stringify(arr));
const setFsk = (level) => localStorage.setItem("aregoland_fsk", JSON.stringify({ level }));
const reset = () => { store.clear(); knownIds.clear(); appliedIds.length = 0; costKnown.clear(); costApplied.length = 0; addedEvents = 0; };
const share = (objectId, from, peer = from) => ({
  kind: "bring_list", objectId, fromDeviceId: from, peerId: peer,
  title: "Grillfest", payload: { list: { id: objectId, groupId: "G1" } },
});
const costPkt = (groupId, from, itemId) => ({
  kind: "cost", objectId: groupId, fromDeviceId: from, peerId: from,
  title: "", payload: { items: [{ kind: "expense", item: { id: itemId, groupId } }] },
});

// ── A) Erwachsener: neues Geteiltes eines Kontakts wird geparkt ───────────────
reset();
setIdentity({ deviceId: "me", displayName: "Me" });
ok(gateIncomingShare(share("L1", "contactX")) === "held", "A: neues Geteiltes → held");
ok(loadPendingShares().length === 1, "A: genau 1 geparkte Abfrage");
ok(loadPendingShares()[0].id === "bring_list:L1", "A: id = kind:objectId");
ok(addedEvents === 1, "A: genau ein Neu-Ereignis (Toast)");

// ── B) Re-Announce dedupt, kein zweiter Toast ────────────────────────────────
ok(gateIncomingShare(share("L1", "contactX")) === "held", "B: Re-Announce → weiter held");
ok(loadPendingShares().length === 1, "B: weiterhin nur 1 Eintrag (Dedup)");
ok(addedEvents === 1, "B: kein zweiter Neu-Toast");

// ── C) Annehmen ruft Apply + räumt weg ───────────────────────────────────────
acceptPendingShare("bring_list:L1");
ok(appliedIds.includes("L1"), "C: Annehmen ruft den Feature-Apply");
ok(loadPendingShares().length === 0, "C: nach Annehmen keine offene Abfrage");

// ── D) Ablehnen → Re-Announce wird still verworfen ───────────────────────────
ok(gateIncomingShare(share("M1", "contactX")) === "held", "D: zweites Objekt → held");
declinePendingShare("bring_list:M1");
ok(loadPendingShares().length === 0, "D: nach Ablehnen weg");
ok(gateIncomingShare(share("M1", "contactX")) === "dropped", "D: Re-Announce eines Abgelehnten → dropped");
ok(loadPendingShares().length === 0, "D: kein erneutes Parken nach Ablehnung");

// ── E) Schon bekannt (Update) → sofort anwenden, kein Parken ──────────────────
reset();
setIdentity({ deviceId: "me", displayName: "Me" });
knownIds.add("K1");
ok(gateIncomingShare(share("K1", "contactX")) === "apply", "E: bekanntes Objekt → apply");
ok(loadPendingShares().length === 0, "E: bekanntes Objekt wird nicht geparkt");

// ── F) Vom eigenen Konto (authentifizierter Peer) → nie fragen ────────────────
reset();
setIdentity({ deviceId: "me", displayName: "Me" });
ok(gateIncomingShare(share("O1", "me")) === "apply", "F: eigenes Konto (Peer=ich) → apply");
ok(loadPendingShares().length === 0, "F: eigenes Konto nicht geparkt");
// Sicherheit: gefälschter fromDeviceId=eigene ID über FREMDEN Kanal → kein Bypass
ok(gateIncomingShare(share("SP", "me", "attacker")) === "held", "F: Spoof eigene-ID über Fremd-Peer → held (kein Bypass)");

// ── G) Verwalter → eigenes Kind → sofort rein (auch bei FSK 6) ────────────────
reset();
setIdentity({ deviceId: "kid", displayName: "Kid", is_child: true, guardians: ["guard1"] });
setAnchors([{ id: "guard1", updatedAt: "2026-01-01T00:00:00Z" }]);
setFsk(6);
ok(gateIncomingShare(share("GG", "guard1")) === "apply", "G: Verwalter → Kind → apply");
ok(loadPendingShares().length === 0, "G: Verwalter-Freigabe nicht geparkt");

// ── H) Gesperrtes Kind von einem Nicht-Verwalter → still verworfen ────────────
ok(gateIncomingShare(share("HX", "contactY")) === "dropped", "H: gesperrtes Kind + Fremder → dropped");
ok(loadPendingShares().length === 0, "H: nichts geparkt (Kind kann nicht antworten)");
// Sicherheit: Fremder trägt Verwalter-ID ein, sendet aber über SEINEN Kanal → kein Bypass
ok(gateIncomingShare(share("HZ", "guard1", "attacker")) === "dropped", "H: Verwalter-ID-Spoof über Fremd-Peer → kein Bypass (dropped)");

// Gegenprobe: NICHT gesperrtes Kind (FSK 12) von Fremdem → normale Abfrage (held)
setFsk(12);
ok(gateIncomingShare(share("HY", "contactZ")) === "held", "H2: FSK-12-Kind + Fremder → held (fragt)");

// ── I) reconcile wendet inzwischen bekanntes Item an und räumt ab ─────────────
reset();
setIdentity({ deviceId: "me", displayName: "Me" });
gateIncomingShare(share("R1", "contactX"));
ok(loadPendingShares().length === 1, "I: R1 geparkt");
knownIds.add("R1");            // Objekt kam über den Geräte-Sync / Listen-Annahme herein
reconcilePendingShares();
ok(appliedIds.includes("R1"), "I: reconcile WENDET das nun bekannte Item AN (kein stiller Verlust)");
ok(loadPendingShares().length === 0, "I: und räumt die Abfrage ab");

// ── J) Inkrementell: zwei Kosten-Posten vor der Annahme → EINE Abfrage, beide angewendet
reset();
setIdentity({ deviceId: "me", displayName: "Me" });
ok(gateIncomingShare(costPkt("G9", "cx", "E1")) === "held", "J: erster Kosten-Posten → held");
ok(gateIncomingShare(costPkt("G9", "cx", "E2")) === "held", "J: zweiter Posten derselben Gruppe → held");
ok(loadPendingShares().length === 1, "J: EINE Abfrage für die ganze Gruppen-Tafel");
ok(addedEvents === 1, "J: nur ein Neu-Toast für die Gruppe");
acceptPendingShare("cost:G9");
ok(costApplied.includes("E1") && costApplied.includes("E2"), "J: Annehmen wendet BEIDE Posten an (kein Verlust)");
ok(loadPendingShares().length === 0, "J: Abfrage abgeräumt");

// ── K) Kalender: Ablehnen ruft die feature-eigene Absage (onDecline) ──────────
reset();
setIdentity({ deviceId: "me", displayName: "Me" });
ok(gateIncomingShare({ kind: "calendar", objectId: "EV1", fromDeviceId: "cx", peerId: "cx", title: "Kino", payload: { invite: { eventId: "EV1" } } }) === "held", "K: Termin-Einladung → held (nicht sofort im Kalender)");
declinePendingShare("calendar:EV1");
ok(calDeclined.includes("EV1"), "K: Ablehnen ruft onDecline (Absage an den Organisator)");
ok(loadPendingShares().length === 0, "K: Abfrage nach Ablehnen weg");

console.log(`\n${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
