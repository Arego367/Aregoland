// Smoke für den Gruppen-Umzug auf eine gebundene Kennung (1414, Card 11.36 im
// Kreis-Modul).
//
// Warum es den Umzug gibt: Seit 1380 trägt eine neue Gruppe ihre Gründerin in
// der Kennung (`group-g…`). Eine Bestandsgruppe (`group-…`, `fg-…`) hat diesen
// Anker nicht und kann ihn nicht nachrüsten — er STECKT in der Kennung. Bei
// ihnen blieb der Phantom-Bootstrap offen: wer eine solche Gruppe bei jemandem
// ankündigt, der sie noch nicht kennt, füllt dessen leeren Spiegel samt Rollen.
// Aras (1380s): „Ja, Umzug machen."
//
// Abgesichert — jede Zeile ist entweder ein Weg, auf dem der Umzug LEISE etwas
// verlöre, oder einer, auf dem die alte, ungebundene Kennung zurückkäme:
//   • Nach dem Lauf gibt es die alte Kennung nicht mehr und die neue trägt den
//     Anker; Name, Bild und Mitglieder (samt Rolle) sind dieselben.
//   • Der Gründer-Nachweis steht für die NEUE Kennung — der Bootstrap ist dort
//     also geschlossen (`evaluateGroupFounderBinding` = accept).
//   • Der Bestand kommt mit: Verlauf, wartende Nachricht, Momente, Pinnwand,
//     Abstimmung, Wer-bringt-was, Stundenplan, Kosten, Budget, Bereiche,
//     Einstellungen, Stumm und Kladde.
//   • Die Gutschrift-Id des Budgets wird NEU abgeleitet. Bliebe sie stehen,
//     fände der nächste Gutschrift-Lauf seine Buchung nicht wieder und buchte
//     sie ein zweites Mal — der Frei-Betrag verdoppelte sich still.
//   • Eine Gruppe, die mir NICHT gehört, zieht nicht um (ich kann für sie keine
//     gültige Kennung erzeugen). Eine schon gebundene auch nicht.
//   • ERSATZGERÄT (1450 Schritt B): eine Gruppe, deren Gründer-Eintrag ein
//     ANDERES Gerät MEINES Kontos nennt, zieht trotzdem um — und zwei Geräte
//     desselben Kontos landen dabei auf DERSELBEN Kennung, weil sie abgeleitet
//     und nicht gewürfelt wird. Zwei verschiedene Gruppen bekommen zwei
//     verschiedene Ziele, und der Zufalls-Teil hängt am Konto-Schlüssel, nicht
//     an der (jedem Mitglied bekannten) alten Kennung.
//   • OHNE Konto-Schlüssel passiert GAR NICHTS — kein halber Umzug, keine
//     Kennung mit Wegwerf-Anker.
//   • Wiederholbar: der zweite Lauf findet nichts mehr.
//   • ABBRUCH MITTENDRIN: was im Umzugs-Buch offen steht, wird beim nächsten
//     Start zu Ende geführt — und zwar auf DIESELBE Ziel-Kennung. Eine zweite
//     gewürfelte Kennung ließe den Bestand auf zwei Gruppen liegen.
//   • Die alte Kennung kommt NIE zurück: weder über `saveGroupMeta` (ein spätes
//     Paket eines Mitglieds, das den Umzug nicht kennt) noch über den
//     Geräte-Abgleich (ein Zweitgerät, das noch nicht umgezogen ist).
//   • FOLGEN: ein Mitglied bzw. ein Zweitgerät zieht seinen EIGENEN Bestand nach
//     und räumt die alte Karte — ausgelöst über `movedFrom` im Geräte-Abgleich.
//   • Der Empfangs-Weg glaubt das `movedFrom` nicht: er liest die Berechtigung
//     im EIGENEN Spiegel nach (Quelltext-Anker, S17).
//
// MUTANTEN für den Ersatzgerät-Teil (Abschnitt 10, 1450 Schritt B) — 6 gesetzt
// und einzeln gemessen (05.09.2026, gegen 766626db, Node v22.22.1): 5 mussten
// rot werden, 1 musste GRÜN bleiben. Hinter jedem steht, WO er stirbt; der Lauf
// bricht beim ersten Fehler nicht ab, es sind also alle roten Halte.
//   M-A  Umzug wieder geräte-genau (`ownUnboundGroupIds` eng)  → 11 rot: (a) ganz,
//        (c) beide Hälften
//   M-B  Ziel-Kennung wieder GEWÜRFELT statt abgeleitet        →  2 rot: (c) und
//        die Stabilität in (d)
//   M-C  Zufalls-Teil = blanker Hash über die alte Kennung     →  1 rot: (d)
//   M-D  Eigentümer-Frage ganz weg (jede Gruppe zieht um)      →  7 rot: (b) und
//        die alten Halte „nur MEINE Gruppe zieht um"
//   M-E  ohne Konto-Schlüssel doch eine Kennung (Wegwerf-Anker)→ 11 rot: (e) und
//        der bestehende Abschnitt 5
//   M-F  reine Umbenennung interner Bezeichner (`DERIVE_SALT`,
//        `MOVE_DERIVE_INFO`)                                   → GRÜN, 269/269 (soll)
// M-F ist der Riegel gegen einen Lauf, der auf NAMEN zeigt statt auf die
// Zusicherung: eine durchgängige Umbenennung macht niemandem etwas kaputt und
// darf diesen Lauf darum nicht rot machen. Der Zufalls-Teil wird deshalb über
// `boundGroupBody`/`FOUNDER_ANCHOR_HEX` abgeschnitten und nicht über eine
// eingetippte Länge — ein Format-Wechsel bewegt beides zugleich.
// Heiler Baum: 269 bestanden, 0 fehlgeschlagen.
//
// Läuft als:  npx tsx tests/group-move.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { readFileSync } = await import("node:fs");
const { warnPoint } = await import("./gate-warn-point.mjs");
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const {
  migrateGroupsToBoundIds, followGroupMove, moveGroupContentLocal, initGroupMoveFollow,
  pendingGroupMoveAnnouncements, markGroupMoveAnnounced, currentGroupId,
  buildGroupMoveProof, mayAnnounceGroupMove,
} = await import("../src/app/lib/group-move.ts");
const { beginGroupMove, finishGroupMove, groupMovedTo, openGroupMoves, allGroupMoves } =
  await import("../src/app/lib/group-move-log.ts");
const {
  loadGroupMembers, saveGroupMembers, loadGroupMeta, saveGroupMeta, addGroupMember, applyIncomingGroup, initGroupSync,
} = await import("../src/app/lib/menschen-group-members.ts");
const { tombstonedAt } = await import("../src/app/lib/device-sync-tombstones.ts");
const { evaluateGroupFounderBinding, isMyBoundGroup, deriveBoundGroupIdFor, FOUNDER_ANCHOR_HEX } =
  await import("../src/app/lib/group-founder-binding.ts");
const { isBoundGroupId, boundGroupBody } = await import("../src/app/lib/room-id.ts");
const { initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");

// Die Bereichs-Toepfe am Daten-Verteiler anmelden (1655): der Umzug schreibt die
// Inhalte auf eine neue Gruppen-Kennung um und spiegelt sie seitdem auch auf die
// EIGENEN Geraete. Ohne Anmeldung ist der Spiegel ein No-op, und der Verteiler
// schreibt das laut auf stderr — ein gruener Lauf saehe im Gate-Protokoll aus
// wie ein kaputter. Der Aufruf steht HIER OBEN und nicht bei den spaeteren
// Importen: die Umzuege laufen dazwischen, eine Anmeldung danach kaeme zu spaet.
initGroupAreaContentSync();

const {
  loadHistory, saveHistory, loadPersistedChats, savePersistedChat,
  savePendingMessage, loadPendingMessages,
} = await import("../src/app/lib/chats.ts");
const { isChatMuted, setChatMuted } = await import("../src/app/lib/chat-mute.ts");
const { addGroupEventPending, loadGroupEventPending, removeGroupEventPending } = await import("../src/app/lib/group-event-pending.ts");
// 1758: DER ECHTE Paar-Raum. Die Empfaenger des Mantel-Aufbaus tragen erfundene
// Raum-Namen; die Tuer merkt aber in `deriveRoomId(mein, dein)` vor, und ein
// selbst zusammengesetzter Name faende dort nie etwas — die Warteschlange saehe
// leer aus, obwohl sie voll ist (dieselbe Falle wie in `termin-haltbarkeit`).
const { deriveRoomId: mRaum } = await import("../src/app/auth/share.ts");
const { readDraft, writeDraft } = await import("../src/app/lib/drafts.ts");
const { getGroupSettings, setGroupSettings } = await import("../src/app/lib/menschen-groups.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };
const buehne = (cond, msg) => { if (!cond) { console.error("BÜHNE STEHT NICHT:", msg); process.exit(1); } };

// ── Bühne ───────────────────────────────────────────────────────────────────

const ACCOUNT_KEY_STORE = "aregoland_account_key";
const MEMBERS_KEY = "aregoland_group_members";

async function neuesKonto() {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString() };
}

function alsGeraet(konto, deviceId, displayName = "Ich") {
  if (konto) store.set(ACCOUNT_KEY_STORE, JSON.stringify(konto));
  else store.delete(ACCOUNT_KEY_STORE);
  store.set("aregoland_identity", JSON.stringify({ deviceId, displayName }));
  // 1730t: Der Geräte-Abgleich fragt seitdem, ob dieses Gerät eine ihm
  // unbekannte Gruppe aufnehmen darf (`mayJoinGroup`) — ein Gerät ohne jede
  // Stufe steht vor der Mauer und darf es nicht. Hier geht es um Umzüge, nicht
  // um die Aufnahme: die Bühne ist ein erwachsenes Konto.
  store.set("aregoland_fsk", JSON.stringify({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "eudi" }));
}

const KONTO = await neuesKonto();
const ICH = "MEIN-HANDY";
const BEN = "BEN-HANDY";

/** Eine Bestandsgruppe mit vollem Inhalt anlegen. `rolle` = meine Rolle darin. */
function legeBestandsgruppe(id, name, rolle = "owner") {
  saveGroupMeta({ id, name, avatar: "avatar:" + name, createdAt: "2026-01-02T03:04:05.000Z" });
  saveGroupMembers(id, [
    { deviceId: ICH, displayName: "Ich", role: rolle },
    { deviceId: BEN, displayName: "Ben", role: rolle === "owner" ? "member" : "owner" },
  ]);
  savePersistedChat({
    id, name, avatarUrl: "avatar:" + name, isGroup: true,
    lastMessage: "letzte", time: "10:00", sortKey: 42, unreadCount: 3, roomId: id,
  });
  saveHistory(id, [
    { id: "m1", text: "Hallo " + name, sender: "me", timestamp: "10:00", status: "sent", type: "text" },
    { id: "m2", text: "Antwort", sender: "them", timestamp: "10:01", status: "read", type: "text" },
  ]);
  savePendingMessage(`${ICH}:${BEN}`, "wartend-" + id, "noch nicht raus", id);
  addGroupEventPending(`${ICH}:${BEN}`, BEN, {
    _t: "group_event", groupId: id, action: "member_added",
    member: { deviceId: "SPAETER", displayName: "Später", role: "member" },
    senderDeviceId: ICH, senderName: "Ich", ts: "2026-01-03T00:00:00.000Z",
  });
  setChatMuted(id, true);
  writeDraft(`chat:${id}`, "angefangener Text");
  setGroupSettings(id, { hideCallButtons: true });
  // Inhalts-Töpfe direkt in den Speicher, in der Form, die die Module lesen.
  // ANHÄNGEN, nicht ersetzen: die Bühne legt mehrere Gruppen nebeneinander an,
  // und ein Umzug, der nur deshalb „alles mitnimmt", weil nichts anderes
  // danebenliegt, prüft die Filterung gar nicht.
  const anhaengen = (key, item) => {
    const all = JSON.parse(store.get(key) ?? "[]");
    all.push(item);
    store.set(key, JSON.stringify(all));
  };
  const eintragen = (key, k, v) => {
    const all = JSON.parse(store.get(key) ?? "{}");
    all[k] = v;
    store.set(key, JSON.stringify(all));
  };
  anhaengen("aregoland_moments", {
    id: "mom-" + id, authorDeviceId: ICH, text: "Moment in " + name,
    createdAt: "2026-01-03T00:00:00.000Z", updatedAt: "2026-01-03T00:00:00.000Z",
    recipients: [BEN], groupId: id, groupIdVetted: true,
  });
  anhaengen("aregoland_pinboard", {
    id: "pin-" + id, groupId: id, authorDeviceId: ICH, text: "Zettel",
    createdAt: "2026-01-03T00:00:00.000Z", updatedAt: "2026-01-03T00:00:00.000Z",
  });
  anhaengen("aregoland_polls", {
    id: "poll-" + id, groupId: id, authorDeviceId: ICH, question: "Wann?",
    options: [{ id: "o1", label: "Mo", voters: [] }],
    createdAt: "2026-01-03T00:00:00.000Z", updatedAt: "2026-01-03T00:00:00.000Z",
  });
  anhaengen("aregoland_bring_lists", {
    id: "bring-" + id, groupId: id, authorDeviceId: ICH, title: "Grillen", items: [],
    createdAt: "2026-01-03T00:00:00.000Z", updatedAt: "2026-01-03T00:00:00.000Z",
  });
  anhaengen("aregoland_group_timetable", {
    id: "plan-" + id, groupId: id, name: "Klasse 4a", days: [], slots: [],
    createdAt: "2026-01-03T00:00:00.000Z", updatedAt: "2026-01-03T00:00:00.000Z",
  });
  anhaengen("aregoland_cost_expenses", {
    id: "exp-" + id, groupId: id, payerDeviceId: ICH, title: "Pizza", amountCents: 1200,
    createdAt: "2026-01-03T00:00:00.000Z", updatedAt: "2026-01-03T00:00:00.000Z",
  });
  eintragen("aregoland_budget_config", `${id}:${ICH}`, {
    groupId: id, memberDeviceId: ICH, amountCents: 500, rhythm: "weekly",
    weekday: 1, startDate: "2026-01-01", updatedAt: "2026-01-03T00:00:00.000Z",
  });
  anhaengen("aregoland_budget_ledger", {
    id: `gb-${id}-${ICH}-2026-01-05`, groupId: id, memberDeviceId: ICH,
    kind: "credit", amountCents: 500, date: "2026-01-05", createdAt: "2026-01-05T00:00:00.000Z",
  });
  eintragen("aregoland_group_area_config", id,
    { groupId: id, enabled: ["moments", "pinboard"], updatedAt: "2026-01-03T00:00:00.000Z", setBy: ICH });
  eintragen("aregoland_group_area_hidden", id, ["polls"]);
  eintragen("aregoland_group_area_order", id, ["pinboard", "moments"]);
}

const einer = (key, pred) => JSON.parse(store.get(key) ?? "[]").filter(pred);
const karteVon = (key) => JSON.parse(store.get(key) ?? "{}");

const ALT = "group-aaaa0000111122223333";
const FREMD = "group-bbbb0000111122223333";
const FAMILIE = "fg-cccc0000111122223333";

alsGeraet(KONTO, ICH);
// Der Gruppen-Topf wird am Verteiler angemeldet — sonst liefe eine Lösch-Notiz
// ins Leere und dieser Lauf könnte gar nicht sehen, ob eine hinausgeht.
initGroupSync();
legeBestandsgruppe(ALT, "Unsere Runde", "owner");
legeBestandsgruppe(FREMD, "Bens Runde", "member");

buehne(loadGroupMeta(ALT) !== null && loadGroupMembers(ALT).length === 2, "Bestandsgruppe steht");
buehne(loadHistory(ALT).length === 2, "Verlauf steht");

// ── 1. Der Umzug selbst ─────────────────────────────────────────────────────

const umzuege = await migrateGroupsToBoundIds(ICH);
const meiner = umzuege.find((u) => u.from === ALT);

ok(umzuege.length === 1, `nur MEINE Gruppe zieht um (waren ${umzuege.length})`);
ok(!!meiner, "der Umzug meiner Gruppe wird gemeldet");
const NEU = meiner?.to ?? "";
ok(isBoundGroupId(NEU), `die neue Kennung trägt den Anker (${NEU})`);
ok(meiner?.name === "Unsere Runde", "der Name wird für die Ankündigung mitgeliefert");

ok(loadGroupMeta(ALT) === null, "die alte Meta ist weg");
ok(tombstonedAt("group", ALT) === 0,
  "auf die alte Kennung geht KEINE Lösch-Notiz an meine anderen Geräte — sie wäre ein "
  + "Wettlauf mit dem Neuzugang der neuen Gruppe, und der Verlierer räumt den Inhalt weg, "
  + "bevor er ihn umziehen konnte");
ok(loadGroupMembers(ALT).length === 0, "die alte Mitglieder-Liste ist weg");
ok(!loadPersistedChats().some((c) => c.id === ALT), "die alte Karte ist aus der Liste");

const neueMeta = loadGroupMeta(NEU);
ok(neueMeta?.name === "Unsere Runde", "der Name kommt mit");
ok(neueMeta?.avatar === "avatar:Unsere Runde", "das Bild kommt mit");
ok(neueMeta?.createdAt === "2026-01-02T03:04:05.000Z", "das Anlege-Datum ist das der GRUPPE, nicht des Umzugs");
ok(neueMeta?.movedFrom === ALT, "die neue Meta weiß, woher sie kommt (Auslöser für die anderen Geräte)");

const neueMitglieder = loadGroupMembers(NEU);
ok(neueMitglieder.length === 2, "beide Mitglieder kommen mit");
ok(neueMitglieder.find((m) => m.deviceId === ICH)?.role === "owner", "ich bleibe Gründerin");
ok(neueMitglieder.find((m) => m.deviceId === BEN)?.role === "member", "Ben bleibt Mitglied");

// ── 2. Der Bootstrap ist an der neuen Kennung geschlossen ───────────────────

ok(!!neueMeta?.founderProof, "der Gründer-Nachweis liegt an der neuen Gruppe");
const urteil = await evaluateGroupFounderBinding({
  groupId: NEU,
  members: neueMitglieder.map((m) => ({ deviceId: m.deviceId, displayName: m.displayName, role: m.role })),
  proof: neueMeta?.founderProof,
});
ok(urteil.kind === "accept", "der Nachweis geht gegen den Anker der neuen Kennung auf");
ok(urteil.kind === "accept" && urteil.ownerMemberId === ICH, "der Nachweis benennt MICH als Gründerin");
ok(urteil.kind === "accept" && urteil.attested, "er deckt genau die umgezogene Mitglieder-Liste");
// Und die Gegenprobe zur alten Sorte: dort gäbe es kein Urteil, also keinen Schutz.
const alturteil = await evaluateGroupFounderBinding({ groupId: ALT, members: [], proof: undefined });
ok(alturteil.kind === "unbound", "die alte Sorte hatte gar kein Urteil — genau das war die Lücke");

// ── 3. Der Bestand kommt mit ────────────────────────────────────────────────

ok(loadHistory(NEU).length === 2, `der Verlauf kommt mit (${loadHistory(NEU).length} von 2)`);
ok(loadHistory(NEU)[0]?.text === "Hallo Unsere Runde", "und zwar derselbe Verlauf");
ok(loadHistory(ALT).length === 0, "unter der alten Kennung liegt kein Verlauf mehr");

const karte = loadPersistedChats().find((c) => c.id === NEU);
ok(karte?.unreadCount === 3 && karte?.sortKey === 42, "Ungelesen und Sortierung der Karte kommen mit");
ok(karte?.roomId === NEU, "die Karte zeigt auf den neuen Raum");

ok(loadPendingMessages(`${ICH}:${BEN}`).some((m) => m.groupId === NEU),
  "die wartende Nachricht zeigt auf die neue Gruppe");
ok(!loadPendingMessages(`${ICH}:${BEN}`).some((m) => m.groupId === ALT),
  "und nicht mehr auf die alte");
// Die wartenden GRUPPEN-EREIGNISSE ziehen NICHT mit um, sie fliegen raus: ein
// dort liegendes Ereignis auf die alte Kennung ist eine Einladung in eine
// Gruppe, die es nicht mehr gibt — beim Empfänger, der schon umgezogen ist,
// läuft sie gegen die Riegel; bei einem, der es nicht ist, hielte sie die alte
// Gruppe am Leben.
ok(!loadGroupEventPending(`${ICH}:${BEN}`).some((x) => x.evt?.groupId === ALT),
  "die wartenden Gruppen-Ereignisse der alten Kennung sind weg");
ok(loadGroupEventPending(`${ICH}:${BEN}`).some((x) => x.evt?.groupId === FREMD),
  "… und die einer NICHT umgezogenen Gruppe bleiben liegen (Gegenprobe)");

ok(einer("aregoland_moments", (m) => m.groupId === NEU).length === 1, "der Moment kommt mit");
ok(einer("aregoland_moments", (m) => m.groupId === NEU)[0]?.groupIdVetted === true,
  "und behält seine Beglaubigung — sonst verlöre die Gründerin ihr Hausrecht daran");
ok(einer("aregoland_pinboard", (p) => p.groupId === NEU).length === 1, "die Pinnwand kommt mit");
ok(einer("aregoland_polls", (p) => p.groupId === NEU).length === 1, "die Abstimmung kommt mit");
ok(einer("aregoland_bring_lists", (l) => l.groupId === NEU).length === 1, "die Wer-bringt-was-Liste kommt mit");
ok(einer("aregoland_group_timetable", (p) => p.groupId === NEU).length === 1, "der Stundenplan kommt mit");
ok(einer("aregoland_cost_expenses", (e) => e.groupId === NEU).length === 1, "die Ausgabe kommt mit");

ok(einer("aregoland_moments", (m) => m.groupId === ALT).length === 0, "unter der alten Kennung liegt kein Moment mehr");
ok(einer("aregoland_pinboard", (p) => p.groupId === ALT).length === 0, "… keine Pinnwand");
ok(einer("aregoland_polls", (p) => p.groupId === ALT).length === 0, "… keine Abstimmung");
ok(einer("aregoland_cost_expenses", (e) => e.groupId === ALT).length === 0, "… keine Ausgabe");

const budgetConfig = karteVon("aregoland_budget_config");
ok(!!budgetConfig[`${NEU}:${ICH}`], "die Budget-Einstellung liegt unter dem NEUEN Schlüssel");
ok(!budgetConfig[`${ALT}:${ICH}`], "und nicht mehr unter dem alten");
const ledger = einer("aregoland_budget_ledger", (e) => e.groupId === NEU);
ok(ledger.length === 1, "die Budget-Buchung kommt mit");
ok(ledger[0]?.id === `gb-${NEU}-${ICH}-2026-01-05`,
  "die GUTSCHRIFT-Id wird neu abgeleitet — sonst bucht der nächste Lauf sie ein zweites Mal");

ok(!!karteVon("aregoland_group_area_config")[NEU], "die Bereichs-Schalter kommen mit");
ok(!karteVon("aregoland_group_area_config")[ALT], "und liegen nicht mehr unter der alten Kennung");
ok(karteVon("aregoland_group_area_hidden")[NEU]?.[0] === "polls", "die persönliche Ausblendung kommt mit");
ok(karteVon("aregoland_group_area_order")[NEU]?.[0] === "pinboard", "die Reihenfolge kommt mit");
ok(getGroupSettings(NEU).hideCallButtons === true, "die Gruppen-Einstellung kommt mit");
ok(isChatMuted(NEU) === true && isChatMuted(ALT) === false, "die Stumm-Schaltung kommt mit");
ok(readDraft(`chat:${NEU}`) === "angefangener Text", "die Kladde kommt mit");
ok(readDraft(`chat:${ALT}`) === "", "und liegt nicht mehr unter der alten Kennung");

// ── 4. Was NICHT umzieht ────────────────────────────────────────────────────

ok(loadGroupMeta(FREMD) !== null, "eine Gruppe, in der ich nur Mitglied bin, bleibt");
ok(loadGroupMembers(FREMD).length === 2, "… samt Mitgliedern");
ok(!groupMovedTo(FREMD), "… und steht in keinem Umzugs-Buch");

// Eine schon gebundene Gruppe zieht nicht noch einmal um.
const zweiterLauf = await migrateGroupsToBoundIds(ICH);
ok(zweiterLauf.length === 0, `der zweite Lauf findet nichts mehr (fand ${zweiterLauf.length})`);
ok(loadGroupMeta(NEU) !== null, "und lässt die umgezogene Gruppe in Ruhe");
ok(loadHistory(NEU).length === 2, "… samt Verlauf (kein Doppeln)");

// ── 5. Ohne Konto-Schlüssel passiert GAR NICHTS ─────────────────────────────

legeBestandsgruppe(FAMILIE, "Familie", "owner");
alsGeraet(null, ICH);
const ohneSchluessel = await migrateGroupsToBoundIds(ICH);
ok(ohneSchluessel.length === 0, "ohne Konto-Schlüssel zieht nichts um");
ok(loadGroupMeta(FAMILIE) !== null, "die Gruppe steht unverändert da (kein halber Umzug)");
ok(!groupMovedTo(FAMILIE), "und es steht auch keine Absicht im Buch");
ok(loadHistory(FAMILIE).length === 2, "ihr Verlauf ist unangetastet");

// ── 6. Abbruch mittendrin: dieselbe Ziel-Kennung, zu Ende geführt ───────────

alsGeraet(KONTO, ICH);
// So sähe es aus, wenn die App nach dem Eintrag ins Buch weggewesen wäre.
const ZIEL = "group-g" + "f".repeat(24) + "0".repeat(24);
beginGroupMove(FAMILIE, ZIEL);
ok(openGroupMoves().some((m) => m.from === FAMILIE), "der abgebrochene Umzug steht offen im Buch");
// Die Regel dahinter direkt: ein zweiter Anlauf bekommt die ERSTE Ziel-Kennung
// zurück. Würfelte er eine neue, läge der halb umgezogene Bestand danach auf
// zwei Gruppen — und keine von beiden wäre vollständig.
ok(beginGroupMove(FAMILIE, "group-g" + "9".repeat(48)) === ZIEL,
  "ein zweiter Anlauf bekommt die ERSTE Ziel-Kennung, nicht eine neu gewürfelte");
const wiederaufnahme = await migrateGroupsToBoundIds(ICH);
ok(wiederaufnahme.length === 1, `die Wiederaufnahme führt genau einen Umzug zu Ende (${wiederaufnahme.length})`);
ok(wiederaufnahme[0]?.to === ZIEL, "und zwar auf die IM BUCH stehende Kennung, nicht auf eine neu gewürfelte");
ok(loadGroupMeta(ZIEL) !== null, "die Gruppe liegt danach unter der Buch-Kennung");
ok(loadHistory(ZIEL).length === 2, "ihr Verlauf ist dort angekommen");
ok(loadGroupMeta(FAMILIE) === null, "die alte Kennung ist weg");
ok(openGroupMoves().length === 0, "das Buch hat keinen offenen Umzug mehr");
ok(allGroupMoves().filter((m) => m.from === FAMILIE && m.done).length === 1, "… aber den Wegweiser");

// ── 7. Die alte Kennung kommt nie zurück ────────────────────────────────────

// (a) Ein spätes Paket eines Mitglieds, das den Umzug noch nicht kennt.
saveGroupMeta({ id: ALT, name: "Wiedergänger", createdAt: new Date().toISOString() });
ok(loadGroupMeta(ALT) === null, "ein spätes Paket legt die umgezogene Kennung NICHT wieder an");

// (b) Ein Zweitgerät, das noch nicht umgezogen ist, bietet sie im Abgleich an.
const zurueck = applyIncomingGroup({
  id: ALT, name: "Wiedergänger", createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: new Date().toISOString(),
  members: [{ deviceId: ICH, displayName: "Ich", role: "owner" }],
});
ok(zurueck === false, "der Geräte-Abgleich nimmt die umgezogene Kennung nicht an");
ok(loadGroupMeta(ALT) === null, "… und legt sie auch nicht an");

// (c) Ein spätes `group_announce` eines Mitglieds, das den Umzug nicht kennt:
//     es schreibt am Meta-Riegel vorbei MITGLIEDER und eine Karte in die Liste
//     (`upsertGroupMirror` → `addGroupMember` → `saveGroupMembers`,
//     `savePersistedChat`). Ohne eigene Riegel dort stünde die alte, ungebundene
//     Gruppe wieder da — nur ohne Meta —, und zwar ausgerechnet über den
//     Phantom-Bootstrap, dessentwegen es den Umzug gibt.
saveGroupMembers(ALT, [{ deviceId: BEN, displayName: "Ben", role: "owner" }]);
ok(loadGroupMembers(ALT).length === 0, "ein spätes Paket legt auch keine MITGLIEDER der alten Gruppe an");
savePersistedChat({
  id: ALT, name: "Wiedergänger", avatarUrl: "", isGroup: true,
  lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: ALT,
});
ok(!loadPersistedChats().some((c) => c.id === ALT), "… und keine Karte in der Chat-Liste");

// Gegenprobe: eine ganz normale, nie umgezogene Gruppe kommt sehr wohl an.
const FRISCH = "group-dddd0000111122223333";
const frisch = applyIncomingGroup({
  id: FRISCH, name: "Frisch vom Zweitgerät", createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: new Date().toISOString(),
  members: [{ deviceId: ICH, displayName: "Ich", role: "owner" }],
});
ok(frisch === true && loadGroupMeta(FRISCH) !== null, "eine nie umgezogene Gruppe kommt normal an (Gegenprobe)");
saveGroupMembers(FRISCH, [{ deviceId: BEN, displayName: "Ben", role: "owner" }]);
ok(loadGroupMembers(FRISCH).length === 1, "… samt Mitgliedern (Gegenprobe, sonst blockt der Riegel einfach alles)");
savePersistedChat({
  id: FRISCH, name: "Frisch", avatarUrl: "", isGroup: true,
  lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: FRISCH,
});
ok(loadPersistedChats().some((c) => c.id === FRISCH), "… und mit Karte in der Chat-Liste (Gegenprobe)");

// ── 8. FOLGEN — Mitglied bzw. Zweitgerät zieht seinen eigenen Bestand nach ──

store.clear();
alsGeraet(KONTO, ICH);
const M_ALT = "group-eeee0000111122223333";
const M_NEU = "group-g" + "a".repeat(24) + "b".repeat(24);
legeBestandsgruppe(M_ALT, "Bens Kreis", "member");
buehne(loadHistory(M_ALT).length === 2, "Mitglieds-Bestand steht");

followGroupMove(M_ALT, M_NEU);
ok(loadHistory(M_NEU).length === 2, "der Verlauf des MITGLIEDS zieht mit");
ok(einer("aregoland_moments", (m) => m.groupId === M_NEU).length === 1, "sein Moment zieht mit");
ok(einer("aregoland_cost_expenses", (e) => e.groupId === M_NEU).length === 1, "seine Ausgabe zieht mit");
ok(loadGroupMeta(M_ALT) === null, "seine alte Karte ist weg");
ok(!loadPersistedChats().some((c) => c.id === M_ALT), "… auch aus der Chat-Liste");
ok(groupMovedTo(M_ALT) === M_NEU, "und die alte Kennung steht als Wegweiser im Buch");

// Form-Schranken: der Umzug geht nur von einer ALTEN auf eine GEBUNDENE Kennung.
const VORHER = loadHistory(M_NEU).length;
followGroupMove(M_NEU, "group-g" + "c".repeat(48));   // schon gebunden → kein Umzug
followGroupMove(M_ALT, "group-ffff0000111122223333"); // Ziel nicht gebunden → kein Umzug
ok(loadHistory(M_NEU).length === VORHER, "eine gebundene Kennung zieht nicht weiter um");
ok(!groupMovedTo("group-ffff0000111122223333"), "und ein ungebundenes Ziel wird nicht ins Buch geschrieben");

// Der Auslöser aus dem Geräte-Abgleich: eine Gruppe mit `movedFrom` kommt an.
store.clear();
alsGeraet(KONTO, ICH);
const S_ALT = "group-1111000011112222aaaa";
const S_NEU = "group-g" + "d".repeat(24) + "e".repeat(24);
legeBestandsgruppe(S_ALT, "Vom Zweitgerät", "member");
initGroupMoveFollow();
const angekommen = applyIncomingGroup({
  id: S_NEU, name: "Vom Zweitgerät", createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: new Date().toISOString(), movedFrom: S_ALT,
  members: [{ deviceId: ICH, displayName: "Ich", role: "member" }, { deviceId: BEN, displayName: "Ben", role: "owner" }],
});
ok(angekommen === true, "die umgezogene Gruppe kommt im Abgleich an");
ok(loadHistory(S_NEU).length === 2, "und mein eigener Verlauf zieht dabei nach");
ok(loadGroupMeta(S_ALT) === null, "die alte Karte ist danach weg");

// ── 8b. Zwei Reihenfolgen, die in der App NIEMAND steuert ──────────────────
//
// Der Umzug ist eine Kette, und ein Prüflauf, der sie immer in der günstigen
// Reihenfolge fährt, prüft nur den Weg, auf dem sie ohnehin hält. Zwei Fälle,
// die draußen wirklich vorkommen:

// (1) Die App war NACH dem Verschieben des Inhalts weg, aber VOR dem Abbau der
//     alten Stammdaten. Beim nächsten Start darf die Wiederaufnahme weder den
//     schon umgezogenen Bestand doppeln noch ihn wieder zurückholen.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const H_ALT = "group-2222000011112222bbbb";
const H_NEU = "group-g" + "1".repeat(24) + "2".repeat(24);
legeBestandsgruppe(H_ALT, "Halb umgezogen", "owner");
beginGroupMove(H_ALT, H_NEU);
saveGroupMeta({ id: H_NEU, name: "Halb umgezogen", createdAt: "2026-01-02T03:04:05.000Z", movedFrom: H_ALT });
saveGroupMembers(H_NEU, loadGroupMembers(H_ALT));
moveGroupContentLocal(H_ALT, H_NEU);   // … und hier war die App weg.
buehne(loadGroupMeta(H_ALT) !== null, "die alten Stammdaten liegen noch da");
buehne(loadHistory(H_NEU).length === 2, "der Inhalt ist schon drüben");

const halb = await migrateGroupsToBoundIds(ICH);
ok(halb.length === 1 && halb[0]?.to === H_NEU, "die Wiederaufnahme führt den halben Umzug zu Ende");
ok(loadHistory(H_NEU).length === 2, `der schon umgezogene Verlauf wird nicht gedoppelt (${loadHistory(H_NEU).length})`);
ok(loadGroupMeta(H_ALT) === null, "die alten Stammdaten sind danach weg");
ok(loadGroupMembers(H_NEU).length === 2, "die Mitglieder stehen unverändert");
ok(einer("aregoland_moments", (m) => m.groupId === H_NEU).length === 1, "der Moment liegt genau einmal drüben");
ok(openGroupMoves().length === 0, "das Buch ist danach leer");

// (2) Die NEUE Gruppe kommt im Abgleich an, BEVOR dieses Gerät die alte
//     überhaupt kennt — und die alte kommt erst danach. Sie darf dann nicht
//     mehr entstehen, sonst stünde die ungebundene Kennung wieder da.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
initGroupMoveFollow();
const V_ALT = "group-3333000011112222cccc";
const V_NEU = "group-g" + "3".repeat(24) + "4".repeat(24);
applyIncomingGroup({
  id: V_NEU, name: "Verdrehte Reihenfolge", createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-02-01T00:00:00.000Z", movedFrom: V_ALT,
  members: [{ deviceId: ICH, displayName: "Ich", role: "member" }],
});
ok(loadGroupMeta(V_NEU) !== null, "die neue Gruppe kommt an, obwohl die alte hier nie lag");
ok(groupMovedTo(V_ALT) === V_NEU, "der Wegweiser steht trotzdem im Buch");
const nachzuegler = applyIncomingGroup({
  id: V_ALT, name: "Verdrehte Reihenfolge", createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-02-02T00:00:00.000Z",
  members: [{ deviceId: ICH, displayName: "Ich", role: "member" }],
});
ok(nachzuegler === false && loadGroupMeta(V_ALT) === null,
  "die alte Kennung entsteht auch dann nicht mehr, wenn sie NACH der neuen ankommt");

// ── 8c. Unter der neuen Kennung liegt schon etwas ──────────────────────────
//
// Der Normalfall beim Mitglied: die Gründerin schreibt gleich nach dem Umzug,
// die Nachricht kommt VOR der Einladung an und legt Verlauf und Karte unter der
// NEUEN Kennung an. Erst danach folgt das Gerät dem Umzug. Eine Chat-Nachricht
// trägt nur die Uhrzeit — die Reihenfolge IST die Zeitangabe.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const N_ALT = "group-4444000011112222dddd";
const N_NEU = "group-g" + "5".repeat(24) + "6".repeat(24);
legeBestandsgruppe(N_ALT, "Schon was da", "member");
// … und hier ist die erste Nachricht der Gründerin in der neuen Gruppe:
saveHistory(N_NEU, [
  { id: "neu1", text: "Wir sind jetzt hier", sender: "them", timestamp: "11:00", status: "read", type: "text" },
]);
savePersistedChat({
  id: N_NEU, name: "Schon was da", avatarUrl: "", isGroup: true,
  lastMessage: "Wir sind jetzt hier", time: "11:00", sortKey: 999, unreadCount: 1, roomId: N_NEU,
});

followGroupMove(N_ALT, N_NEU);
const verlauf = loadHistory(N_NEU);
ok(verlauf.length === 3, `alle drei Nachrichten liegen zusammen (${verlauf.length})`);
ok(verlauf[verlauf.length - 1]?.id === "neu1",
  "die schon vorhandene Nachricht bleibt die LETZTE — der alte Block landet davor, "
  + "sonst stünde der alte Verlauf als der neueste da");
const nKarte = loadPersistedChats().find((c) => c.id === N_NEU);
ok(nKarte?.lastMessage === "Wir sind jetzt hier",
  "die Vorschau der Karte bleibt die jüngere — die alte darüberzuschreiben gäbe eine ältere Nachricht als letzte aus");
ok(nKarte?.unreadCount === 4, `die ungelesenen beider Karten werden addiert (${nKarte?.unreadCount} statt 4)`);
ok(!loadPersistedChats().some((c) => c.id === N_ALT), "die alte Karte ist weg");

// ── 8d. Der Umzugs-Zusatz darf nicht auf die lebende Gruppe wandern (1414e) ─
//
// Die Gründerin benennt die alte Gruppe bei den Mitgliedern um („… (umgezogen)"),
// damit eine App-Fassung ohne `movedFrom` erkennt, welche Karte tot ist. Kommt
// diese Umbenennung VOR der Einladung an, trägt die alte Karte den Zusatz — und
// genau diese Karte schiebt der Umzug auf die neue Kennung. Ohne Gegenmittel
// stünde danach nur noch EINE Gruppe da, die lebende, mit dem Hinweis „hier
// nicht mehr" im Namen.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const Z_ALT = "group-5555000011112222eeee";
const Z_NEU = "group-g" + "7".repeat(24) + "8".repeat(24);
legeBestandsgruppe(Z_ALT, "Sportgruppe", "member");
// So sieht es aus, nachdem `meta_updated` durch ist:
saveGroupMeta({ ...loadGroupMeta(Z_ALT), name: "Sportgruppe (umgezogen)" });
const alteKarte = loadPersistedChats().find((c) => c.id === Z_ALT);
savePersistedChat({ ...alteKarte, name: "Sportgruppe (umgezogen)" });
buehne(loadPersistedChats().find((c) => c.id === Z_ALT)?.name === "Sportgruppe (umgezogen)",
  "die alte Karte trägt den Zusatz");
// … und so, nachdem der Empfangs-Weg die neue Meta aus dem Draht angelegt hat.
saveGroupMeta({ id: Z_NEU, name: "Sportgruppe", createdAt: "2026-01-02T03:04:05.000Z" });

followGroupMove(Z_ALT, Z_NEU);
const lebende = loadPersistedChats().find((c) => c.id === Z_NEU);
ok(lebende?.name === "Sportgruppe",
  `die LEBENDE Gruppe trägt ihren Namen ohne Umzugs-Zusatz (steht: ${JSON.stringify(lebende?.name)})`);
ok(lebende?.name === loadGroupMeta(Z_NEU)?.name,
  "Karte und Meta sagen dasselbe — sie liefen genau hier auseinander");
ok(!loadPersistedChats().some((c) => c.id === Z_ALT), "die alte Karte ist weg");
ok(loadHistory(Z_NEU).length === 2, "und der Verlauf ist trotzdem mitgekommen");

// ── 8e. Der Auslöser geht an meine eigenen Geräte weiter (1414f) ────────────
//
// Die Einladung erreicht je Mensch genau EIN Gerät. Das zweite erfährt vom
// Umzug nur über den Geräte-Abgleich, und der liest ihn aus `movedFrom` an der
// Meta. Trägt die neue Meta ihn nicht, bleibt das Zweitgerät in der alten
// Gruppe zurück — der gespaltene Zustand, den es nicht geben darf.
ok(loadGroupMeta(Z_NEU)?.movedFrom === Z_ALT,
  "nach dem Folgen trägt die neue Meta, woher sie kommt — auch beim MITGLIED");

// Und einmal ganz durch: Bens Zweitgerät bekommt die Gruppe über den Abgleich.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
initGroupMoveFollow();
const B2_ALT = "group-6666000011112222ffff";
const B2_NEU = "group-g" + "9".repeat(24) + "a".repeat(24);
legeBestandsgruppe(B2_ALT, "Chor", "member");
const angekommen2 = applyIncomingGroup({
  id: B2_NEU, name: "Chor", createdAt: "2026-01-02T03:04:05.000Z",
  updatedAt: "2026-02-01T00:00:00.000Z", movedFrom: B2_ALT,
  members: [{ deviceId: ICH, displayName: "Ich", role: "member" }, { deviceId: BEN, displayName: "Ben", role: "owner" }],
});
ok(angekommen2 === true, "das Zweitgerät bekommt die umgezogene Gruppe über den Abgleich");
ok(loadGroupMeta(B2_ALT) === null, "und baut seine alte Gruppe ab");
ok(loadHistory(B2_NEU).length === 2, "sein eigener Verlauf zieht dabei mit");
ok(einer("aregoland_moments", (m) => m.groupId === B2_NEU).length === 1, "… und sein Moment");
ok(loadPersistedChats().filter((c) => c.id === B2_ALT || c.id === B2_NEU).length === 1,
  "es steht genau EINE Karte da, nicht zwei gleich heißende");

// ── 8f. Absturz zwischen Verlauf-Schreiben und Verlauf-Leeren (1414g) ───────
//
// `moveGroupChatLocal` schreibt erst den zusammengelegten Verlauf und leert
// danach den alten. Stirbt die App genau dazwischen, liegt er unter BEIDEN
// Kennungen — und der nächste Start legte ihn ohne Gegenmittel ein zweites Mal
// davor. Jede Nachricht stünde dann doppelt im Chat.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const D_ALT = "group-7777000011112222aaaa";
const D_NEU = "group-g" + "b".repeat(24) + "c".repeat(24);
legeBestandsgruppe(D_ALT, "Doppelt", "member");
saveGroupMeta({ id: D_NEU, name: "Doppelt", createdAt: "2026-01-02T03:04:05.000Z" });
// GENAU der Zustand nach dem Absturz: geschrieben ist er, geleert noch nicht.
saveHistory(D_NEU, loadHistory(D_ALT));
buehne(loadHistory(D_ALT).length === 2 && loadHistory(D_NEU).length === 2,
  "der Verlauf liegt unter beiden Kennungen (Absturz nachgestellt)");

followGroupMove(D_ALT, D_NEU);
ok(loadHistory(D_NEU).length === 2,
  `die Wiederaufnahme doppelt den Verlauf nicht (${loadHistory(D_NEU).length} statt 2)`);
ok(loadHistory(D_NEU).map((m) => m.id).join(",") === "m1,m2",
  "und die Reihenfolge stimmt weiterhin");
ok(loadHistory(D_ALT).length === 0, "unter der alten Kennung liegt danach nichts mehr");

// ── 8g. Die Ankündigung ist nachholbar, nicht ein Einmal-Schuss (1414s) ─────
//
// Der Umzug ist lokal abgehakt, BEVOR die Einladung über die Leitung geht.
// Dazwischen liegt ein Fenster: App zugemacht, Speicher voll, Leitung wirft.
// Vorher war das endgültig — der nächste Start sah einen fertigen Umzug und
// schwieg, die Gründerin schrieb in der neuen Gruppe und alle anderen saßen in
// der alten. Jetzt trägt das Buch eine zweite Stufe.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const E_ALT = "group-8888000011112222bbbb";
legeBestandsgruppe(E_ALT, "Nachbarn", "owner");
const E_NEU = (await migrateGroupsToBoundIds(ICH)).find((u) => u.from === E_ALT)?.to ?? "";
buehne(!!E_NEU && isBoundGroupId(E_NEU), "die Gruppe ist umgezogen");

// GENAU der Zustand aus dem Befund: umgezogen, aber niemandem gesagt.
ok((await migrateGroupsToBoundIds(ICH)).length === 0,
  "der zweite Lauf meldet den Umzug nicht mehr — er ist ja durch");
const nachzuholen = pendingGroupMoveAnnouncements(ICH);
ok(nachzuholen.length === 1 && nachzuholen[0].from === E_ALT && nachzuholen[0].to === E_NEU,
  "… die Ankündigung steht trotzdem weiter offen und wird nachgeholt");
ok(nachzuholen[0]?.name === "Nachbarn",
  "mit dem Namen, den die Umbenennung der alten Kennung braucht");

// Der Haken fällt erst, wenn sie wirklich raus ist — und dann für immer.
markGroupMoveAnnounced(E_ALT);
ok(pendingGroupMoveAnnouncements(ICH).length === 0, "nach dem Haken ist nichts mehr nachzuholen");
markGroupMoveAnnounced(E_ALT);
ok(pendingGroupMoveAnnouncements(ICH).length === 0, "und ein zweiter Haken ändert daran nichts");
ok(allGroupMoves().some((m) => m.from === E_ALT && m.done && m.announced),
  "das Buch führt beide Stufen getrennt: hier umgezogen UND angekündigt");
ok(groupMovedTo(E_ALT) === E_NEU && loadGroupMeta(E_ALT) === null,
  "der Wegweiser gegen die Wiederkehr der alten Kennung steht unverändert");

// WER ankündigt, hängt an der Rolle in der NEUEN Gruppe — nicht am Buch. Ein
// Mitglied, das einem fremden Umzug nur gefolgt ist, schickte sonst eine
// Einladung in eine Gruppe, die ihm gar nicht gehört.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const F_ALT = "group-9999000011112222cccc";
const F_NEU = "group-g" + "d".repeat(24) + "e".repeat(24);
legeBestandsgruppe(F_ALT, "Bens Runde", "member");
saveGroupMeta({ id: F_NEU, name: "Bens Runde", createdAt: "2026-01-02T03:04:05.000Z" });
saveGroupMembers(F_NEU, [
  { deviceId: ICH, displayName: "Ich", role: "member" },
  { deviceId: BEN, displayName: "Ben", role: "owner" },
]);
followGroupMove(F_ALT, F_NEU);
buehne(allGroupMoves().some((m) => m.from === F_ALT && m.done && !m.announced),
  "das Folgen steht als unangekündigter Umzug im Buch");
ok(pendingGroupMoveAnnouncements(ICH).length === 0,
  "wer einem fremden Umzug nur gefolgt ist, kündigt NICHTS an");

// Ohne Gerät keine Auskunft — sonst kündigte ein Lauf ohne Identität an, wer
// gerade zufällig im Buch steht.
ok(pendingGroupMoveAnnouncements("").length === 0, "ohne eigene Geräte-Kennung wird nichts angekündigt");

// Und die zweite Tür in dasselbe Fenster: der volle Speicher. Das Parken in der
// Outbox scheitert, und der Aufrufer MUSS das erfahren — sonst hält er einen
// stillen Verlust für eine Zustellung und hakt den Umzug ab.
const OUTBOX_ROOM = `${ICH}:${BEN}`;
const parkEvt = (groupId) => ({
  _t: "group_event", groupId, action: "group_announce",
  groupMeta: { name: "Nachbarn" }, members: [],
  senderDeviceId: ICH, senderName: "Ich", ts: "2026-02-01T00:00:00.000Z",
});
ok(addGroupEventPending(OUTBOX_ROOM, BEN, parkEvt(F_NEU)) === true,
  "ein gelungenes Parken meldet Erfolg");
const echtesSetItem = globalThis.localStorage.setItem;
globalThis.localStorage.setItem = () => {
  const voll = new Error("quota");
  voll.name = "QuotaExceededError";
  voll.code = 22;
  throw voll;
};
const geparkt = addGroupEventPending(OUTBOX_ROOM, BEN, parkEvt("group-1111000011112222dddd"));
globalThis.localStorage.setItem = echtesSetItem;
ok(geparkt === false, "ein am vollen Speicher abgelehntes Parken meldet MISSERFOLG");

// ── 8i. Das Gründer-Gerät kommt nie wieder — ankündigen darf mein Zweitgerät ─
//
// Geht die Ankündigung im Fenster verloren UND startet das Gerät, das umgezogen
// ist, nie wieder (verloren, ersetzt, kaputt), holte sie niemand nach: mein
// eigenes Zweitgerät war dem Umzug längst gefolgt, schwieg aber, weil die
// Rollen-Frage geräte-genau gestellt wurde. Ich schriebe dort in der neuen
// Gruppe, während die Mitglieder in der alten sitzen — dauerhaft (1414ac).
const MEIN_ZWEITES = "MEIN-TABLET";
const GERAETE_LISTE = "aregoland_device_sync_known_devices";

/** Die Lage nach dem Folgen: neue Gruppe da, Gründerin ist ein anderes Gerät. */
function alsGefolgtesGeraet(alt, neu, gruenderGeraet, meineGeraete) {
  store.clear();
  alsGeraet(KONTO, MEIN_ZWEITES);
  initGroupSync();
  store.set(GERAETE_LISTE, JSON.stringify(meineGeraete));
  saveGroupMeta({ id: neu, name: "Wanderclub", createdAt: "2026-01-02T03:04:05.000Z", movedFrom: alt });
  saveGroupMembers(neu, [
    { deviceId: gruenderGeraet, displayName: "Ich", role: "owner" },
    { deviceId: BEN, displayName: "Ben", role: "member" },
  ]);
  beginGroupMove(alt, neu);
  finishGroupMove(alt); // gefolgt, aber niemand hat es je angekündigt
}

const W_ALT = "group-3333000011112222aaaa";
const W_NEU = "group-g" + "3".repeat(24) + "4".repeat(24);

alsGefolgtesGeraet(W_ALT, W_NEU, ICH, [ICH, MEIN_ZWEITES]);
buehne(allGroupMoves().some((m) => m.from === W_ALT && m.done && !m.announced),
  "der Umzug steht als unangekündigt im Buch des Zweitgeräts");
const vomZweiten = pendingGroupMoveAnnouncements(MEIN_ZWEITES);
ok(vomZweiten.length === 1 && vomZweiten[0].from === W_ALT && vomZweiten[0].to === W_NEU,
  "mein Zweitgerät holt die Ankündigung nach, wenn das Gründer-Gerät nicht wiederkommt");

// Und die Gegenrichtung, sonst hieße „es kündigt an" nur „es kündigt alles an":
// bei einer FREMDEN Gruppe ist die Gründerin niemand von uns.
alsGefolgtesGeraet(W_ALT, W_NEU, BEN, [ICH, MEIN_ZWEITES]);
ok(pendingGroupMoveAnnouncements(MEIN_ZWEITES).length === 0,
  "bei einer fremden Gruppe kündigt mein Zweitgerät nichts an");

// Ein Gerät, das NICHT zu meinem Konto gehört, zählt auch dann nicht, wenn es
// als Gründerin eingetragen ist — sonst kündigte ich fremde Gruppen an (S17).
alsGefolgtesGeraet(W_ALT, W_NEU, "FREMDES-HANDY", [ICH, MEIN_ZWEITES]);
ok(pendingGroupMoveAnnouncements(MEIN_ZWEITES).length === 0,
  "ein Gerät ausserhalb meines Kontos macht mich nicht zur Ankündigerin");

// Ohne Gründer-Eintrag gibt es niemanden, in dessen Namen angekündigt würde.
alsGefolgtesGeraet(W_ALT, W_NEU, ICH, [ICH, MEIN_ZWEITES]);
saveGroupMembers(W_NEU, [{ deviceId: BEN, displayName: "Ben", role: "member" }]);
ok(pendingGroupMoveAnnouncements(MEIN_ZWEITES).length === 0,
  "ohne Gründer-Eintrag wird nichts angekündigt");

// ── 8h. Eine gemerkte Kennung zeigt nach dem Umzug nicht ins Leere ─────────
//
// Der Umzug schreibt um, was im Speicher liegt — einen Merker im Bildschirm-
// Zustand kennt er nicht. Der Rückweg aus dem Alltag in den Kreis (11.29) hält
// genau so einen: die Gruppen-Karte, auf die es nach dem Anlegen zurückgeht.
// Läuft dazwischen ein Umzug, gibt es unter der gemerkten Kennung keine Karte
// mehr, und die Rückkehr landet auf einer zugeklappten Liste.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const G_ALT = "group-2222000011112222eeee";
legeBestandsgruppe(G_ALT, "Nachbarschaft", "owner");
const gemerkt = G_ALT; // so, wie der Bildschirm sie sich vor dem Umzug notiert
const G_NEU = (await migrateGroupsToBoundIds(ICH)).find((u) => u.from === G_ALT)?.to ?? "";
buehne(!!G_NEU, "die gemerkte Gruppe ist inzwischen umgezogen");

ok(currentGroupId(gemerkt) === G_NEU,
  "die gemerkte Kennung wird am Buch auf die neue gehoben");
ok(loadPersistedChats().some((c) => c.id === currentGroupId(gemerkt)),
  "und zeigt damit auf eine Karte, die es WIRKLICH gibt");
ok(!loadPersistedChats().some((c) => c.id === gemerkt),
  "unter der gemerkten selbst steht keine Karte mehr — genau das war der Fall");
// Was nie umgezogen ist, kommt unverändert zurück — sonst schöbe die Auflösung
// jeden Merker auf irgendetwas.
ok(currentGroupId(FREMD) === FREMD, "eine nie umgezogene Kennung bleibt, wie sie ist");
ok(currentGroupId(G_NEU) === G_NEU, "eine schon gebundene Kennung zieht nicht weiter");
ok(currentGroupId("") === "", "und ohne Merker gibt es nichts aufzulösen");

// ── 8j. Der ECHTE Empfangs-Weg, ausgeführt statt gelesen (1414ad) ──────────
//
// Hier stand einmal, der Empfangs-Zweig sei nur über Quelltext-Anker zu halten,
// weil er in einem React-Hook liegt. Das stimmt für einen NACHBAU — der misst
// die bequeme Stelle statt der zugesicherten. Für ein HERAUSLÖSEN stimmt es
// nicht (Befund des Testers, 1414ad): der Zweig wird im Wortlaut aus der Datei
// geschnitten, übersetzt und mit den ECHTEN Modulen ausgeführt. Attrappe sind
// allein die beiden React-Setzer, die nichts entscheiden.
//
// Der entscheidende Unterschied zum Anker: passt der Schnitt nicht mehr, WIRFT
// dieser Lauf. Ein Anker, dessen Wortlaut nicht mehr passt, wird still grün.
const ts = (await import("typescript")).default;
const { getPeerIdFromRoomId, resolveGroupSenderName, ownShareableName, ownShareableNameAs } = await import("../src/app/lib/app-helpers.ts");
const { kreisIdentity } = await import("../src/app/lib/identities/kreis-identity.ts");
const { NO_NAME } = await import("../src/app/lib/shareable-name.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const { ownIdentityForRoom } = await import("../src/app/lib/identities/haus-identity.ts");
const { saveFsk } = await import("../src/app/auth/fsk.ts");
const { isSenderAccountBound, isSenderAccountProven, isSenderProvenByActorProof } =
  await import("../src/app/lib/task-invitations.ts");
const { decideNotif } = await import("../src/app/lib/notif-gate.ts");
const gruppenModul = await import("../src/app/lib/menschen-group-members.ts");
const chatModul = await import("../src/app/lib/chats.ts");
const raumModul = await import("../src/app/lib/room-id.ts");
const ankerModul = await import("../src/app/lib/group-founder-binding.ts");
// 1599: Das Gedaechtnis „diese Gruppe habe ich entfernt" — der Empfangs-Zweig
// fragt es gleich zu Beginn ab, also muss es in der Buehne stehen.
const entferntModul = await import("../src/app/lib/group-removal.ts");
// 1730: Wer eine unbekannte Gruppe aufnehmen darf, fragt der Zweig seitdem hier.
const aufnahmeModul = await import("../src/app/lib/group-guardian-admission.ts");
const { parkGroupInvitation, admitIfInvitedByGuardian } = await import("../src/app/lib/group-invitation-apply.ts");

/** Den Empfangs-Zweig aus dem Hook schneiden — Klammern gezählt, nicht geraten. */
function schneideEmpfangsWeg() {
  const quelle = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
  const marke = "manager.onGroupEvent(";
  const start = quelle.indexOf(marke);
  if (start < 0) return "";
  let tiefe = 0;
  for (let i = start + marke.length - 1; i < quelle.length; i++) {
    const c = quelle[i];
    if (c === "(") tiefe++;
    else if (c === ")" && --tiefe === 0) return quelle.slice(start + marke.length, i);
  }
  return "";
}

const empfangsQuelle = schneideEmpfangsWeg();
buehne(empfangsQuelle.length > 1000, "der Empfangs-Zweig ließ sich aus dem Hook schneiden");
const empfangsBausteine = {
  ...gruppenModul, ...chatModul, ...raumModul, ...ankerModul, ...entferntModul, ...aufnahmeModul,
  parkGroupInvitation, admitIfInvitedByGuardian,
  // 1758m: the handler answers with a receipt verdict (1844) — its reasons live in `receipt-verdict.ts`.
  ...(await import("../src/app/lib/receipt-verdict.ts")),
  loadIdentity, ownIdentityForRoom, getPeerIdFromRoomId, resolveGroupSenderName, ownShareableName, ownShareableNameAs, NO_NAME, isSenderAccountBound, isSenderAccountProven,
  isSenderProvenByActorProof, decideNotif,
  // 3509s: the invitation records whether a contact brought the group here.
  isUnknownSender: (await import("../src/app/lib/menschen-unknown.ts")).isUnknownSender,
  followGroupMove, mayAnnounceGroupMove,
  // 2950n: the `left` of the owner takes the handover chain in.
  adoptOwnerHandover: (await import("../src/app/lib/group-ownership.ts")).adoptOwnerHandover,
  // 1705: die Stelle, die eine nicht bestätigte Ankündigung merkt (Card 0.1.80).
  ...(await import("../src/app/lib/group-move-refused.ts")),
  // Die einzigen Attrappen: zwei React-Setzer. Sie entscheiden nichts, sie
  // zeigen nur an — was sie bekämen, prüft dieser Abschnitt nicht.
  setToast: () => {},
  setChatListVersion: () => {},
  // 2038: der Ablehnungs-Zweig fragt nach der Uhr und nach einer vorhandenen
  // Zeile und merkt sich das Ergebnis — alle drei in den Geltungsbereich.
  hasLocalRowFor: (await import("../src/app/lib/app-helpers.ts")).hasLocalRowFor,
  ...(await import("../src/app/lib/group-invite-uncheckable.ts")),
  ...(await import("../src/app/lib/diagnostics.ts")),
  // 2820a: the handler stamps receipts with the device clock (`clockStamp`).
  ...(await import("../src/app/lib/clock-format.ts")),
  // 0.1.78: the invitation path asks whether I was taken out (toast on return).
  groupMembershipEnded: (await import("../src/app/lib/group-membership-ended.ts")).groupMembershipEnded,
  showAppToast: () => {}, i18n: { t: (k) => k },
  // 2950s: the receiver checks a group picture and name from the wire.
  ...(await import("../src/app/lib/group-avatar.ts")),
  // 3382ap: the receiver takes the owner's areas state riding on the group meta.
  ...(await import("../src/app/lib/group-area-gate.ts")),
  // 5192: a group new here asks its members for what it holds.
  ...(await import("../src/app/lib/group-catch-up.ts")),
  // 2950e: a group I was taken out of asks the admission question again.
  ...(await import("../src/app/lib/group-membership-ended.ts")),
};
delete empfangsBausteine.default;
const empfangeGruppenEreignis = new Function(
  ...Object.keys(empfangsBausteine),
  "return " + ts.transpileModule("(" + empfangsQuelle + ")", { compilerOptions: { target: ts.ScriptTarget.ES2020 } })
    .outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "") + ";",
)(...Object.values(empfangsBausteine));
buehne(typeof empfangeGruppenEreignis === "function", "und ließ sich übersetzen und bauen");

/** Bens Gruppe, in der ICH nur Mitglied bin — der Bestand, um den es geht. */
function alsMitgliedInBensGruppe(altId) {
  store.clear();
  alsGeraet(KONTO, ICH);
  initGroupSync();
  initGroupMoveFollow();
  legeBestandsgruppe(altId, "Bens Runde", "member");
}

/** Eine gebundene Kennung, die WIRKLICH zum Konto von `konto` gehört. */
async function gebundeneKennungVon(konto) {
  const merker = store.get(ACCOUNT_KEY_STORE);
  store.set(ACCOUNT_KEY_STORE, JSON.stringify(konto));
  const id = await (await import("../src/app/lib/group-founder-binding.ts")).generateBoundGroupId();
  if (merker === undefined) store.delete(ACCOUNT_KEY_STORE); else store.set(ACCOUNT_KEY_STORE, merker);
  return id;
}

const BEN_KONTO = await neuesKonto();
const EVA = "EVA-HANDY";
const EVA_KONTO = await neuesKonto();

/** Ein `group_announce` bauen, wie es am Draht ankäme — Nachweis inklusive. */
async function baueAnkuendigung({ konto, absender, name, gruppe, movedFrom, mitglieder }) {
  const merker = store.get(ACCOUNT_KEY_STORE);
  store.set(ACCOUNT_KEY_STORE, JSON.stringify(konto));
  const proof = await ankerModul.buildGroupFounderProof({
    groupId: gruppe, founderMemberId: absender, members: mitglieder,
  });
  if (merker === undefined) store.delete(ACCOUNT_KEY_STORE); else store.set(ACCOUNT_KEY_STORE, merker);
  return {
    _t: "group_event", groupId: gruppe, action: "group_announce",
    ...(movedFrom ? { movedFrom } : {}),
    groupMeta: { name, ...(proof ? { founderProof: proof } : {}) },
    members: mitglieder,
    senderDeviceId: absender, senderName: absender, ts: new Date().toISOString(),
  };
}

// FALL A — ein MITGLIED (nicht die Gründerin) kündigt seine EIGENE gebundene
// Gruppe mit `movedFrom` auf Bens Gruppe an. Es darf meinen Bestand nicht
// anfassen; er läge sonst unter einer Kennung, zu der es für mich keine Gruppe
// gibt. Das ist die Prüfung, die KEINE Schreibweise kennt: sie fragt, was
// hinterher dasteht, nicht wie der Aufruf getippt wurde.
const J_ALT = "group-4444000011112222bbbb";
alsMitgliedInBensGruppe(J_ALT);
saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
// 1730: Unter 12 kommt ein Kind seitdem in Gruppen — mit Verwalter nach dessen
// Ja. Die Bühne braucht ein Gerät, das eine unbekannte Gruppe NICHT selbst
// aufnimmt, sonst hieße „keine Karte" hier nur „nicht gefragt": ein Kind-Konto
// ohne Verwalter (derselbe Stand wie beim Kontakt-Scan: es gibt niemanden zu
// fragen).
store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, displayName: "Ich", is_child: true }));
buehne(aufnahmeModul.groupAdmission() === "none", "das Gerät nimmt eine unbekannte Gruppe nicht selbst auf");
const evasGruppe = await gebundeneKennungVon(EVA_KONTO);
await empfangeGruppenEreignis(`${ICH}:${EVA}`, await baueAnkuendigung({
  konto: EVA_KONTO, absender: EVA, name: "Evas Kreis", gruppe: evasGruppe, movedFrom: J_ALT,
  mitglieder: [{ deviceId: EVA, displayName: "Eva", role: "owner" }, { deviceId: ICH, displayName: "Ich", role: "member" }],
}));
ok(loadGroupMeta(J_ALT) !== null, "A: die alte Gruppe steht noch");
ok(loadHistory(J_ALT).length === 2, "A: mein Verlauf liegt noch dort");
ok(loadHistory(evasGruppe).length === 0, "A: unter der fremden Kennung liegt nichts von mir");
ok(groupMovedTo(J_ALT) === "", "A: im Umzugs-Buch steht kein Eintrag");
ok(!loadPersistedChats().some((c) => c.id === evasGruppe), "A: es entsteht keine Karte für die fremde Gruppe");

// FALL B — dieselbe Bühne, aber der ECHTE Umzug von Bens Gruppe durch Ben.
// Ohne diese Richtung hieße Fall A nur „hier kommt sowieso nichts an".
alsMitgliedInBensGruppe(J_ALT);
saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
store.set("aregoland_identity", JSON.stringify({ deviceId: ICH, displayName: "Ich", is_child: true }));
saveGroupMembers(J_ALT, [
  { deviceId: BEN, displayName: "Ben", role: "owner" },
  { deviceId: ICH, displayName: "Ich", role: "member" },
]);
const bensNeueGruppe = await gebundeneKennungVon(BEN_KONTO);
await empfangeGruppenEreignis(`${ICH}:${BEN}`, await baueAnkuendigung({
  konto: BEN_KONTO, absender: BEN, name: "Bens Runde", gruppe: bensNeueGruppe, movedFrom: J_ALT,
  mitglieder: [{ deviceId: BEN, displayName: "Ben", role: "owner" }, { deviceId: ICH, displayName: "Ich", role: "member" }],
}));
ok(loadGroupMeta(J_ALT) === null, "B: die alte Gruppe ist abgebaut");
ok(loadHistory(bensNeueGruppe).length === 2, "B: mein Verlauf ist mitgekommen");
ok(groupMovedTo(J_ALT) === bensNeueGruppe, "B: der Wegweiser steht im Buch");
ok(loadPersistedChats().filter((c) => c.id === J_ALT || c.id === bensNeueGruppe).length === 1,
  "B: es steht genau EINE Karte da");
ok(loadPersistedChats().find((c) => c.id === bensNeueGruppe)?.name === "Bens Runde",
  "B: und sie trägt den sauberen Namen — auch unter Stufe 12 (ein Umzug ist kein Beitritt)");

// ── 8k. Ankündigung vom ZWEITGERÄT bei jemandem ohne Geräte-Liste (1414an) ──
//
// Seit 1414ac kündigt auch das Zweitgerät der Gründerin an. Ob das beim
// Empfänger als UMZUG ankommt, hing daran, dass er die beiden Geräte
// zusammenbringen kann — und dafür gab es nur die geteilte Geräte-Liste, die
// ausschließlich zwischen 1:1-KONTAKTEN reist (`isRosterPeer`; `buildPersonIndex`
// liest allein Kontakt-Listen). Wer die Gründerin nur aus der Gruppe kennt, hat
// sie nie bekommen: dann standen bei ihm zwei gleich heißende Gruppen, die tote
// ohne jeden Unterschied zur lebenden.
//
// Der Beleg im Paket (`movedFromOwner`) macht die Bindung nachprüfbar, ohne
// jemandem etwas glauben zu müssen. Gefahren wird das hier am ECHTEN
// Empfangs-Weg, mit ECHTEN Schlüsseln und einer ECHTEN Beglaubigung.
const { deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");

/** Ein Gerät, dessen Kennung sich WIRKLICH aus seinem Schlüssel ableitet. */
async function echtesGeraet(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const roh = await deriveDeviceIdFromJwk(publicKeyJwk);
  return { deviceId: roh.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase(), publicKeyJwk, privateKeyJwk, displayName: name };
}

/** Die Konto-Beglaubigung dieses Geräts — über den echten Erzeuger, nicht nachgebaut. */
async function beglaubigung(geraet, konto) {
  store.clear();
  store.set(ACCOUNT_KEY_STORE, JSON.stringify(konto));
  store.set("aregoland_identity", JSON.stringify({ ...geraet, keyType: "jwk" }));
  return await ensureAccountKeyCert({ allowTouch: true });
}

const ANNA_KONTO = await neuesKonto();
const EVA_KONTO2 = await neuesKonto();
const annaHandy = await echtesGeraet("Annas Handy");
const annaTablet = await echtesGeraet("Annas Tablet");
const annaCert = await beglaubigung(annaHandy, ANNA_KONTO);
buehne(!!annaCert, "die Beglaubigung von Annas Handy steht");

/** Annas Tablet, frisch: Konto-Liste mit dem Handy samt seiner Beglaubigung. */
function alsAnnasTablet(cert) {
  store.clear();
  store.set(ACCOUNT_KEY_STORE, JSON.stringify(ANNA_KONTO));
  store.set("aregoland_identity", JSON.stringify({ ...annaTablet, keyType: "jwk" }));
  store.set("aregoland_account_devices", JSON.stringify([
    { deviceId: annaHandy.deviceId, publicKeyJwk: annaHandy.publicKeyJwk, ...(cert ? { accountKeyCert: cert } : {}) },
    { deviceId: annaTablet.deviceId, publicKeyJwk: annaTablet.publicKeyJwk },
  ]));
}

// Annas neue Gruppe — an IHR Konto gebunden, mit ihrem echten Gründer-Nachweis.
alsAnnasTablet(annaCert);
const annaNeu = await (await import("../src/app/lib/group-founder-binding.ts")).generateBoundGroupId();
const annaMitglieder = [
  { deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" },
  { deviceId: BEN, displayName: "Ben", role: "member" },
];
const annaNachweis = await ankerModul.buildGroupFounderProof({
  groupId: annaNeu, founderMemberId: annaHandy.deviceId, members: annaMitglieder,
});
buehne(!!annaNachweis, "Annas Gründer-Nachweis für die neue Gruppe steht");

const X_ALT = "group-5555000011112222dddd";
const SPORT_ALT = "group-7777000011112222abcd";   // Annas ZWEITE alte Gruppe (Sportgruppe)

/** Die Bewilligung, wie Annas Tablet sie baut — Konto-Unterschrift + Beleg. */
async function bewilligung(alt, ankuendiger) {
  alsAnnasTablet(annaCert);
  return await buildGroupMoveProof({
    movedFrom: alt, newGroupId: annaNeu, announcer: ankuendiger, ownerDeviceId: annaHandy.deviceId,
  });
}
const tabletBewilligung = await bewilligung(X_ALT, annaTablet.deviceId);
buehne(!!tabletBewilligung?.signature, "die Bewilligung des Tablets steht");
ok((await buildGroupMoveProof({
  movedFrom: X_ALT, newGroupId: annaNeu, announcer: annaTablet.deviceId, ownerDeviceId: "IRGENDEIN-GERAET",
})) === undefined, "für ein Gerät ausserhalb der eigenen Konto-Liste gibt es keine Bewilligung");

// Und der Fall, an dem seit 1414bn der ganze Schnitt hängt: der Eintrag ist da,
// aber OHNE Beglaubigung (Fingerabdruck-Konto vor dem Einrichtungs-Touch). Dann
// gibt es keine Bewilligung — und weil der Personen-Index draußen ist, kommt die
// Ankündigung des Zweitgeräts bei niemand Fremdem mehr an. Steht so in der Card;
// die Zeile hier hält fest, dass es wirklich an der Beglaubigung liegt und nicht
// am fehlenden Eintrag.
alsAnnasTablet(undefined);   // dieselbe Konto-Liste, nur ohne Beglaubigung
ok((await buildGroupMoveProof({
  movedFrom: X_ALT, newGroupId: annaNeu, announcer: annaTablet.deviceId, ownerDeviceId: annaHandy.deviceId,
})) === undefined, "ohne Beglaubigung des Gründer-Geräts gibt es keine Bewilligung");
alsAnnasTablet(annaCert);
ok(!!(await buildGroupMoveProof({
  movedFrom: X_ALT, newGroupId: annaNeu, announcer: annaTablet.deviceId, ownerDeviceId: annaHandy.deviceId,
}))?.signature, "mit Beglaubigung sehr wohl — es liegt an ihr, nicht am Eintrag");

/** Ben kennt Anna NUR aus der Gruppe — kein Kontakt, keine Geräte-Liste. */
function alsBenOhneGeraeteListe() {
  store.clear();
  alsGeraet(KONTO, BEN);
  initGroupSync();
  initGroupMoveFollow();
  // Erwachsen — sonst hinge der Fall an der Stufen-Schranke statt an der Bindung.
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  legeBestandsgruppe(X_ALT, "Nachbarn", "member");
  saveGroupMembers(X_ALT, [
    { deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" },
    { deviceId: BEN, displayName: "Ben", role: "member" },
  ]);
}

/** Eine Ankündigung, wie sie am Draht ankäme. */
const einladung = ({ von, alt = X_ALT, proof }) => ({
  _t: "group_event", groupId: annaNeu, action: "group_announce", movedFrom: alt,
  ...(proof ? { movedFromProof: proof } : {}),
  groupMeta: { name: "Nachbarn", founderProof: annaNachweis },
  members: annaMitglieder,
  senderDeviceId: von, senderName: "Anna", ts: new Date().toISOString(),
});

// OHNE Bewilligung — der Zustand des Testers aus 1414an: zwei gleich heißende Karten.
alsBenOhneGeraeteListe();
await empfangeGruppenEreignis(`${BEN}:${annaTablet.deviceId}`, einladung({ von: annaTablet.deviceId }));
const ohneKarten = loadPersistedChats().filter((c) => c.id === X_ALT || c.id === annaNeu);
ok(ohneKarten.length === 2 && ohneKarten.every((c) => c.name === "Nachbarn"),
  "ohne Bewilligung stünden zwei gleich heißende Gruppen da — das war 1414an");

// MIT Bewilligung — der Umzug kommt an, obwohl Ben Annas Geräte nicht kennt.
alsBenOhneGeraeteListe();
await empfangeGruppenEreignis(`${BEN}:${annaTablet.deviceId}`,
  einladung({ von: annaTablet.deviceId, proof: tabletBewilligung }));
ok(loadGroupMeta(X_ALT) === null, "mit Bewilligung baut Ben die alte Gruppe ab");
ok(loadHistory(annaNeu).length === 2, "sein Verlauf zieht mit");
ok(groupMovedTo(X_ALT) === annaNeu, "der Wegweiser steht im Buch");
ok(loadPersistedChats().filter((c) => c.id === X_ALT || c.id === annaNeu).length === 1,
  "und es steht genau EINE Karte da — keine zweite, gleich heißende");

// ── 8k-b. Der Angriff des Testers: eine echte Ankündigung UMLEITEN (1414ay) ──
//
// Ben bekommt Annas echte Ankündigung — mit ihrem echten Nachweis und ihrer
// echten Bewilligung. Er baut daraus ein eigenes Paket an Caro: dieselbe neue
// Gruppe, derselbe Nachweis, dieselbe Bewilligung, nur `movedFrom` zeigt auf
// Annas ANDERE alte Gruppe. Er fälscht nichts und sendet unter seinem Namen.
// Vorher räumte das bei Caro die Sportgruppe ab und schob ihren Inhalt in
// Annas Gruppe — dauerhaft, denn die Kennung ist danach im Buch verbraucht.
/** Caro: in BEIDEN alten Gruppen Annas, ohne Kenntnis von Annas Geräten. */
function alsCaro() {
  store.clear();
  alsGeraet(KONTO, "CARO-HANDY");
  initGroupSync();
  initGroupMoveFollow();
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  for (const [id, name] of [[X_ALT, "Nachbarn"], [SPORT_ALT, "Sportgruppe"]]) {
    legeBestandsgruppe(id, name, "member");
    saveGroupMembers(id, [
      { deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" },
      { deviceId: BEN, displayName: "Ben", role: "member" },
      { deviceId: "CARO-HANDY", displayName: "Caro", role: "member" },
    ]);
  }
}

alsCaro();
buehne(loadHistory(SPORT_ALT).length === 2, "Caros Sportgruppe steht mit Verlauf");
await empfangeGruppenEreignis(`CARO-HANDY:${BEN}`,
  einladung({ von: BEN, alt: SPORT_ALT, proof: tabletBewilligung }));
ok(loadGroupMeta(SPORT_ALT) !== null, "UMLEITUNG: Caros Sportgruppe steht noch");
ok(loadHistory(SPORT_ALT).length === 2, "UMLEITUNG: ihr Verlauf liegt noch dort");
ok(loadHistory(annaNeu).length === 0, "UMLEITUNG: nichts davon ist in Annas Gruppe gelandet");
ok(groupMovedTo(SPORT_ALT) === "", "UMLEITUNG: die Kennung ist nicht im Buch verbraucht");

// Dieselbe Bewilligung, unverändert weitergereicht — nur der Absender ist Ben.
alsCaro();
await empfangeGruppenEreignis(`CARO-HANDY:${BEN}`,
  einladung({ von: BEN, alt: X_ALT, proof: tabletBewilligung }));
ok(loadGroupMeta(X_ALT) !== null,
  "eine weitergereichte Bewilligung trägt beim falschen Absender nicht");

// Ben unterschreibt selbst — mit SEINEM Konto über Annas Gruppe.
alsCaro();
const BEN_KONTO2 = await neuesKonto();
store.set(ACCOUNT_KEY_STORE, JSON.stringify(BEN_KONTO2));
store.set("aregoland_account_devices", JSON.stringify([
  { deviceId: annaHandy.deviceId, publicKeyJwk: annaHandy.publicKeyJwk, accountKeyCert: annaCert },
]));
const bensEigene = await buildGroupMoveProof({
  movedFrom: SPORT_ALT, newGroupId: annaNeu, announcer: BEN, ownerDeviceId: annaHandy.deviceId,
});
alsCaro();
await empfangeGruppenEreignis(`CARO-HANDY:${BEN}`,
  einladung({ von: BEN, alt: SPORT_ALT, proof: bensEigene }));
ok(loadGroupMeta(SPORT_ALT) !== null,
  "eine Bewilligung mit dem FALSCHEN Konto-Schlüssel trägt nicht");

// EIN FREMDES KONTO, das alles selbst unterschreibt. Eva legt eine eigene
// gebundene Gruppe an — deren Anker ist IHR Schlüssel, ihr Gründer-Nachweis geht
// also auf, und sie kann die Umzugs-Unterschrift über (ihre Gruppe, MEINE alte
// Gruppe, sie selbst) mühelos leisten. Was sie NICHT kann: eine Beglaubigung von
// Annas Gerät auf ihren Konto-Schlüssel. Genau das hält hier — die Unterschrift
// allein sagt nur „irgendein Konto behauptet etwas über eine fremde Gruppe".
const EVA_GERAET = "EVA-HANDY";
const EVA_KONTO3 = await neuesKonto();
store.clear();
store.set(ACCOUNT_KEY_STORE, JSON.stringify(EVA_KONTO3));
store.set("aregoland_identity", JSON.stringify({ deviceId: EVA_GERAET, displayName: "Eva" }));
const evaGruppe = await (await import("../src/app/lib/group-founder-binding.ts")).generateBoundGroupId();
const evaMitglieder = [
  { deviceId: EVA_GERAET, displayName: "Eva", role: "owner" },
  { deviceId: "CARO-HANDY", displayName: "Caro", role: "member" },
];
const evaNachweis = await ankerModul.buildGroupFounderProof({
  groupId: evaGruppe, founderMemberId: EVA_GERAET, members: evaMitglieder,
});
store.set("aregoland_account_devices", JSON.stringify([
  { deviceId: annaHandy.deviceId, publicKeyJwk: annaHandy.publicKeyJwk, accountKeyCert: annaCert },
]));
const evaBewilligung = await buildGroupMoveProof({
  movedFrom: SPORT_ALT, newGroupId: evaGruppe, announcer: EVA_GERAET, ownerDeviceId: annaHandy.deviceId,
});
buehne(!!evaNachweis && !!evaBewilligung?.signature,
  "Evas Gruppe und ihre selbst unterschriebene Bewilligung stehen");

alsCaro();
await empfangeGruppenEreignis(`CARO-HANDY:${EVA_GERAET}`, {
  _t: "group_event", groupId: evaGruppe, action: "group_announce", movedFrom: SPORT_ALT,
  movedFromProof: evaBewilligung,
  groupMeta: { name: "Sportgruppe", founderProof: evaNachweis },
  members: evaMitglieder,
  senderDeviceId: EVA_GERAET, senderName: "Eva", ts: new Date().toISOString(),
});
ok(loadGroupMeta(SPORT_ALT) !== null, "FREMDES KONTO: Caros Sportgruppe steht noch");
ok(loadHistory(SPORT_ALT).length === 2, "FREMDES KONTO: ihr Verlauf liegt noch dort");
ok(loadHistory(evaGruppe).length === 0, "FREMDES KONTO: nichts ist in Evas Gruppe gelandet");
ok(groupMovedTo(SPORT_ALT) === "", "FREMDES KONTO: die Kennung ist nicht verbraucht");

// Und die Gegenrichtung, damit „trägt nicht" nicht bloß „hier kommt nichts an"
// heißt: mit der richtigen Bewilligung für die Sportgruppe geht es sehr wohl.
const echteFuerSport = await bewilligung(SPORT_ALT, annaTablet.deviceId);
alsCaro();
await empfangeGruppenEreignis(`CARO-HANDY:${annaTablet.deviceId}`,
  einladung({ von: annaTablet.deviceId, alt: SPORT_ALT, proof: echteFuerSport }));
ok(loadGroupMeta(SPORT_ALT) === null && loadHistory(annaNeu).length === 2,
  "mit der richtigen Bewilligung zieht die Sportgruppe sehr wohl um");

// ── 8k-c. Der zweite Weg in dasselbe Zimmer: der Personen-Index (1414bn) ────
//
// Der Angriff oben ist zu — aber `mayAnnounceGroupMove` sagte auf DREI Wegen
// ja, und einer davon war nicht unterschrieben: Grund (2) fragte den
// PERSONEN-INDEX. Der wird aus den Geräte-Listen gebaut, die KONTAKTE über den
// Draht teilen, und ein Gerät, das mir selbst noch nie eine Liste geschickt
// hat, wird dort ohne Widerspruch einsortiert (das Veto in `person-identity.ts`
// verlangt `listedBy.has(dev)` — Annas Liste erreicht Caro ja nie, sie sind
// keine Kontakte). Also: Ben trägt Annas Gerät in SEINE eigene Konto-Liste —
// Kennung und Schlüssel stehen in jedem Gruppen-Paket —, teilt sie über den
// echten Weg, und darf danach Annas Umzüge ankündigen. OHNE eine einzige
// Unterschrift. Befund des Testers (1414bn), dieselbe abgeräumte Gruppe wie in
// 8k-b, nur durch eine Tür, die älter ist als dieses ganze Deckblatt.
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { buildPersonIndex } = await import("../src/app/lib/person-identity.ts");

const BEN_KONTO3 = await neuesKonto();
const benEcht = await echtesGeraet("Bens Handy");
const CARO_C = "CARO-HANDY";   // 8l führt denselben Wert später als `CARO`

// Bens Liste ist ECHT: sein Schlüssel, seine Unterschrift, der echte Erzeuger.
// Gelogen ist allein der Inhalt — genau das, was eine Behauptung ausmacht.
store.clear();
store.set(ACCOUNT_KEY_STORE, JSON.stringify(BEN_KONTO3));
store.set("aregoland_identity", JSON.stringify({ ...benEcht, keyType: "jwk" }));
store.set("aregoland_account_devices", JSON.stringify([
  { deviceId: benEcht.deviceId, publicKeyJwk: benEcht.publicKeyJwk, isMain: true },
  { deviceId: annaHandy.deviceId, publicKeyJwk: annaHandy.publicKeyJwk },   // die Lüge
]));
const bensListe = await buildMyDeviceRosterMessage();
buehne(!!bensListe && bensListe.devices.some((d) => d.deviceId === annaHandy.deviceId),
  "Bens echt unterschriebene Liste behauptet Annas Gerät");

/** Caro: beide alten Gruppen Annas — Ben ist ihr KONTAKT, Anna nicht. */
function alsCaroMitKontaktBen() {
  store.clear();
  alsGeraet(KONTO, CARO_C);
  initGroupSync();
  initGroupMoveFollow();
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  store.set("aregoland_contacts", JSON.stringify([
    { deviceId: benEcht.deviceId, displayName: "Ben", publicKeyJwk: benEcht.publicKeyJwk,
      addedAt: "2026-01-01T00:00:00.000Z" },
  ]));
  for (const [id, name] of [[X_ALT, "Nachbarn"], [SPORT_ALT, "Sportgruppe"]]) {
    legeBestandsgruppe(id, name, "member");
    saveGroupMembers(id, [
      { deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" },
      { deviceId: benEcht.deviceId, displayName: "Ben", role: "member" },
      { deviceId: CARO_C, displayName: "Caro", role: "member" },
    ]);
  }
}

// Die Bühne muss den Schaden HERSTELLEN können, sonst misst sie nichts (1414bg):
// erst wenn Caro die Liste wirklich annimmt UND ihr Index die beiden wirklich
// zusammenführt, sagt ein grüner Lauf danach etwas über die Berechtigung.
alsCaroMitKontaktBen();
buehne(await handleIncomingDeviceRoster(benEcht.deviceId, bensListe) === true,
  "Caro nimmt Bens Liste an — er ist ihr Kontakt, die Liste ist echt signiert");
const caroIndex = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
buehne(caroIndex.personIdOf(annaHandy.deviceId) === caroIndex.personIdOf(benEcht.deviceId),
  "und ihr Personen-Index führt Anna und Ben zusammen — die Behauptung sitzt");

await empfangeGruppenEreignis(`${CARO_C}:${benEcht.deviceId}`, {
  _t: "group_event", groupId: annaNeu, action: "group_announce", movedFrom: SPORT_ALT,
  groupMeta: { name: "Nachbarn", founderProof: annaNachweis },
  members: annaMitglieder,
  senderDeviceId: benEcht.deviceId, senderName: "Ben", ts: new Date().toISOString(),
});
ok(loadGroupMeta(SPORT_ALT) !== null, "PERSONEN-INDEX: Caros Sportgruppe steht noch");
ok(loadHistory(SPORT_ALT).length === 2, "PERSONEN-INDEX: ihr Verlauf liegt noch dort");
ok(loadHistory(annaNeu).length === 0, "PERSONEN-INDEX: nichts ist in Annas Gruppe gelandet");
ok(groupMovedTo(SPORT_ALT) === "", "PERSONEN-INDEX: die Kennung ist nicht im Buch verbraucht");

// Gegenrichtung im SELBEN Aufbau, mit der behaupteten Liste an Ort und Stelle —
// sonst hieße „trägt nicht" nur „hier kommt sowieso nichts mehr an".
const sportBewilligung = await bewilligung(SPORT_ALT, annaTablet.deviceId);
alsCaroMitKontaktBen();
await handleIncomingDeviceRoster(benEcht.deviceId, bensListe);
await empfangeGruppenEreignis(`${CARO_C}:${annaTablet.deviceId}`,
  einladung({ von: annaTablet.deviceId, alt: SPORT_ALT, proof: sportBewilligung }));
ok(loadGroupMeta(SPORT_ALT) === null && loadHistory(annaNeu).length === 2,
  "PERSONEN-INDEX: Annas ECHTE Ankündigung derselben Gruppe kommt weiter an");

// Und der Rest von Grund (2), der BLEIBT: BEIDE Kennungen aus MEINER eigenen
// Konto-Liste. Die füllt der Geräte-Abgleich aus der Konto-Registry, sie ist
// nichts, was mir jemand über den Draht behaupten kann. Gebraucht wird sie ab
// dem dritten eigenen Gerät: A zieht um, B folgt und kündigt an, C hat die alte
// Gruppe noch mit A als Gründer-Eintrag — und B kann die Bewilligung nicht
// bauen, weil es As Beglaubigung nicht zur Hand hat.
function alsAnnasDrittesGeraet(eigeneListe) {
  store.clear();
  store.set(ACCOUNT_KEY_STORE, JSON.stringify(ANNA_KONTO));
  store.set("aregoland_identity", JSON.stringify({ deviceId: "ANNA-PC", displayName: "Anna" }));
  initGroupSync();
  initGroupMoveFollow();
  saveFsk({ level: 18, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  store.set("aregoland_device_sync_known_devices", JSON.stringify(eigeneListe));
  legeBestandsgruppe(SPORT_ALT, "Sportgruppe", "member");
  saveGroupMembers(SPORT_ALT, [
    { deviceId: annaHandy.deviceId, displayName: "Anna", role: "owner" },
    { deviceId: "ANNA-PC", displayName: "Anna", role: "member" },
  ]);
}

alsAnnasDrittesGeraet([annaHandy.deviceId, annaTablet.deviceId]);
await empfangeGruppenEreignis(`ANNA-PC:${annaTablet.deviceId}`,
  einladung({ von: annaTablet.deviceId, alt: SPORT_ALT }));   // OHNE Bewilligung
ok(loadGroupMeta(SPORT_ALT) === null,
  "EIGENE GERÄTE: mein drittes Gerät folgt der Ankündigung meines zweiten, auch ohne Bewilligung");
ok(loadHistory(annaNeu).length === 2, "EIGENE GERÄTE: sein Verlauf zieht mit");

// Ein Gerät allein reicht nicht: steht der ABSENDER nicht in meiner eigenen
// Konto-Liste, trägt der Grund nicht — sonst wäre er nur der Personen-Index
// unter anderem Namen.
alsAnnasDrittesGeraet([annaHandy.deviceId]);
await empfangeGruppenEreignis(`ANNA-PC:${annaTablet.deviceId}`,
  einladung({ von: annaTablet.deviceId, alt: SPORT_ALT }));
ok(loadGroupMeta(SPORT_ALT) !== null,
  "EIGENE GERÄTE: ein Absender ausserhalb meiner Konto-Liste trägt nicht");

// ── 8l. Zwei GERÄTE kündigen denselben Umzug an (1414am) ───────────────────
//
// „Die Doppelung ist folgenlos" stand hier auf einer Messung, die eine ANDERE
// Frage beantwortet hat (der CEO hat es gesehen, 1414am): gemessen war der
// Nachschlag vom SELBEN Gerät bei einem späteren Start. Seit 1414ac kündigen
// aber ZWEI Geräte an, jedes mit seinem eigenen Spiegel — und ob das dasselbe
// ist, war nie geprüft. Es ist nicht dasselbe: die Ankündigung des Zweitgeräts
// muss erst gebunden werden, und genau daran hing 1414an.
//
// Hier steht darum die Frage, die wirklich gestellt war: **zwei Geräte, beide
// Reihenfolgen, jedes mit eigenem Stand — was findet der Empfänger danach vor?**
const handyBewilligung = await bewilligung(X_ALT, annaHandy.deviceId);
buehne(!!handyBewilligung?.signature, "die Bewilligung des Handys steht");
const handyEinladung = () => einladung({ von: annaHandy.deviceId, proof: handyBewilligung });
const tabletEinladung = () => einladung({ von: annaTablet.deviceId, proof: tabletBewilligung });

/** Was nach beiden Ankündigungen dasteht — in der gegebenen Reihenfolge. */
async function nachBeidenAnkuendigungen(reihenfolge) {
  alsBenOhneGeraeteListe();
  for (const bauen of reihenfolge) {
    const evt = bauen();
    await empfangeGruppenEreignis(`${BEN}:${evt.senderDeviceId}`, evt);
  }
  return {
    karten: loadPersistedChats().filter((c) => c.id === X_ALT || c.id === annaNeu),
    verlauf: loadHistory(annaNeu),
    alteDa: loadGroupMeta(X_ALT) !== null,
    mitglieder: loadGroupMembers(annaNeu).map((m) => m.deviceId).sort().join(","),
  };
}

for (const [name, reihenfolge] of [
  ["Handy zuerst, Tablet danach", [handyEinladung, tabletEinladung]],
  ["Tablet zuerst, Handy danach", [tabletEinladung, handyEinladung]],
]) {
  const stand = await nachBeidenAnkuendigungen(reihenfolge);
  ok(stand.karten.length === 1 && stand.karten[0].id === annaNeu,
    `${name}: genau EINE Karte, und zwar die lebende`);
  ok(stand.karten[0]?.name === "Nachbarn", `${name}: mit sauberem Namen`);
  ok(!stand.alteDa, `${name}: die alte Gruppe ist weg`);
  ok(stand.verlauf.length === 2, `${name}: der Verlauf steht EINMAL da (${stand.verlauf.length})`);
  ok(stand.mitglieder === [annaHandy.deviceId, BEN].sort().join(","),
    `${name}: die Mitglieder-Liste ist vollständig — niemand fällt heraus`);
}

// Und der Fall, den der CEO eigentlich meinte: die beiden Geräte haben NICHT
// denselben Stand. Das Tablet kennt Caro noch nicht — es schickt seine ältere
// Liste mit seinem älteren Nachweis. Danach darf Caro bei Ben nicht fehlen:
// `heals` fragt nach dem Stempel, nicht nach dem Alter der Liste, und ein
// älterer Stempel darf einen neueren Stand nicht überschreiben.
const CARO = "CARO-HANDY";
const mitCaro = [...annaMitglieder, { deviceId: CARO, displayName: "Caro", role: "member" }];
// Mit ANNAS Konto-Schlüssel bauen — sonst geht der Anker der Gruppe nicht auf.
const merkerKonto = store.get(ACCOUNT_KEY_STORE);
store.set(ACCOUNT_KEY_STORE, JSON.stringify(ANNA_KONTO));
const nachweisMitCaro = await ankerModul.buildGroupFounderProof({
  groupId: annaNeu, founderMemberId: annaHandy.deviceId, members: mitCaro,
  issuedAt: (annaNachweis.issued_at ?? Date.now()) + 60_000,
});
if (merkerKonto === undefined) store.delete(ACCOUNT_KEY_STORE); else store.set(ACCOUNT_KEY_STORE, merkerKonto);
buehne(!!nachweisMitCaro && nachweisMitCaro.issued_at > annaNachweis.issued_at,
  "der Nachweis des Handys ist der jüngere");
const handyMitCaro = () => ({
  ...handyEinladung(), members: mitCaro,
  groupMeta: { name: "Nachbarn", founderProof: nachweisMitCaro },
});
const veraltet = await nachBeidenAnkuendigungen([handyMitCaro, tabletEinladung]);
ok(veraltet.mitglieder.includes(CARO),
  `Caro bleibt drin, obwohl das Tablet danach seinen älteren Stand schickt (${veraltet.mitglieder})`);
ok(veraltet.karten.length === 1, "und es steht weiter genau EINE Karte da");

// Und andersherum: erst der ältere Stand des Tablets, dann der jüngere des
// Handys. Caro muss ankommen — sonst hielte ein früher gesetzter Stempel den
// neueren Stand draußen.
const nachgereicht = await nachBeidenAnkuendigungen([tabletEinladung, handyMitCaro]);
ok(nachgereicht.mitglieder.includes(CARO),
  `Caro kommt auch nach, wenn der ältere Stand zuerst da war (${nachgereicht.mitglieder})`);
ok(nachgereicht.karten.length === 1, "auch dann steht genau EINE Karte da");

// ── 8m. Der VERSAND, ausgeführt statt gelesen (1414ci) ──────────────────────
//
// Der Haken „dieser Umzug ist angekündigt" IST die P5-Zusage dieses Deckblatts.
// Fällt er zu früh, greift kein Start je wieder auf, was im Fenster
// verlorenging: die Gründerin schreibt in der neuen Gruppe, alle anderen sitzen
// in der alten, und niemand merkt es.
//
// Gehalten haben ihn bis hierher FÜNF Quelltext-Anker — und der Tester hat
// gezeigt, dass sie die falsche Frage stellen (1414ci). Sie prüfen, dass die
// Zeilen DASTEHEN und in welcher Reihenfolge; nicht, dass der Wert trägt. Eine
// einzige eingeschobene Zeile mit einem Grund, den ein Mensch wirklich hätte:
//
//     let angekuendigt = await announceNewGroup(move.to, move.from);
//     angekuendigt = true;   // „das doppelte Ankündigen nervt"
//
// … kam durch alle fünf hindurch — 228 ok, 0 fail, eslint 0 Fehler. Danach
// fällt der Haken bedingungslos und der Zustand aus 1414s ist zurück.
//
// Darum wird der Versand jetzt AUSGEFÜHRT, in zwei Stücken:
//
//   (A) `groupFanoutServed` — die Auskunft selbst: wer gilt als versorgt?
//       (bis 1758m `settleGroupFanout`; seitdem faehrt die Tuer die Zeile, und
//       die Auskunft wird an ihrem Ergebnis abgelesen)
//   (B) `runGroupMoves` aus `App.tsx` — hängt der Haken wirklich an dieser
//       Auskunft?
//
// Die Aufteilung ist nicht kosmetisch: **nur (B) fängt den Mutanten oben.** (A)
// allein bliebe grün, weil der Mutant den Rückgabewert erst hinterher
// überschreibt. Wer diesen Abschnitt später kürzt, muss (B) behalten.

const { groupFanoutServed, dispatchNameGated } = await import("../src/app/lib/group-fanout.ts");
const { deliver } = await import("../src/app/lib/delivery-pipeline.ts");
const { groupEventKey } = await import("../src/app/lib/group-event-pending.ts");
const { buildGroupRecipients } = await import("../src/app/lib/app-helpers.ts");

// ── (A) Die Auskunft: wer gilt als versorgt? ────────────────────────────────
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const V_ID = "group-g" + "4".repeat(24) + "5".repeat(24);
saveGroupMeta({ id: V_ID, name: "Versand", createdAt: "2026-01-02T03:04:05.000Z" });
const vEmpfaenger = [
  { deviceId: BEN, roomId: "room-ben" },
  { deviceId: CARO, roomId: "room-caro" },
];
const vEvt = {
  _t: "group_event", groupId: V_ID, action: "meta_updated",
  senderDeviceId: ICH, senderName: "Ich", ts: "2026-01-02T03:04:06.000Z",
};
const vZiele = vEmpfaenger.map((r) => ({ deviceId: r.deviceId }));
const vIds = vEmpfaenger.map((r) => r.deviceId);
// Das Ergebnis der Tuer, wie `deliver` es liefert: wen sie hatte, wen die
// Leitung nicht nahm, wen sie vorgemerkt hat.
const vAus = (targets, pending, parked) => ({ targets, pendingDeviceIds: pending, parkedDeviceIds: parked });

ok(groupFanoutServed(vEmpfaenger, vAus(vZiele, [], [])) === true,
  "beide erreicht → jeder ist versorgt");
ok(groupFanoutServed(vEmpfaenger, vAus(vZiele, vIds, vIds)) === true,
  "beide offline, aber geparkt → auch versorgt (die Outbox IST das Netz)");
ok(groupFanoutServed(vEmpfaenger, vAus([{ deviceId: BEN }], [], [])) === false,
  "für einen hatte die Tuer gar kein Ziel → NICHT versorgt");
// Und der Fall, für den die Auskunft überhaupt gebaut wurde: das Parken
// scheitert am vollen Speicher. Dann liegt das Ereignis NIRGENDS.
ok(groupFanoutServed(vEmpfaenger, vAus(vZiele, vIds, [BEN])) === false,
  "ein Parken, das der volle Speicher abgelehnt hat, zählt NICHT als versorgt");
ok(groupFanoutServed(vEmpfaenger, vAus(vZiele, [], [BEN, CARO])) === true,
  "1758m: zugestellt und weiter vorgemerkt (wartet auf die Quittung) → versorgt");

// ── (B) Hängt der Haken an dieser Auskunft? ─────────────────────────────────
//
// `runGroupMoves` wird im Wortlaut aus `App.tsx` geschnitten, übersetzt und
// ausgeführt — dieselbe Bauform wie 8j. Passt der Schnitt nicht mehr, WIRFT
// dieser Lauf; ein Anker, dessen Wortlaut nicht mehr passt, wird still grün.
//
// Gestellt sind allein die beiden Sende-Funktionen und der Sprach-Aufschlag.
// Das ist kein Ausweichen, sondern der Aufbau: Die Frage dieses Stücks lautet
// nicht „stimmt die Auskunft" (das ist (A)), sondern „was macht der Lauf mit
// ihr". Dafür MUSS sie steuerbar sein.
function schneideUmzugsLauf() {
  const quelle = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
  const marke = "const runGroupMoves = useCallback(";
  const start = quelle.indexOf(marke);
  if (start < 0) return "";
  let tiefe = 0;
  for (let i = start + marke.length - 1; i < quelle.length; i++) {
    const c = quelle[i];
    if (c === "(") tiefe++;
    else if (c === ")" && --tiefe === 0) {
      // Zwischen den Klammern steht die Funktion UND Reacts Abhängigkeitsliste.
      // Letztere fällt weg — sie ist Buchhaltung des Rahmens, nicht Verhalten.
      return quelle.slice(start + marke.length, i).replace(/,\s*\[[^\]]*\]\s*$/, "");
    }
  }
  return "";
}

const umzugsQuelle = schneideUmzugsLauf();
buehne(umzugsQuelle.includes("markGroupMoveAnnounced(") && umzugsQuelle.includes("announceNewGroup("),
  "der Umzugs-Lauf ließ sich aus App.tsx schneiden");

let vProtokoll;
function baueUmzugsLauf(einladungVersorgt, umbenennungVersorgt) {
  vProtokoll = { einladungen: [], umbenennungen: [] };
  const bausteine = {
    identity: null,                       // fällt auf loadIdentity() zurück
    loadIdentity,
    ownShareableName,
    dispatchNameGated, // 3005e: senderName per recipient
    groupMovesRunning: { current: false },
    migrateGroupsToBoundIds,
    pendingGroupMoveAnnouncements,
    markGroupMoveAnnounced,
    loadGroupMembers,
    buildGroupRecipients,
    announceNewGroup: async (to, from) => {
      vProtokoll.einladungen.push({ to, from });
      return einladungVersorgt;
    },
    dispatchGroupEvent: async (_me, evt, empfaenger) => {
      vProtokoll.umbenennungen.push({ auf: evt.groupId, name: evt.groupMeta?.name, an: empfaenger.length });
      return umbenennungVersorgt;
    },
    i18n: { t: () => " (umgezogen)" },
  };
  return new Function(
    ...Object.keys(bausteine),
    "return " + ts.transpileModule("(" + umzugsQuelle + ")", { compilerOptions: { target: ts.ScriptTarget.ES2020 } })
      .outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "") + ";",
  )(...Object.values(bausteine));
}
buehne(typeof baueUmzugsLauf(true, true) === "function", "und ließ sich übersetzen und bauen");

/** Eine Gruppe, die gerade umgezogen ist und von der noch niemand weiß. */
async function umgezogenUndStumm(alt) {
  store.clear();
  alsGeraet(KONTO, ICH);
  initGroupSync();
  legeBestandsgruppe(alt, "Nachbarn", "owner");
  const neu = (await migrateGroupsToBoundIds(ICH)).find((u) => u.from === alt)?.to ?? "";
  buehne(!!neu && pendingGroupMoveAnnouncements(ICH).length === 1,
    "die Gruppe ist umgezogen und steht als unangekündigt im Buch");
  return neu;
}

// 1. Alles versorgt → der Haken fällt, und zwar genau einmal.
const W1 = "group-1111aaaa2222bbbb3333";
await umgezogenUndStumm(W1);
await baueUmzugsLauf(true, true)();
ok(vProtokoll.einladungen.length === 1 && vProtokoll.umbenennungen.length === 1,
  "der Lauf verschickt Einladung UND Umbenennung");
ok(vProtokoll.umbenennungen[0].auf === W1,
  "die Umbenennung geht auf die ALTE Kennung — sie ist das Einzige, was eine alte Fassung erfährt");
ok(pendingGroupMoveAnnouncements(ICH).length === 0,
  "ist beides versorgt, fällt der Haken");
ok(allGroupMoves().some((m) => m.from === W1 && m.done && m.announced),
  "und steht so im Buch");

// 2. Die EINLADUNG ist nicht versorgt → kein Haken, und die Umbenennung geht
//    gar nicht erst raus. Eine umbenannte alte Gruppe ohne die neue daneben
//    sagt „woanders weiter" und lässt offen, wohin (P14).
//
//    DAS ist die Zeile, die den Mutanten des Testers fängt: mit
//    `angekuendigt = true` fiele hier der Haken und die Umbenennung ginge raus.
const W2 = "group-4444aaaa5555bbbb6666";
await umgezogenUndStumm(W2);
await baueUmzugsLauf(false, true)();
ok(vProtokoll.einladungen.length === 1, "die Einladung wurde versucht");
ok(vProtokoll.umbenennungen.length === 0,
  "kam sie nicht durch, geht die Umbenennung gar nicht erst raus");
ok(pendingGroupMoveAnnouncements(ICH).length === 1,
  "und der Haken fällt NICHT — der nächste Start versucht es erneut");
ok(allGroupMoves().some((m) => m.from === W2 && m.done && !m.announced),
  "das Buch trennt beide Stufen: hier umgezogen, aber nicht angekündigt");

// 3. Die Einladung kam an, die UMBENENNUNG stolpert → auch dann kein Haken.
//    Fängt einen Mutanten, der erst hinter der Umbenennung abhakt.
const W3 = "group-7777aaaa8888bbbb9999";
await umgezogenUndStumm(W3);
await baueUmzugsLauf(true, false)();
ok(vProtokoll.umbenennungen.length === 1, "die Umbenennung wurde versucht");
ok(pendingGroupMoveAnnouncements(ICH).length === 1,
  "stolpert sie, kostet das den Haken — nicht die Einladung");

// 4. Und der zweite Anlauf holt es nach, statt es liegen zu lassen.
await baueUmzugsLauf(true, true)();
ok(pendingGroupMoveAnnouncements(ICH).length === 0,
  "der nächste Start holt die Ankündigung nach");
ok(vProtokoll.einladungen.length === 1 && vProtokoll.einladungen[0].from === W3,
  "und zwar für genau diesen Umzug");

// ── (C) Die NAHT: gibt der Mantel in App.tsx die Auskunft wirklich weiter? ──
//
// (A) misst die Auskunft, (B) misst, was der Umzugs-Lauf mit ihr macht — dazwischen
// liegt der dünne `dispatchGroupEvent`-Mantel in `App.tsx`, der beides verbindet.
// Er hing bis hierher an einem Anker (`return settleGroupFanout(evt, recipients,
// results,`), und der Tester hat dessen Grenze gemessen: toter Code DAVOR
// (`return true;`) lässt die verankerte Zeile stehen und kommt durch — 245 ok,
// 0 fail. Danach meldet der Mantel für jeden Empfänger Erfolg, der Haken fällt
// bedingungslos, und der P5-Ausfall aus 1414s ist zurück; nur durch die kürzere
// Tür als beim Mutanten oben.
//
// Der Mantel wird darum ebenfalls geschnitten und ausgeführt. Gestellt ist hier
// allein die LEITUNG (`manager`, Signier-Schlüssel, Weck-Ruf) — `settleGroupFanout`
// ist die ECHTE Funktion, denn genau ihre Auskunft soll ankommen. Umgekehrt zu
// (B): dort war die Auskunft gestellt, weil die Frage lautete „was macht der Lauf
// mit ihr"; hier lautet sie „kommt sie überhaupt heraus".
function schneideVersandMantel() {
  const quelle = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
  const marke = "const dispatchGroupEvent = useCallback(";
  const start = quelle.indexOf(marke);
  if (start < 0) return "";
  let tiefe = 0;
  for (let i = start + marke.length - 1; i < quelle.length; i++) {
    const c = quelle[i];
    if (c === "(") tiefe++;
    else if (c === ")" && --tiefe === 0) {
      return quelle.slice(start + marke.length, i).replace(/,\s*\[[^\]]*\]\s*$/, "");
    }
  }
  return "";
}

const mantelQuelle = schneideVersandMantel();
// Die Bühnen-Zeile fragt NUR, ob der Schnitt den richtigen Mantel erwischt hat
// (`sendGroupEvent` ist das, was er mit der Leitung tut) — ausdrücklich NICHT,
// ob er `settleGroupFanout` noch aufruft. Das ist die Frage, die die Prüfzeilen
// darunter beantworten, und sie gehört nicht in die Bühne: sonst bräche der Lauf
// bei einem Mantel, der immer Erfolg meldet, mit „der Schnitt ging nicht" ab —
// laut zwar, aber mit der falschen Diagnose, und der Suchende hielte den Prüflauf
// für kaputt statt den Code. Gemessen: mit der alten, zu strengen Bühnen-Zeile
// meldete genau dieser Mutant `BÜHNE STEHT NICHT`; jetzt sind es 2 rot am
// Verhalten, mit dem Grund im Klartext.
buehne(mantelQuelle.includes("sendGroupEvent("),
  "der Versand-Mantel ließ sich aus App.tsx schneiden");
// Und er holt seine Ziele dort, wo es seit 1825y Ausweise gibt: im Live-Fanout.
// Die Bühne fragt danach, weil die Bausteine unten NAMENTLICH eingesetzt werden
// — greift der Mantel zu einem anderen Namen, fiele der Lauf sonst mit einem
// ReferenceError um, und der Suchende hielte den Prüflauf für kaputt statt den
// Code (derselbe Grund wie bei der Zeile darüber).
buehne(mantelQuelle.includes('deliver("group-timeline"'),
  "…und faehrt die Zeile `group-timeline` durch die Zustell-Tuer (1758m)");

let mProtokoll;
function mantelBausteine(ergebnisse, quittiert = false) {
  return {
    manager: {
      connect: (roomId) => { mProtokoll.verbunden.push(roomId); },
      peerSupportsGroupTimelineAck: () => quittiert,
      sendGroupEvent: async ({ perMemberRoomIds }) => {
        mProtokoll.gesendet++;
        // Die Leitung antwortet nur über Empfänger, die sie auch bekommen hat.
        return ergebnisse.filter((e) => perMemberRoomIds.some((r) => r.deviceId === e.deviceId));
      },
    },
    getSigningKey: () => "signier-schluessel",
    // 1758m: Der Mantel faehrt die Zeile `group-timeline` durch die ECHTE
    // Zustell-Tuer — vormerken vorab, raeumen je Ziel, wecken — mit der ECHTEN
    // Warteschlange, und liest die Auskunft ECHT ab (`groupFanoutServed`).
    // Gemessen werden soll, was wirklich herauskommt, nicht ein Nachbau. Der
    // Weck-Ruf selbst bleibt gestellt (er ginge sonst ins Netz).
    deliver,
    groupFanoutServed,
    addGroupEventPending,
    removeGroupEventPending,
    groupEventKey,
    waker: () => ({ deviceId: ICH, publicKeyJwk: {}, signingKey: "signier-schluessel" }),
    sendDeliveryWake: (_wer, ziel) => { mProtokoll.geweckt.push(ziel.deviceId); },
  };
}
function baueVersandMantel(ergebnisse, quittiert = false) {
  mProtokoll = { verbunden: [], gesendet: 0, geweckt: [] };
  const bausteine = mantelBausteine(ergebnisse, quittiert);
  return new Function(
    ...Object.keys(bausteine),
    "return " + ts.transpileModule("(" + mantelQuelle + ")", { compilerOptions: { target: ts.ScriptTarget.ES2020 } })
      .outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "") + ";",
  )(...Object.values(bausteine));
}
buehne(typeof baueVersandMantel([]) === "function", "und ließ sich übersetzen und bauen");

store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const M_ID = "group-g" + "6".repeat(24) + "7".repeat(24);
saveGroupMeta({ id: M_ID, name: "Mantel", createdAt: "2026-01-02T03:04:05.000Z" });
const mIch = { deviceId: ICH, displayName: "Ich", publicKeyJwk: {} };
const mEmpfaenger = [
  { deviceId: BEN, roomId: "room-ben" },
  { deviceId: CARO, roomId: "room-caro" },
];
const mEvt = {
  _t: "group_event", groupId: M_ID, action: "meta_updated",
  senderDeviceId: ICH, senderName: "Ich", ts: "2026-01-02T03:04:06.000Z",
};
const mErgebnis = (zugestellt) => mEmpfaenger.map((r) => ({ deviceId: r.deviceId, delivered: zugestellt }));

// 1. Alles zugestellt → der Mantel meldet Erfolg, und er hat die Leitung
//    wirklich benutzt (verbinden, senden) statt die Antwort zu erfinden.
ok(await baueVersandMantel(mErgebnis(true))(mIch, mEvt, mEmpfaenger) === true,
  "alles zugestellt → der Mantel meldet versorgt");
ok(mProtokoll.verbunden.length === 2 && mProtokoll.gesendet === 2,
  "und hat dafür beide Paar-Leitungen verbunden und je Mitglied einmal gesendet (1758m: die Tuer sendet je Ziel)");

// 2. Für einen Empfänger kommt gar kein Ergebnis zurück. 1758m: das heißt „die
//    Leitung hat nicht genommen" — und weil die Tuer VORAB vorgemerkt hat, ist
//    er trotzdem versorgt und wird geweckt. Die Zeile, die die Naht gegen toten
//    Code hält (`return true;` davor), ist jetzt der volle Speicher unten: nur
//    dort MUSS der Mantel „nicht versorgt" weitergeben.
ok(await baueVersandMantel([{ deviceId: BEN, delivered: true }])(mIch, mEvt, mEmpfaenger) === true
   && mProtokoll.geweckt.length === 1 && mProtokoll.geweckt[0] === CARO,
  "kam für einen Empfänger gar kein Ergebnis: vorab vorgemerkt → versorgt, und genau er wird geweckt");

// 3. Offline, aber geparkt → versorgt, und jeder Nicht-Erreichte wird geweckt.
//    Die zweite Zeile hält den Weck-Rückruf: er wird im Mantel gebaut, nicht in
//    `settleGroupFanout` — ein Mantel, der ihn verschluckt, bliebe sonst grün.
ok(await baueVersandMantel(mErgebnis(false))(mIch, mEvt, mEmpfaenger) === true,
  "offline, aber geparkt → versorgt (die Outbox IST das Netz)");
ok(mProtokoll.geweckt.length === 2 && mProtokoll.geweckt.includes(BEN) && mProtokoll.geweckt.includes(CARO),
  "und beide Nicht-Erreichten bekommen ihren Weck-Ruf durch den Mantel");

// 4. 1758/1846: DER ABBRUCH MITTEN IM AUFFAECHERN. `sendGroupEvent` kehrt gar
//    nicht zurueck — die App ist weg (Android beendet sie). `settleGroupFanout`
//    laeuft damit nie; wer erst DORT vormerkt, hat fuer NIEMANDEN etwas gemerkt,
//    und ein Austritt oder Rauswurf ist still verschwunden (**P16**). Gemessen
//    am echten Mantel und der echten Warteschlange.
const mRaeume = [mRaum(ICH, BEN), mRaum(ICH, CARO)];
mRaeume.forEach((raum) => { while (loadGroupEventPending(raum).length) removeGroupEventPending(raum, loadGroupEventPending(raum)[0].key); });
ok(mRaeume.every((raum) => loadGroupEventPending(raum).length === 0), "Vorbedingung: die Warteschlangen sind leer");
let mAbbruch = false;
try {
  mProtokoll = { verbunden: [], gesendet: 0, geweckt: [] };
  const abbruch = mantelBausteine([]);
  abbruch.manager.sendGroupEvent = async () => { throw new Error("app beendet"); };
  await new Function(
    ...Object.keys(abbruch),
    "return " + ts.transpileModule("(" + mantelQuelle + ")", { compilerOptions: { target: ts.ScriptTarget.ES2020 } })
      .outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "") + ";",
  )(...Object.values(abbruch))(mIch, mEvt, mEmpfaenger);
} catch { mAbbruch = true; }
ok(mAbbruch, "Vorbedingung: die Sendung bricht mitten im Auffaechern ab");
ok(mRaeume.every((raum) => loadGroupEventPending(raum).some((x) => x.evt?.groupId === M_ID)),
  "1846: trotzdem liegt fuer JEDEN Empfaenger ein Eintrag — vorgemerkt wurde vor dem Senden");

// 4. Und die Gegenrichtung zu (2): das abgelehnte Parken kommt durch denselben
//    Mantel zurück. Ohne diese Zeile misst (2) nur „irgendein false".
const mEchtesSetItem = globalThis.localStorage.setItem;
globalThis.localStorage.setItem = () => {
  const voll = new Error("quota"); voll.name = "QuotaExceededError"; voll.code = 22; throw voll;
};
let mVoll;
try { mVoll = await baueVersandMantel(mErgebnis(false))(mIch, mEvt, mEmpfaenger); }
finally { globalThis.localStorage.setItem = mEchtesSetItem; }
ok(mVoll === false, "ein am vollen Speicher abgelehntes Parken meldet der Mantel als NICHT versorgt");

// ── 9. Quelltext-Anker: der Empfangs-Weg glaubt `movedFrom` nicht (S17) ─────
//
// Diese Prüfung liest den Quelltext, weil der Zweig im React-Empfänger sitzt und
// hier nicht auszuführen ist. Sie hält genau die eine Bedingung fest, an der
// alles hängt: die Berechtigung wird im EIGENEN Spiegel der ALTEN Gruppe
// nachgeschlagen, nicht dem Paket geglaubt. Fiele sie weg, könnte jedes
// Mitglied eine eigene gebundene Gruppe gründen, `movedFrom` daraufsetzen und
// mir damit den ganzen Bestand einer fremden Gruppe in seine eigene ziehen.
const handlerSrc = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
const umzugsZweig = handlerSrc.slice(
  handlerSrc.indexOf("const movedFrom = typeof evt.movedFrom"),
  handlerSrc.indexOf("followGroupMove(movedFrom, evt.groupId);"),
);
warnPoint(umzugsZweig.length > 0, "der Umzugs-Zweig steht im Empfangs-Weg");
warnPoint(umzugsZweig.includes("loadGroupMembers(movedFrom)") && umzugsZweig.includes("role === 'owner'"),
  "die Gründer-Einträge kommen aus MEINEM Spiegel der alten Gruppe, nicht aus dem Paket (S17)");
warnPoint(umzugsZweig.includes("verdict.proof.founder_account_key_jwk"),
  "und der Konto-Schlüssel aus dem GEPRÜFTEN Nachweis, nicht aus dem rohen Paket");
warnPoint(umzugsZweig.includes("mayAnnounceGroupMove"),
  "die ganze Berechtigungs-Frage steht in EINER Funktion, nicht als Riegel-Reihe im Zweig");
warnPoint(umzugsZweig.includes("verdict.kind === 'accept'"),
  "und nur, wenn der Nachweis für die NEUE Kennung aufgeht");
warnPoint(umzugsZweig.includes("!isBoundGroupId(movedFrom)"),
  "eine schon gebundene Kennung zieht nicht um");
// REIHENFOLGE IM EMPFANGS-WEG (1414e/1414f). Sie war einmal andersherum und
// hat zwei Fehler getragen, darum steht sie hier fest:
//   Rechte- und Stufen-Schranke → Meta anlegen → Umzug → Spiegel → Karte.
// Läuft der Umzug VOR den Schranken, verschiebt ein abgewiesenes Paket trotzdem
// meinen Bestand — er läge dann unter einer Kennung, zu der es keine Gruppe
// gibt. Läuft er VOR der Meta, kann er seinen `movedFrom`-Stempel nicht setzen,
// und das Zweitgerät des Mitglieds erfährt nie vom Umzug.
const iSchranke = handlerSrc.indexOf("if (!groupKnown && !admitIfInvitedByGuardian(evt.groupId, evt.senderDeviceId, transportPeer)) {");
const iMeta = handlerSrc.indexOf("if (evt.groupMeta && !loadGroupMeta(evt.groupId)) {");
const iUmzug = handlerSrc.indexOf("if (isMove) followGroupMove(movedFrom, evt.groupId);");
const iSpiegel = handlerSrc.indexOf("if (loadGroupMembers(evt.groupId).length === 0) {");
warnPoint(iSchranke >= 0 && iMeta >= 0 && iUmzug >= 0 && iSpiegel >= 0,
  "die vier Stationen des Empfangs-Wegs stehen alle im Quelltext");
warnPoint(iSchranke < iMeta && iMeta < iUmzug && iUmzug < iSpiegel,
  "Schranke → Meta → Umzug → Spiegel, in dieser Reihenfolge");
// UND ES IST DER EINZIGE UMZUGS-AUFRUF (Befund des Testers, 1414t). Die
// Reihenfolge oben prüft nur die STELLE der bekannten Zeile. Ein zweiter Aufruf
// in anderer Schreibweise weiter oben lief daran vorbei, und der Anker blieb
// grün — ausgerechnet bei der einzigen Sicherung dafür, dass ein abgewiesenes
// Paket den Bestand nicht verschiebt. Gezählt statt verortet: gibt es nur einen,
// muss es der geprüfte sein (die bekannte Zeile enthält ja einen).
const umzugsAufrufe = handlerSrc.split("followGroupMove(").length - 1;
warnPoint(umzugsAufrufe === 1,
  `es gibt GENAU EINEN Umzugs-Aufruf im Empfangs-Weg (gefunden: ${umzugsAufrufe}) — ein zweiter liefe an der Reihenfolge vorbei`);
warnPoint(/\.\.\.\(isMove \? \{ movedFrom \} : \{\}\)/.test(handlerSrc),
  "die neue Meta trägt beim Umzug `movedFrom` — sonst folgt das Zweitgerät des Mitglieds nie");
warnPoint(/const groupKnown = [^;]*\|\| isMove;/.test(handlerSrc),
  "ein Umzug zählt als bekannte Gruppe — sonst bliebe ein Mitglied unter Stufe 12 in der alten zurück");
// Der Karten-Name wird IMMER aus der Meta nachgezogen, nicht nur beim Anlegen.
const iKarteNeu = handlerSrc.indexOf("const chatWasNew = !loadPersistedChats().find((c) => c.id === evt.groupId);");
const iKarteSchreiben = handlerSrc.indexOf("savePersistedChat({", iKarteNeu);
const iToast = handlerSrc.indexOf("if (chatWasNew) {", iKarteNeu);
warnPoint(iKarteNeu >= 0 && iKarteSchreiben >= 0 && iToast >= 0 && iKarteSchreiben < iToast,
  "die Karte wird geschrieben, bevor sich der Weg an chatWasNew teilt");
// Und zwar UNBEDINGT: zwischen dem Merker und dem Schreiben darf keine
// Bedingung stehen. Ohne diese Zeile hielte der Anker auch ein
// `if (chatWasNew) savePersistedChat(…)` für richtig — dann hinge der Name
// wieder am Anlegen, und der Umzugs-Zusatz bliebe auf der lebenden Gruppe.
warnPoint(!/\bif\s*\(/.test(handlerSrc.slice(iKarteNeu, iKarteSchreiben)),
  "der Karten-Name wird IMMER aus der Meta nachgezogen, nicht nur beim Anlegen der Karte");

// REIHENFOLGE DES VERSANDS (1414e): erst die Einladung, dann die Umbenennung.
// Andersherum benennt das Mitglied seine alte Karte um, und der gleich darauf
// folgende Umzug schiebt GENAU DIESE Karte auf die neue Kennung — danach trägt
// die lebende Gruppe den Zusatz „(umgezogen)".
const appSrc = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
const iLauf = appSrc.indexOf("for (const move of pendingGroupMoveAnnouncements(me.deviceId)) {");
const iEinladung = appSrc.indexOf("await announceNewGroup(move.to, move.from);", iLauf);
const iUmbenennen = appSrc.indexOf("kreis.movedAwaySuffix", iLauf);
warnPoint(iLauf >= 0 && iEinladung >= 0 && iUmbenennen >= 0,
  "der Umzugs-Lauf verschickt Einladung und Umbenennung");
warnPoint(iEinladung < iUmbenennen,
  "die Einladung geht VOR der Umbenennung raus — sonst reist der Umzugs-Zusatz mit auf die lebende Gruppe");

// DER HAKEN FÄLLT ZULETZT (1414s). Angekündigt wird aus dem Buch, nicht aus dem
// Rückgabewert des Umzugs — und abgehakt erst, wenn BEIDE Sendungen versorgt
// sind. Stünde der Haken davor oder ungeprüft da, wäre die Einladung wieder ein
// Einmal-Schuss: was im Fenster verlorengeht, griffe kein Start je wieder auf.
//
// ACHTUNG, die Rollen haben sich seit 1414ci gedreht: Die SICHERUNG ist jetzt
// Abschnitt 8m, der `runGroupMoves` ausführt. Die Anker hier sind nur noch die
// schnelle Reißleine — sie prüfen, dass die Zeilen DASTEHEN, nicht dass ihr Wert
// trägt, und genau daran ist der Tester vorbeigekommen (`angekuendigt = true;`
// dahinter: alle fünf blieben grün). Wer eine dieser Zeilen anfasst, misst 8m —
// nicht diesen Block. Ausgebaut werden sie deshalb trotzdem nicht: eine Lage,
// die heute nichts allein fängt, ist morgen die einzige, die noch steht (1414bl).
const iHaken = appSrc.indexOf("markGroupMoveAnnounced(move.from);", iLauf);
warnPoint(iHaken > iEinladung && iHaken > iUmbenennen,
  "der Haken fällt NACH Einladung und Umbenennung, nicht davor");
warnPoint(/if \(angekuendigt\) markGroupMoveAnnounced\(move\.from\);/.test(appSrc),
  "und nur, wenn beide wirklich versorgt sind — nicht bedingungslos");
warnPoint(appSrc.split("markGroupMoveAnnounced(").length - 1 === 1,
  "es gibt genau EINE Stelle, die abhakt — kein zweiter Weg am Nachweis vorbei (dieselbe Lücke wie 1414t)");
// Und die Auskunft, an der dieser Haken hängt: ein Parken, das der volle
// Speicher abgelehnt hat, zählt nicht als versorgt.
//
// Diese Auskunft steht seit 1484 in `group-fanout.ts` (`settleGroupFanout`) und
// nicht mehr in `App.tsx` — der Fanout ist dorthin gezogen, damit sein
// Empfänger-Kreis messbar wird. Der Anker ist mitgezogen, nicht gelockert:
// gemessen wird weiter dieselbe Zeile, nur an ihrem neuen Ort. Dass `App.tsx`
// sie wirklich benutzt, hält die Gegenprobe darunter.
const fanoutSrc = readFileSync(new URL("../src/app/lib/group-fanout.ts", import.meta.url), "utf8");
// 1758m: das Parken macht die Tuer (`park` gibt zurück, ob es gelang), die
// Auskunft liest am Ergebnis ab, ob JEDER nicht Erreichte wirklich vorgemerkt ist.
warnPoint(/outcome\.parkedDeviceIds\.includes\(r\.deviceId\)/.test(fanoutSrc) && /recipients\.every\(/.test(fanoutSrc),
  "die Auskunft liest, OB das Parken gelungen ist, und verlangt es für JEDEN Empfänger");
warnPoint(/park: \(t, ack\) => addGroupEventPending\(t\.roomId, t\.deviceId, evt, ack\)/.test(appSrc),
  "und der Mantel reicht der Tuer das Ergebnis des Parkens durch (kein stilles Ja)");
// 1661 (Schritt D): der zweite Wert heißt hier seit dem Umhängen `targets` — die
// Ziel-Menge kommt jetzt aus der Zeile `group-timeline` statt roh aus dem
// Parameter. Gefragt wird darum nach der FORM (dieselbe Menge, an die gesendet
// wurde, und dieselben Ergebnisse), nicht nach dem Namen: ein Anker, der bei
// einer Umbenennung ausschlägt, wird beim nächsten fremden Umbau weggeklickt
// statt gelesen (1575c). Die Zusage selbst ist unberührt — App.tsx gibt weiter
// genau diese Auskunft zurück.
warnPoint(/return groupFanoutServed\(recipients, out\);/.test(appSrc),
  "und `dispatchGroupEvent` in App.tsx gibt genau diese Auskunft zurück (sonst hinge der Anker in der Luft)");

// DER BELEG WIRD BEIGELEGT (1414an). Der Empfangs-Weg wird oben ausgeführt, der
// VERSAND nicht — dass die Einladung den Beleg überhaupt mitnimmt, hält darum
// ein Anker. Ohne ihn wäre die ganze Kette gebaut und nie benutzt.
warnPoint(/\.\.\.\(bewilligung \? \{ movedFromProof: bewilligung \} : \{\}\)/.test(appSrc),
  "die Umzugs-Einladung legt die Bewilligung bei");
warnPoint(/announcer: me\.deviceId/.test(appSrc),
  "und trägt MICH als Ankündiger ein — eine weitergereichte Bewilligung trägt darum nicht");

// DER GEMERKTE RÜCKWEG WIRD AUFGELÖST (11.29). Auch hier gezählt statt verortet:
// ein zweiter Weg, der den Merker ohne Auflösung setzt, liefe an einer reinen
// Vorkommens-Prüfung vorbei — dieselbe Lücke wie 1414t.
const merkerAufrufe = appSrc.split("setKreisInitialOpenGroupId(").slice(1).map((s) => s.slice(0, 40));
const ohneBuch = merkerAufrufe.filter((arg) => !arg.startsWith("null") && !arg.startsWith("currentGroupId("));
warnPoint(merkerAufrufe.length > 0, "der Rückweg-Merker wird überhaupt gesetzt");
warnPoint(ohneBuch.length === 0,
  `jede Stelle, die den Rückweg-Merker SETZT, fragt vorher das Umzugs-Buch (ohne: ${JSON.stringify(ohneBuch)})`);

// Und der Gegen-Anker am Speicher: die Absicht steht VOR dem Schieben im Buch.
const moveSrc = readFileSync(new URL("../src/app/lib/group-move.ts", import.meta.url), "utf8");
const eigenerUmzug = moveSrc.slice(moveSrc.indexOf("async function moveOwnGroup"), moveSrc.indexOf("export function followGroupMove"));
warnPoint(eigenerUmzug.indexOf("beginGroupMove(") < eigenerUmzug.indexOf("moveGroupContentLocal("),
  "die Absicht steht im Buch, BEVOR der erste Inhalt geschoben wird");
warnPoint(eigenerUmzug.indexOf("finishGroupMove(") > eigenerUmzug.indexOf("purgeGroupContentLocal("),
  "und wird erst abgehakt, wenn die alte Kennung leer ist");
warnPoint(moveSrc.includes("deleteGroupMetaLocalOnly("),
  "die alte Kennung wird OHNE Lösch-Notiz an die anderen Geräte abgebaut");
warnPoint(!/deleteGroupMeta\(/.test(moveSrc.split("deleteGroupMetaLocalOnly(").join("")),
  "und nirgends über den Weg MIT Lösch-Notiz — der wäre ein Wettlauf mit dem Neuzugang");

// `moveGroupContentLocal` deckt dieselbe Liste ab wie das Räumen — sonst laufen
// die beiden auseinander und ein Topf bleibt beim Umzug leise liegen.
const teardownSrc = readFileSync(new URL("../src/app/lib/group-teardown.ts", import.meta.url), "utf8");
const purge = teardownSrc.slice(teardownSrc.indexOf("export function purgeGroupContentLocal"), teardownSrc.indexOf("export function removeGroupForMe"));
const move = moveSrc.slice(moveSrc.indexOf("export function moveGroupContentLocal"), moveSrc.indexOf("async function moveOwnGroup"));
for (const [raeumt, zieht] of [
  ["removeGroupMomentsLocal", "moveGroupMomentsLocal"],
  ["removeGroupPinboardLocal", "moveGroupPinboardLocal"],
  ["removeGroupPollsLocal", "moveGroupPollsLocal"],
  ["removeGroupBringListsLocal", "moveGroupBringListsLocal"],
  ["removeGroupFoodOffersLocal", "moveGroupFoodOffersLocal"],
  ["removeGroupTimetableLocal", "moveGroupTimetableLocal"],
  ["removeGroupCostsLocal", "moveGroupCostsLocal"],
  ["removeGroupBudgetLocal", "moveGroupBudgetLocal"],
  ["removeGroupAreaState", "moveGroupAreaState"],
  ["removeGroupSettings", "moveGroupSettings"],
  ["deleteAttachmentsForGroup", "moveAttachmentsForGroup"],
]) {
  warnPoint(!purge.includes(raeumt) || move.includes(zieht),
    `was das Räumen mitnimmt (${raeumt}), zieht der Umzug auch um (${zieht})`);
}

// ── 10. UMZUG VOM ERSATZGERÄT (1450 Schritt B) ──────────────────────────────
//
// Wer sein Handy ersetzt, konnte seine eigene Bestandsgruppe bis hierher NIE
// mehr umziehen: der Umzug fragte geräte-genau (`isGroupOwner`), und der
// Gründer-Eintrag nennt das Gerät, an dem die Gruppe entstand. Die Gruppe
// behielt ihren Phantom-Bootstrap (11.35) dauerhaft — obwohl das Konto jederzeit
// eine gültige gebundene Kennung erzeugen könnte (vom Tester gemessen, 1450:
// `A2 kann eine gebundene Kennung würfeln: true`).
//
// Die Enge war ein RIEGEL gegen den Doppel-Umzug, kein Ziel: solange die
// Ziel-Kennung GEWÜRFELT wurde, hätte jedes Gerät der Gründerin dieselbe Gruppe
// auf eine EIGENE Kennung gezogen. Der Riegel sitzt jetzt an der Kennung selbst
// — sie wird aus dem Konto-Schlüssel ABGELEITET (`deriveBoundGroupIdFor`), also
// kommen alle Geräte desselben Kontos auf dieselbe, ohne sich abzusprechen.

const A1 = "A1-ALTES-HANDY";   // hat gegründet, ist ersetzt worden
const A2 = "A2-ERSATZ";        // Ersatzgerät, hat A1 nie getroffen
const EIGENE_GERAETE = "aregoland_device_sync_known_devices";

/**
 * Eine Bestandsgruppe, deren Gründer-Eintrag ein ANDERES Gerät nennt als das,
 * an dem wir gerade sitzen. `meineGeraete` ist die eigene Konto-Geräte-Liste —
 * die Quelle, über die die konto-weite Eigentümer-Frage den Eintrag erreicht.
 */
function alsGeraetMitFremdemGruenderEintrag(id, ichBin, gruender, meineGeraete, konto = KONTO) {
  store.clear();
  alsGeraet(konto, ichBin);
  store.set(EIGENE_GERAETE, JSON.stringify(meineGeraete));
  initGroupSync();
  legeBestandsgruppe(id, "Kegelclub", "owner");
  saveGroupMembers(id, [
    { deviceId: gruender, displayName: "Ich", role: "owner" },
    { deviceId: BEN, displayName: "Ben", role: "member" },
  ]);
}

const K_ALT = "group-6666000011112222ffff";

// (a) Der Fall selbst: A2 sitzt vor der Gruppe, die A1 gegründet hat.
alsGeraetMitFremdemGruenderEintrag(K_ALT, A2, A1, [A1]);
buehne(loadGroupMeta(K_ALT) !== null && loadGroupMembers(K_ALT).length === 2,
  "die Bestandsgruppe steht am Ersatzgerät");
buehne(loadGroupMembers(K_ALT).find((m) => m.deviceId === A2) === undefined,
  "und das Ersatzgerät steht NICHT selbst als Mitglied drin — sonst wäre der Fall gar nicht der gemessene");

const vomErsatz = await migrateGroupsToBoundIds(A2);
ok(vomErsatz.length === 1 && vomErsatz[0]?.from === K_ALT,
  `das Ersatzgerät zieht die Gruppe seines Kontos um (fand ${vomErsatz.length})`);
const K_NEU = vomErsatz[0]?.to ?? "";
ok(isBoundGroupId(K_NEU), `die neue Kennung trägt den Anker (${K_NEU})`);
ok(loadGroupMeta(K_ALT) === null && loadGroupMembers(K_ALT).length === 0,
  "die alte Kennung ist am Ersatzgerät abgebaut");
ok(loadHistory(K_NEU).length === 2 && loadHistory(K_ALT).length === 0,
  "der Bestand ist mitgekommen");

// Der Anker gehört MEINEM Konto. Ohne diesen Halt wäre auch ein Umzug auf eine
// Kennung mit fremdem oder leerem Anker „erfolgreich" — ein Umzug ins Nichts.
ok(await isMyBoundGroup(K_NEU) === true,
  "der Anker der neuen Kennung gehört dem Konto des Ersatzgeräts");

// Und der Bootstrap ist wirklich zu — das ist der ganze Zweck des Umzugs.
const ersatzMeta = loadGroupMeta(K_NEU);
const ersatzUrteil = await evaluateGroupFounderBinding({
  groupId: K_NEU,
  members: loadGroupMembers(K_NEU).map((m) => ({ deviceId: m.deviceId, displayName: m.displayName, role: m.role })),
  proof: ersatzMeta?.founderProof,
});
ok(ersatzUrteil.kind === "accept",
  "der Gründer-Nachweis des Ersatzgeräts geht gegen den Anker auf — der Phantom-Bootstrap ist zu");
ok(ersatzUrteil.kind === "accept" && ersatzUrteil.ownerMemberId === A1,
  "er benennt weiter den GRÜNDER-Eintrag (A1), nicht das Gerät, das umgezogen hat");

// Ankündigen muss es auch dürfen — ein Umzug, von dem die Mitglieder nie
// erfahren, ist der gespaltene Zustand (P5), nicht die Reparatur.
const ersatzAnkuendigung = pendingGroupMoveAnnouncements(A2);
ok(ersatzAnkuendigung.length === 1 && ersatzAnkuendigung[0]?.to === K_NEU,
  "das Ersatzgerät darf seinen eigenen Umzug auch ankündigen");

// (b) DIE GEGENRICHTUNG — sonst hieße „es zieht um" nur „es zieht alles um".
// Ein Gründer-Eintrag, der NICHT zu meinem Konto gehört, bleibt liegen. Die
// Geräte-Liste ist hier bewusst nicht leer: eine leere ließe nicht erkennen, ob
// die Zeile den Eintrag prüft oder bloß nie eine Liste zu fassen bekommt.
alsGeraetMitFremdemGruenderEintrag(K_ALT, A2, "FREMDES-HANDY", [A1]);
const fremderGruender = await migrateGroupsToBoundIds(A2);
ok(fremderGruender.length === 0,
  `eine Gruppe, deren Gründer-Gerät nicht zu meinem Konto gehört, zieht nicht um (zog ${fremderGruender.length})`);
ok(loadGroupMeta(K_ALT) !== null && !groupMovedTo(K_ALT),
  "… und steht unverändert da, ohne Eintrag im Buch");

// (c) ZWEI GERÄTE, EINE GRUPPE — der Grund, warum die Enge da war.
// Beide Geräte meines Kontos ziehen dieselbe Bestandsgruppe um, ohne
// voneinander zu wissen: das Umzugs-Buch ist lokal und reist nicht. Sie MÜSSEN
// auf derselben Kennung landen, sonst läge der Bestand danach auf zwei Gruppen.
alsGeraetMitFremdemGruenderEintrag(K_ALT, A2, A1, [A1]);
const zielA2 = (await migrateGroupsToBoundIds(A2))[0]?.to ?? "";
alsGeraetMitFremdemGruenderEintrag(K_ALT, A1, A1, [A2]);   // dasselbe Konto, das Gründer-Gerät selbst
const zielA1 = (await migrateGroupsToBoundIds(A1))[0]?.to ?? "";
ok(!!zielA1 && zielA1 === zielA2,
  `beide Geräte meines Kontos landen auf DERSELBEN Kennung (${zielA1} / ${zielA2})`);
ok(loadGroupMeta(zielA1) !== null && loadHistory(zielA1).length === 2,
  "und beim zweiten liegt der Bestand vollständig unter genau dieser Kennung");
ok(loadGroupMeta(K_ALT) === null && !!groupMovedTo(K_ALT),
  "unter der alten Kennung ist auch beim zweiten nichts liegengeblieben");

// Und die Ableitung hängt an der EINZELNEN Gruppe, nicht am Konto allein: zwei
// Bestandsgruppen desselben Kontos dürfen nicht auf dieselbe Kennung ziehen.
alsGeraetMitFremdemGruenderEintrag(K_ALT, A2, A1, [A1]);
const K_ZWEI = "group-7777000011112222aaaa";
legeBestandsgruppe(K_ZWEI, "Wanderclub", "owner");
saveGroupMembers(K_ZWEI, [
  { deviceId: A1, displayName: "Ich", role: "owner" },
  { deviceId: BEN, displayName: "Ben", role: "member" },
]);
const beide = await migrateGroupsToBoundIds(A2);
ok(beide.length === 2, `beide Bestandsgruppen ziehen um (${beide.length})`);
ok(beide[0]?.to !== beide[1]?.to,
  "zwei Gruppen desselben Kontos bekommen VERSCHIEDENE Ziel-Kennungen — sonst fielen sie beim Umzug zusammen");

// (d) UNVORHERSAGBAR FÜR MITGLIEDER. Die alte Kennung kennt jedes Mitglied. Wäre
// der Zufalls-Teil ein blanker Hash über sie, könnte jedes Mitglied die künftige
// Kennung vorher ausrechnen, sie beim Dritten selbst anlegen und dessen leeren
// Spiegel besetzen — also genau der Bootstrap, den der Umzug schließen soll.
// Gemessen wird der Teil HINTER dem Anker: der Anker unterscheidet sich zwischen
// zwei Konten ohnehin, er würde einen blanken Hash mit zudecken.
const zufallsTeil = (id) => (boundGroupBody(id) ?? "").slice(FOUNDER_ANCHOR_HEX);
alsGeraet(KONTO, A2);
const meinZiel = await deriveBoundGroupIdFor(K_ALT);
const FREMD_KONTO = await neuesKonto();
alsGeraet(FREMD_KONTO, "FREMDES-HANDY");
const fremdesZiel = await deriveBoundGroupIdFor(K_ALT);
ok(!!meinZiel && !!fremdesZiel && zufallsTeil(meinZiel) !== zufallsTeil(fremdesZiel),
  "der Zufalls-Teil hängt am KONTO-SCHLÜSSEL, nicht an der alten Kennung — sonst rechnete ihn jedes Mitglied vorher aus");

// Stabil muss er trotzdem sein: derselbe Aufruf zweimal, dieselbe Antwort.
alsGeraet(KONTO, A2);
ok(await deriveBoundGroupIdFor(K_ALT) === meinZiel,
  "dieselbe Gruppe, dasselbe Konto: dieselbe Kennung, bei jedem Aufruf");

// (e) OHNE KONTO-SCHLÜSSEL entsteht gar keine Ziel-Kennung — dieselbe Zusage wie
// beim Würfeln, an der abgeleiteten Fassung neu gemessen.
alsGeraet(null, A2);
ok(await deriveBoundGroupIdFor(K_ALT) === null,
  "ohne Konto-Schlüssel entsteht gar keine Ziel-Kennung");

// ── 11. DAS FOLGEN RÄUMT NIE AB, OHNE EIN ZUHAUSE ZU GEBEN (1450 Schritt L) ──
//
// Der Tester hat einen Endzustand gemeldet, in dem die Gruppe NIRGENDS mehr
// steht: `loadGroupMeta` null für die alte UND für die neue Kennung, beide
// Mitglieder-Listen leer, der Verlauf umgeschrieben und damit unerreichbar (kein
// Meta, keine Mitglieder, keine Karte — die 1472-Falle). Nichts sagt es; der
// Umzug meldet Erfolg.
//
// SEINE DIAGNOSE WAR EIN WETTLAUF, GEMESSEN IST ES KEINER. Nachgemessen gegen
// f091c39c, drei Lagen nebeneinander:
//
//   Lage 1  `followGroupMove` mitten im Lauf, Ziel ohne Meta  → beide null
//   Lage 2  `followGroupMove` allein,          Ziel ohne Meta  → beide null
//   Lage 3  `followGroupMove` mitten im Lauf, Ziel MIT Meta   → Gruppe steht
//
// Lage 2 ist die Antwort: der bloße Aufruf mit einem Ziel ohne Meta genügt, es
// braucht keine Verschränkung. Und Lage 3 zeigt, dass die Verschränkung für sich
// genommen harmlos ist. Die Ursache ist also nicht das Timing, sondern dass
// `followGroupMove` die alte Kennung ABBAUT, ohne dass am Ziel eine Gruppe steht.
//
// WARUM ES TROTZDEM NIE PASSIERT IST. Beide heutigen Aufruf-Stellen legen die
// Meta vorher an: der Geräte-Abgleich (`applyIncomingGroup` schreibt Meta und
// Mitglieder, dann erst den Haken) und der Empfangs-Weg (`use-p2p-handlers.ts` —
// dort verlangt `isMove` ein `accept`-Urteil, und das gibt es nur mit
// `evt.groupMeta.founderProof`, also nur mit Meta im Paket). Die Zusage hing
// damit an der REIHENFOLGE bei zwei fremden Aufrufern und an nichts in dieser
// Funktion. Ein dritter Aufrufer hätte sie still gekippt, und der Ausgang wäre
// eine verschwundene Gruppe ohne ein Wort gewesen (**S12**: unmöglich machen,
// nicht verbieten).
//
// MUTANTEN — 6 gesetzt und einzeln gemessen (06.09.2026, gegen f091c39c,
// Node v22.22.1): 5 mussten rot werden, 1 musste GRÜN bleiben. Hinter jedem
// steht, an WELCHEM Halt er stirbt; der Lauf bricht beim ersten Fehler nicht ab,
// es sind also alle roten Halte. Jeder Mutant wurde vor dem Ablesen daraufhin
// geprüft, dass er wirklich im Baum steht (Muster-Treffer erzwungen).
//   M-G  Meta-Übertrag in `followGroupMove` weg    → 4 rot: H1, H3, H8, H13
//   M-H  Mitglieder-Übertrag weg                   → 2 rot: H4, H9
//   M-I  Stammdaten-Lesen zurück VOR das `await`   → 3 rot: H10, H11, H12
//   M-J  Rückgabe-Name wieder `meta?.name ?? ""`   → 1 rot: H13
//   M-L  Abbau der alten Kennung weg               → 11 rot, darunter H2
//        (die zehn übrigen sind ältere Abschnitte — der Abbau ist nicht neu)
//   M-K  Umbenennung `quellMeta`/`quellMitglieder` → GRÜN, 283/283 (soll)
// M-K ist der Riegel gegen einen Lauf, der auf NAMEN zeigt statt auf die
// Zusicherung: eine durchgängige Umbenennung macht niemandem etwas kaputt und
// darf diesen Abschnitt nicht rot machen.
//
// M-L ist der Riegel gegen die BEQUEME Reparatur: wer den Verlust dadurch
// „behebt", dass er die alte Kennung einfach stehen lässt, hat die Gruppe danach
// doppelt statt gar nicht — auch ein Ausgang, den es nicht geben darf.
//
// WAS HIER NICHT MEIN VERDIENST IST: H5 (Verlauf), H6 (Karte) und H7 (Wegweiser)
// prüfen Verhalten, das `followGroupMove` schon vorher hatte — sie stehen hier,
// weil sie in DIESER Verfassung (Ziel ohne Meta) noch nie gemessen waren. Ihre
// eigenen Mutanten sitzen in den älteren Abschnitten.

// (a) DER FALL OHNE WETTLAUF. Ziel leer, ein einziger Aufruf.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const L_ALT = "group-7777000011112222aaaa";
legeBestandsgruppe(L_ALT, "Kegelclub", "owner");
const L_NEU = await deriveBoundGroupIdFor(L_ALT);
buehne(!!L_NEU && loadGroupMeta(L_ALT) !== null && loadGroupMembers(L_ALT).length === 2,
  "die Bestandsgruppe steht und eine Ziel-Kennung ist ableitbar");
buehne(loadGroupMeta(L_NEU) === null && loadGroupMembers(L_NEU).length === 0,
  "und am ZIEL steht nichts — sonst prüfte dieser Abschnitt gar nicht den gemeldeten Fall");

followGroupMove(L_ALT, L_NEU);

// H1 + H2: die zwei Ausgänge, die schiefgehen können — nirgends, oder doppelt.
ok(loadGroupMeta(L_NEU) !== null,
  "nach dem Folgen hat die Gruppe am Ziel ein Zuhause (sonst ist sie NIRGENDS)");
ok(loadGroupMeta(L_ALT) === null,
  "und nur dort — die alte Kennung ist abgebaut, die Gruppe steht nicht doppelt");
// H3: es ist DIESELBE Gruppe, nicht eine leere Hülle unter neuem Namen.
ok(loadGroupMeta(L_NEU)?.name === "Kegelclub" && loadGroupMeta(L_NEU)?.createdAt === "2026-01-02T03:04:05.000Z",
  "Name und Anlege-Datum sind die der alten Gruppe — die Gruppe heißt nur anders");
// H4: ohne Mitglieder gäbe es keine Gründerin, und die Eigentümer-Frage (11.41)
// fände unter der neuen Kennung niemanden.
const gefolgteMitglieder = loadGroupMembers(L_NEU);
ok(gefolgteMitglieder.length === 2 && gefolgteMitglieder.find((m) => m.role === "owner")?.deviceId === ICH,
  `die Mitglieder samt Gründer-Eintrag sind mitgekommen (fand ${gefolgteMitglieder.length})`);
// H5 + H6: Inhalt und Karte. Ohne Karte steht die Gruppe in keiner Liste — dann
// ist der Verlauf zwar da und trotzdem unerreichbar.
ok(loadHistory(L_NEU).length === 2 && loadHistory(L_ALT).length === 0,
  "der Verlauf ist mitgekommen");
ok(loadPersistedChats().some((c) => c.id === L_NEU) && !loadPersistedChats().some((c) => c.id === L_ALT),
  "die Chat-Karte steht unter der neuen Kennung — sonst stünde die Gruppe in keiner Liste");
// H7: der Wegweiser. Ohne ihn käme die alte Kennung über ein spätes Paket zurück.
ok(groupMovedTo(L_ALT) === L_NEU,
  "der Wegweiser im Umzugs-Buch steht — die alte Kennung ist verbraucht");

// (b) VERSCHRÄNKT AUF EINEM GERÄT (Frage 3 des Testers). Der eigene Lauf und das
// Folgen greifen zeitlich ineinander: `migrateGroupsToBoundIds` läuft an, und
// bevor es zum Zug kommt, meldet der Geräte-Abgleich denselben — weil
// abgeleiteten und darum identischen — Umzug von einem anderen Gerät desselben
// Kontos. Danach muss die Gruppe unter GENAU EINER Kennung stehen, vollständig.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const LV_ALT = "group-8888000011112222bbbb";
legeBestandsgruppe(LV_ALT, "Kegelclub", "owner");
const LV_NEU = await deriveBoundGroupIdFor(LV_ALT);
buehne(!!LV_NEU && loadGroupMeta(LV_ALT) !== null, "die Bühne für die Verschränkung steht");

const verschraenkt = migrateGroupsToBoundIds(ICH);   // BEWUSST nicht abgewartet
followGroupMove(LV_ALT, LV_NEU);                        // fährt in den laufenden Umzug
const [verschraenktesErgebnis] = await verschraenkt;

// H8: genau eine Kennung trägt die Gruppe, und es ist die abgeleitete. Als
// BEZIEHUNG gefragt (Summe), nicht als Vorkommen: „steht irgendwo" wäre auch
// dann wahr, wenn sie doppelt stünde.
const traegerZahl = (loadGroupMeta(LV_ALT) ? 1 : 0) + (loadGroupMeta(LV_NEU) ? 1 : 0);
ok(traegerZahl === 1 && loadGroupMeta(LV_NEU) !== null,
  `nach der Verschränkung steht die Gruppe unter GENAU EINER Kennung, der abgeleiteten (fand ${traegerZahl})`);
// H9: und vollständig — nichts verloren, nichts gedoppelt.
ok(loadGroupMembers(LV_NEU).length === 2 && loadGroupMembers(LV_ALT).length === 0,
  `die Mitglieder stehen genau einmal am Ziel (fand ${loadGroupMembers(LV_NEU).length})`);
ok(loadHistory(LV_NEU).length === 2 && loadHistory(LV_ALT).length === 0,
  "und der Verlauf ebenso");
// H13: der gemeldete Name. Hier ist das Folgen dem eigenen Lauf zuvorgekommen —
// unter der alten Kennung steht nichts mehr, aus der ist also kein Name mehr zu
// holen. Er muss aus der LEBENDEN Gruppe kommen: `runGroupMoves` kündigt die
// Umbenennung der alten Karte nur an, wenn `move.name` gefüllt ist. Leer hieße,
// die Mitglieder erfahren nie, dass ihre alte Karte tot ist.
ok(verschraenktesErgebnis?.name === "Kegelclub",
  `auch der zuvorgekommene Umzug meldet den Namen der lebenden Gruppe (war "${verschraenktesErgebnis?.name}")`);

// (c) DAS ABLEITUNGS-FENSTER. Zwischen dem Anfang von `moveOwnGroup` und seinem
// ersten Schreibvorgang liegt ein `await` (`deriveBoundGroupIdFor`). Was in
// diesem Fenster an der alten Gruppe passiert — eine Umbenennung, ein neues
// Mitglied aus einem eintreffenden Paket —, muss mitkommen; Stammdaten, die VOR
// dem `await` gelesen wurden, sind danach ein Stand, den es nicht mehr gibt.
//
// Das Fenster wird über die Übergabe an den Kern genau getroffen: über den
// Text, den der Adapter für den Kern baut (`JSON.stringify`), und zwar nur in
// einem Aufruf, der aus `deriveBoundGroupIdFor` kommt — seit 4010g rechnet der
// Kern die ganze Ableitung (Anker und Zufall), das erste `await` ist die
// Antwort-Runde des Kerns. Der Eingriff selbst wartet auf die nächste
// Mikroaufgabe: er läuft also wirklich hinter jenem `await` und nie mitten in
// einem Aufruf des Kerns. Feuert er nicht (weil die Ableitung einmal anders
// gebaut wird), wird dieser Lauf ROT statt still grün — ein Halt, der sein
// eigenes Fenster nicht mehr trifft, misst sonst nichts.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
const LW_ALT = "group-9999000011112222cccc";
legeBestandsgruppe(LW_ALT, "Kegelclub", "owner");
buehne(loadGroupMeta(LW_ALT)?.name === "Kegelclub", "die Bühne fürs Ableitungs-Fenster steht");

let imFensterGefeuert = false;
const echtesStringify = JSON.stringify;
JSON.stringify = function (...args) {
  if (!imFensterGefeuert && (new Error().stack ?? "").includes("deriveBoundGroupIdFor")) {
    imFensterGefeuert = true;
    queueMicrotask(() => {
      saveGroupMeta({ ...loadGroupMeta(LW_ALT), name: "Kegelclub Süd" });
      addGroupMember(LW_ALT, { deviceId: "SPAET-DAZU", displayName: "Spät dazu", role: "member" });
    });
  }
  return echtesStringify.apply(this, args);
};
const [imFenster] = await migrateGroupsToBoundIds(ICH);
JSON.stringify = echtesStringify;

buehne(imFensterGefeuert && !!imFenster,
  "der Riegel hat wirklich im Ableitungs-Fenster zugeschlagen und der Umzug lief");
// H10 + H11: der Stand von JETZT zieht um, nicht der von vor dem `await`.
ok(loadGroupMeta(imFenster.to)?.name === "Kegelclub Süd",
  "eine Umbenennung im Ableitungs-Fenster kommt mit");
ok(loadGroupMembers(imFenster.to).some((m) => m.deviceId === "SPAET-DAZU"),
  "und ein im Fenster aufgenommenes Mitglied ebenso");
// H12: der gemeldete Name. `runGroupMoves` kündigt die Umbenennung der alten
// Karte nur an, wenn `move.name` gefüllt ist — ein leerer Name heißt hier also
// „die Mitglieder sehen nie, dass ihre alte Karte tot ist".
ok(imFenster.name === "Kegelclub Süd",
  `der gemeldete Umzug trägt den Namen der lebenden Gruppe (war "${imFenster.name}")`);

// ── 8n. DIE GANZE KETTE, Sender bis Empfänger (1705) ───────────────────────
//
// Beide Enden sind einzeln gefahren — der Versand in 8m, der Empfang in 8j/8k.
// Dazwischen lag eine NAHT, die niemand gefahren ist: das Paket, das
// `announceNewGroup` aus `App.tsx` WIRKLICH baut, ist nie in den echten
// Empfangs-Weg gelaufen. Die Empfangs-Abschnitte bauen ihre Ankündigung von
// Hand, und was von Hand gebaut ist, trägt genau die Felder, an die der
// Schreibende gedacht hat.
//
// Aras hat gemeldet: „bei ihr ist die Gruppe noch nicht umgezogen" (1705,
// aufgefallen bei 1587). Gemessen an dieser Naht, und das ist der Fund:
//
//   **Unter Stufe 12 ist der Ausgang einer abgelehnten Umzugs-Ankündigung ein
//   ANDERER als der, den die Card als Restfläche 2 nennt.** Dort steht „zwei
//   gleich heißende Gruppen" — das ist der Ausgang beim Erwachsenen. Beim
//   Mitglied unter 12 gibt es die zweite Gruppe gar nicht: `groupKnown` fällt
//   mit `isMove`, die Aufnahme-Frage aus 11.45 wird gestellt, und die Einladung
//   wird als VERWALTER-FRAGE geparkt — für eine Gruppe, in der das Kind längst
//   drin ist. Es sieht nichts, seine Gruppe bleibt die alte, und der Verwalter
//   bekommt etwas vorgelegt, das wie ein Beitritt aussieht.
//
// Erreichbar ist das ohne jeden Angriff: Kündigt ein ZWEITGERÄT der Gründerin
// an und fehlt die Bewilligung (das Gründer-Gerät hat keine Beglaubigung in der
// Konto-Liste dieses Zweitgeräts — 8k hält genau diesen Fall fest), greift
// keiner der drei Gründe aus `mayAnnounceGroupMove`. Ankündigen darf seit
// 1414ac aber jedes Gerät der Gründerin, dieser Fall ist also der Normalbetrieb
// einer Gründerin mit zwei Geräten und kein Randfall.
//
// GEHEILT wird es, sobald das GRÜNDER-Gerät ankündigt (Grund 1) — auch nach
// einem geparkten Anlauf. Das steht als eigene Zeile hier, denn ohne sie hieße
// der Fund „dauerhaft kaputt", und das wäre falsch.

const { noteGroupInviteResult } = await import("../src/app/lib/group-invite-status.ts");
const { groupWireMeta: kWireMeta, refreshOwnFounderProof: kRefreshProof } =
  await import("../src/app/lib/menschen-group-members.ts");
const { heldGroupInvitation: kGehalten } = aufnahmeModul;

/** `announceNewGroup` im Wortlaut aus `App.tsx` — dieselbe Bauform wie 8j/8m. */
function schneideAnkuendigung() {
  const quelle = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
  const marke = "const announceNewGroup = useCallback(";
  const start = quelle.indexOf(marke);
  if (start < 0) return "";
  let tiefe = 0;
  for (let i = start + marke.length - 1; i < quelle.length; i++) {
    const c = quelle[i];
    if (c === "(") tiefe++;
    else if (c === ")" && --tiefe === 0) return quelle.slice(start + marke.length, i).replace(/,\s*\[[^\]]*\]\s*$/, "");
  }
  return "";
}
const kAnkuendigungsQuelle = schneideAnkuendigung();
buehne(kAnkuendigungsQuelle.includes("buildGroupMoveProof(") && kAnkuendigungsQuelle.includes("movedFromProof"),
  "8n: `announceNewGroup` ließ sich aus App.tsx schneiden");

let kDraht = [];
const kAnkuendigen = new Function(
  "identity", "loadIdentity", "refreshOwnFounderProof", "loadGroupMembers", "buildGroupRecipients",
  "buildGroupMoveProof", "groupWireMeta", "ownShareableName", "noteGroupInviteResult", "dispatchGroupEvent",
  "kreisIdentity", "ownShareableNameAs", "dispatchNameGated",
  "return " + ts.transpileModule("(" + kAnkuendigungsQuelle + ")", { compilerOptions: { target: ts.ScriptTarget.ES2020 } })
    .outputText.replace(/^"use strict";\s*/, "").replace(/;\s*$/, "") + ";",
)(null, loadIdentity, kRefreshProof, loadGroupMembers, buildGroupRecipients,
  buildGroupMoveProof, kWireMeta, ownShareableName, noteGroupInviteResult,
  async (_me, evt, empf) => { kDraht.push({ evt, empf }); return true; },
  kreisIdentity, ownShareableNameAs, dispatchNameGated);
buehne(typeof kAnkuendigen === "function", "8n: und ließ sich übersetzen und bauen");

const K_KONTO = await neuesKonto();
const K_MIA = "MIA-HANDY";
const K_ALT_1705 = "group-1705000011112222aaaa";

/** Die Gründerin: eine Bestandsgruppe mit EINEM Mitglied. */
function alsGruenderin(geraet, konto) {
  store.clear();
  alsGeraet(konto, geraet, "Gründerin");
  initGroupSync();
  saveGroupMeta({ id: K_ALT_1705, name: "Unsere Runde", createdAt: "2026-01-02T03:04:05.000Z" });
  saveGroupMembers(K_ALT_1705, [
    { deviceId: geraet, displayName: "Gründerin", role: "owner" },
    { deviceId: K_MIA, displayName: "Mia", role: "member" },
  ]);
  savePersistedChat({ id: K_ALT_1705, name: "Unsere Runde", isGroup: true, lastMessage: "x",
    time: "10:00", sortKey: 42, unreadCount: 0, roomId: K_ALT_1705 });
  saveHistory(K_ALT_1705, [
    { id: "k1", text: "Hallo", sender: "me", timestamp: "10:00", status: "sent", type: "text" },
  ]);
}

/** Das MITGLIED unter Stufe 12 — dieselbe Gruppe, `owner` ist die Gründerin. */
function alsMitgliedUnter12(gruenderEintrag, stufe = 6) {
  store.clear();
  alsGeraet(K_KONTO, K_MIA, "Mia");
  saveFsk({ level: stufe, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  store.set("aregoland_identity", JSON.stringify({ deviceId: K_MIA, displayName: "Mia", is_child: stufe < 12 }));
  initGroupSync();
  initGroupMoveFollow();
  saveGroupMeta({ id: K_ALT_1705, name: "Unsere Runde", createdAt: "2026-01-02T03:04:05.000Z" });
  saveGroupMembers(K_ALT_1705, [
    { deviceId: gruenderEintrag, displayName: "Gründerin", role: "owner" },
    { deviceId: K_MIA, displayName: "Mia", role: "member" },
  ]);
  savePersistedChat({ id: K_ALT_1705, name: "Unsere Runde", isGroup: true, lastMessage: "x",
    time: "10:00", sortKey: 42, unreadCount: 0, roomId: K_ALT_1705 });
  saveHistory(K_ALT_1705, [
    { id: "k1", text: "Hallo", sender: "me", timestamp: "10:00", status: "sent", type: "text" },
  ]);
}

// ── (a) Die Naht selbst: das ECHTE Paket, in den ECHTEN Empfangs-Weg ────────
alsGruenderin("GRUENDERIN-HANDY", K_KONTO);
const kUmzug = await migrateGroupsToBoundIds("GRUENDERIN-HANDY");
buehne(kUmzug.length === 1 && isBoundGroupId(kUmzug[0].to), "8n: die Gründerin zieht ihre Bestandsgruppe um");
const K_NEU_1705 = kUmzug[0].to;

kDraht = [];
ok(await kAnkuendigen(K_NEU_1705, K_ALT_1705) === true,
  "die Ankündigung des Umzugs meldet sich als versorgt");
ok(kDraht.length === 1 && kDraht[0].evt.action === "group_announce",
  "genau EIN Paket geht an den Draht");
const kPaket = kDraht[0]?.evt;
ok(!!kPaket?.groupMeta?.founderProof && kPaket?.movedFrom === K_ALT_1705,
  "und es trägt Gründer-Nachweis UND die alte Kennung — ohne beides ist es kein Umzug");
ok((kDraht[0]?.empf ?? []).some((r) => r.deviceId === K_MIA),
  "das Mitglied steht unter den Empfängern");

// Und jetzt in den echten Empfangs-Weg, beim Kind unter 12.
alsMitgliedUnter12("GRUENDERIN-HANDY");
await empfangeGruppenEreignis(`${K_MIA}:GRUENDERIN-HANDY`, kPaket);
ok(loadGroupMeta(K_ALT_1705) === null && loadGroupMeta(K_NEU_1705) !== null,
  "das echte Paket zieht das Kind unter 12 mit — die alte Kennung ist weg, die neue steht");
ok(loadHistory(K_NEU_1705).length === 1, "sein Verlauf ist mitgekommen");
ok(!kGehalten(K_NEU_1705),
  "und NICHTS wurde als Verwalter-Frage geparkt — ein Umzug ist kein Beitritt (11.36)");

// ── (b) DER FUND: dieselbe Kette, angekündigt vom ZWEITGERÄT ohne Bewilligung ─
//
// Erwachsen ist der Ausgang die bekannte Restfläche 2 (zwei gleich heißende
// Karten). Unter 12 ist er ein anderer, und er steht nirgends: gar keine neue
// Gruppe, dafür eine Verwalter-Frage für eine Gruppe, in der das Kind drin ist.
const kZweitgeraet = "GRUENDERIN-PC";
const kVomZweitgeraet = { ...kPaket, senderDeviceId: kZweitgeraet };
buehne(kVomZweitgeraet.movedFromProof === undefined,
  "8n: das Paket trägt keine Bewilligung — sonst prüfte (b) gar nicht den gemeldeten Fall");

alsMitgliedUnter12("GRUENDERIN-HANDY", 18);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kVomZweitgeraet);
ok(loadGroupMeta(K_ALT_1705) !== null && loadGroupMeta(K_NEU_1705) !== null,
  "ERWACHSEN: zwei gleich heißende Gruppen — die Restfläche 2, wie die Card sie nennt");

alsMitgliedUnter12("GRUENDERIN-HANDY", 6);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kVomZweitgeraet);
ok(loadGroupMeta(K_ALT_1705) !== null,
  "UNTER 12: die alte Gruppe steht unverändert da — der Umzug bleibt aus");
ok(loadGroupMeta(K_NEU_1705) === null
  && !loadPersistedChats().some((c) => c.id === K_NEU_1705),
  "UNTER 12: und es gibt AUCH KEINE zweite Karte — der Ausgang ist ein anderer als der erwachsene");
ok(!!kGehalten(K_NEU_1705),
  "UNTER 12: die Einladung liegt als VERWALTER-FRAGE — für eine Gruppe, in der das Kind längst drin ist");
ok(groupMovedTo(K_ALT_1705) === "",
  "UNTER 12: im Umzugs-Buch steht nichts — nichts holt das später von selbst nach");

// ── (c) Es heilt, sobald das GRÜNDER-Gerät ankündigt ────────────────────────
//
// Ohne diese Zeile läse sich (b) als „dauerhaft kaputt", und das ist es nicht:
// angekündigt wird von JEDEM Gerät der Gründerin (1414ac), und das Gründer-Gerät
// trägt über Grund (1) ohne jede Bewilligung.
await empfangeGruppenEreignis(`${K_MIA}:GRUENDERIN-HANDY`, kPaket);
ok(loadGroupMeta(K_ALT_1705) === null && loadGroupMeta(K_NEU_1705) !== null,
  "HEILUNG: kündigt danach das Gründer-Gerät an, zieht das Kind doch noch mit");
ok(loadHistory(K_NEU_1705).length === 1 && groupMovedTo(K_ALT_1705) === K_NEU_1705,
  "HEILUNG: samt Verlauf und Wegweiser — der geparkte Anlauf hält nichts auf");

// ── 8o. DIE ABSAGE SAGT JETZT ETWAS (1705, Card 0.1.80) ────────────────────
//
// 8n misst, dass der Umzug bei einem Mitglied unter 12 AUSBLEIBEN kann, ohne
// dass es einen Angriff braucht. Hier steht, was der Mensch davon erfährt — die
// P14-Hälfte, die vorher fehlte.
//
// Die Zusage, die dieser Abschnitt hält, ist nicht „eine Zeile erscheint",
// sondern die engere: **nichts, was auf dieser Zeile stehen kann, kommt vom
// Draht.** Die Absage entsteht ja aus einem Paket, das dieses Gerät gerade NICHT
// bestätigen konnte — ein Wort daraus auf dem Schirm wäre genau die Behauptung,
// die eben durchgefallen ist (**S17**). Getragen wird sie an drei Stellen
// zugleich, und jede ist hier einzeln gefahren:
//
//   1. Der Merker speichert ausschliesslich ZWEI KENNUNGEN. Kein Name, kein
//      Absender, kein Grund — es gibt also gar nichts zu zeigen.
//   2. Die drei Sätze haben KEINEN PLATZHALTER. Es gibt keinen Schlitz.
//   3. Gemerkt wird nur, wo diese Gruppe WIRKLICH im eigenen Spiegel liegt —
//      sonst hätte die Zeile keinen eigenen Namen und müsste einen vom Draht
//      nehmen (der Unterschied zur abgelehnten Einladung in 0.1.68).
//
// UND DER NAME WIRD VERGLICHEN, BEVOR ER BEHAUPTET WIRD (1705m, zweiter Befund
// des Testers). Die Zeile sagte „mit demselben Namen", ohne je hingesehen zu
// haben — sie bestand die einzige Prüfung, die sich die erste Runde gestellt
// hatte (kein Platzhalter im Satz), und war trotzdem falsch, während die Karte
// darunter „KLICK-HIER-GEWINNSPIEL" hieß. Beide Namen lagen längst auf dem
// Gerät; gefragt wurde nur nie. Der namenlose Satz ist seitdem der GRUND-Fall
// und die Behauptung ein eigener Zweig, erreichbar nur über einen Vergleich,
// der aufging — verglichen wird in `refusedGroupMoveLine` selbst, damit kein
// Aufrufer ein nacktes `true` hineinreichen kann (**S12**).
//
// Verglichen, NICHT gezeigt: der Name einer angekündigten Gruppe kam vom Draht,
// auf dem Schirm wäre er eine frei gewählte Zeile eines Fremden (**S17**,
// **R1**). Heraus kommt ein Bit, das zwischen zwei Sätzen wählt, die WIR
// geschrieben haben.
//
// Und die Zeile geht von selbst wieder weg. VIER Wege, und der vierte hat
// gefehlt (Befund des Testers, 1705j): der Umzug kommt doch an, der Mensch
// räumt die wartende Einladung weg, seine EIGENE Gruppe geht — oder die ZWEITE
// geht. Der letzte ist genau der Ausweg, auf den der Satz der zweiten Gestalt
// selbst zeigt („welche du benutzt, entscheidest du"), und die Zeile überlebte
// ihn: sie fiel still auf den dritten Satz zurück, der gar keinen Ausweg nennt.
// Eine Zeile über etwas Vorbeies wäre Geschwätz (0.1.78).
//
// SEIT 1705j SITZT DAS RÄUMEN AN EINER STELLE, nicht an den Aufrufern: in
// `purgeGroupContentLocal`, wo alle vier Wege münden, an denen eine
// Gruppen-Kennung ausgemustert wird (**S12**). Vorher stand es an zwei
// Aufrufern und dachte dort nur an die eine der beiden Kennungen.
//
// MUTANTEN zu diesem Abschnitt — einzeln gesetzt und gemessen (19.09.2026,
// gegen 8303e6e9, Node v22.22.1):
//   M-P  der Paket-Name wandert in den Merker            → 1 rot
//   M-S  die Spiegel-Bedingung fällt weg                 → 2 rot
//   M-T  ein Platzhalter in einem der drei Sätze         → 2 rot
//   M-D  `dismissGroupInvitation` räumt nicht            → 1 rot
//   M-Z  das Räumen über die ANGEKÜNDIGTE Kennung fehlt  → 2 rot (E4, E5) —
//        das ist der gemeldete Stand von 1705j, Zeichen für Zeichen
//   M-R  die Räum-Stelle räumt gar nichts                → 4 rot (E1, E3–E5)
//   M-V  der Namens-Vergleich fällt weg (`sameName`
//        fest `true`)                                    → 11 rot (C und G) —
//        der gemeldete Stand von 1705k: die Zeile behauptet „mit demselben
//        Namen", ohne je hingesehen zu haben
//   M-G  das Tor wird gelockert (`groupKnown` nimmt ein
//        `movedFrom` an, das eine gehaltene Gruppe nennt) → 5 rot, darunter
//        FALL A in 8j — das ist 1414ay, und es MUSS rot bleiben (**G1**)
//   M-T1 der TRICHTER räumt nicht                         → 6 rot, und zwar
//        auf JEDEM Weg: Wegräumen, Trichter selbst, Evas Tür (2), Nachhol-Lauf,
//        Ja des Verwalters. Das ist die Frage, die dieser Umbau stellt.
//   M-T2 statt des Trichters ein dritter BOLZEN (nur Evas
//        Tür geflickt)                                    → 4 rot, Evas Tür
//        GRÜN. Der Gegen-Mutant zu M-T1: ohne ihn wäre nicht zu unterscheiden,
//        ob hier ein Trichter steht oder wieder nur ein Riegel (**A20**).
// M-R ist der ERSATZ für den Mutanten M-H der ersten Runde („`followGroupMove`
// räumt nicht"). Der ist mit 1705j stumpf geworden: der Aufruf dort ist
// entfallen, weil die Räum-Stelle ihn ohnehin erreicht — ein Mutant, der eine
// Zeile entfernt, die es nicht mehr gibt, misst nichts. M-R stellt dieselbe
// Frage an ihrem neuen Ort und belegt dabei, dass der HEILUNGS-Halt weiterhin
// beißt (er ist eines der vier Roten).

const {
  noteRefusedGroupMove, refusedGroupMoveFor, refusedGroupMoveLine,
  clearRefusedGroupMove, clearRefusedGroupMoveByAnnounced, allRefusedGroupMoves,
} = empfangsBausteine;
const { dismissGroupInvitation } = aufnahmeModul;
const { removeGroupForMe, purgeGroupContentLocal } = await import("../src/app/lib/group-teardown.ts");

/**
 * Die Gestalt, wie der Schirm sie bildet: die drei Werte aus dem, was DIESES
 * Gerät hält, in die Satz-Wahl gegeben — die eigene Karte, die wartende
 * Einladung, die aufgenommene Gruppe. Hier zusammengefasst, damit der Lauf
 * dieselbe Frage stellt wie `KreisScreen` und nicht eine bequemere.
 */
function gestalt(gehalten) {
  const announced = refusedGroupMoveFor(gehalten);
  if (!announced) return "";
  return refusedGroupMoveLine({
    ownName: loadPersistedChats().find((c) => c.id === gehalten)?.name,
    waitingInvitation: aufnahmeModul.heldGroupInvitation(announced),
    announcedGroup: loadPersistedChats().find((c) => c.id === announced) ?? null,
  });
}

const REFUSED_KEY = "aregoland_group_move_refused";

// ── (A) Die Absage entsteht — und trägt nichts aus dem Paket ───────────────
//
// Dasselbe Paket wie in 8n (b): vom Zweitgerät, ohne Bewilligung. Nur der NAME
// im Paket ist jetzt ein vom Angreifer gewählter — wäre er irgendwo zu sehen,
// hätte der Absender eine frei wählbare Zeile auf einem fremden Schirm, und bei
// einem Kind unter 12 ist genau das der Weg, den die Fremd-Schirmung sonst zum
// Verwalter umlenkt (**R1**).
const FREMDER_NAME = "KLICK-HIER-GEWINNSPIEL";
const kBoesesPaket = { ...kPaket, senderDeviceId: kZweitgeraet,
  groupMeta: { ...kPaket.groupMeta, name: FREMDER_NAME } };

alsMitgliedUnter12("GRUENDERIN-HANDY", 6);
buehne(refusedGroupMoveFor(K_ALT_1705) === "", "8o: vor dem Paket ist nichts abgesagt");
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kBoesesPaket);

ok(refusedGroupMoveFor(K_ALT_1705) === K_NEU_1705,
  `die Absage steht am eigenen Spiegel und zeigt auf die angekündigte Kennung (war "${refusedGroupMoveFor(K_ALT_1705)}")`);
ok(loadGroupMeta(K_ALT_1705) !== null,
  "und die eigene Gruppe steht unverändert da — die Absage ersetzt keinen Umzug, sie erklärt ihn");

// DER MERKER TRÄGT NICHTS AUS DEM PAKET. Gemessen am rohen Speicher-Wert und
// nicht an einem Feld-Namen: ein zweites Feld hiesse anders und käme sonst
// durch.
const rohMerker = store.get(REFUSED_KEY) ?? "";
buehne(rohMerker.includes(K_ALT_1705) && rohMerker.includes(K_NEU_1705),
  "8o: der Merker steht wirklich im Speicher — sonst prüfte das Folgende nichts");
ok(!rohMerker.includes(FREMDER_NAME),
  "der gemerkte Stand trägt den NAMEN aus dem Paket nicht");
ok(!rohMerker.includes(kZweitgeraet),
  "und auch die Absender-Kennung nicht — gemerkt werden zwei Kennungen, sonst nichts");

// DIE KARTE BEHÄLT IHREN EIGENEN NAMEN. Die Zeile nimmt ihre Überschrift von
// dort; stünde hier der Paket-Name, käme er über diesen Umweg doch noch auf den
// Schirm.
ok(loadGroupMeta(K_ALT_1705)?.name === "Unsere Runde"
  && loadPersistedChats().find((c) => c.id === K_ALT_1705)?.name === "Unsere Runde",
  "Meta und Karte der eigenen Gruppe tragen weiter den eigenen Namen");

// ── (B) Die drei Sätze haben keinen Schlitz ────────────────────────────────
const deTexte = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8")).kreis;
const dieFuenf = ["groupMoveUnverified", "groupMoveUnverifiedHeld", "groupMoveUnverifiedHeldSameName",
  "groupMoveUnverifiedTwice", "groupMoveUnverifiedTwiceSameName"];
for (const k of dieFuenf) {
  warnPoint(typeof deTexte[k] === "string" && deTexte[k].length > 0, `der Satz ${k} steht auf Deutsch da`);
  warnPoint(!/\{\{/.test(deTexte[k] ?? ""),
    `und er hat KEINEN Platzhalter (${k}) — es gibt keinen Schlitz, den ein Paket erreichen könnte`);
}
// A22: eine Aussage, drei Fortsetzungen. Zwei Fassungen desselben Satzes laufen
// beim ersten Ändern auseinander.
const gemeinsam = deTexte.groupMoveUnverified.split(" Auflösen kann")[0];
warnPoint(gemeinsam.length > 40 && dieFuenf.every((k) => deTexte[k].startsWith(gemeinsam)),
  "alle fünf beginnen Zeichen für Zeichen gleich — ein Zustand, fünf Fortsetzungen");
// Und die NAMENS-Behauptung steht NUR in den beiden `SameName`-Sätzen. Ohne
// diesen Halt könnte sie in einen der nameslosen zurückrutschen, und genau der
// ist das Ziel jeder Lage, in der nicht verglichen wurde.
for (const k of dieFuenf) {
  const behauptet = deTexte[k].includes("demselben Namen");
  warnPoint(behauptet === k.endsWith("SameName"),
    `die Namens-Behauptung steht genau in den SameName-Sätzen (${k}: ${behauptet})`);
}

// ── (C) Welcher Satz es wird, hängt an dem, was DIESES Gerät hält ──────────
//
// Die Wahl steht in einer eigenen Funktion und nicht am Bildschirm — aus
// demselben Grund wie `heldInvitationLine` (2025g): sonst hinge der Satz, den
// der Mensch LIEST, an einer Bedingung, die kein Prüflauf anfasst.
const wahl = (a) => refusedGroupMoveLine(a);
ok(wahl({ ownName: "Runde", waitingInvitation: { name: "Anders" } }) === "kreis.groupMoveUnverifiedHeld",
  "wartet hier eine Einladung, sagt der Satz, was ein Ja bewirkt");
ok(wahl({ ownName: "Runde", announcedGroup: { name: "Anders" } }) === "kreis.groupMoveUnverifiedTwice",
  "steht die angekündigte Gruppe schon daneben, sagt er das");
ok(wahl({ ownName: "Runde" }) === "kreis.groupMoveUnverified",
  "und sonst nennt er den Zustand und den Menschen, der es auflösen kann");
// Die Reihenfolge: eine wartende Einladung gewinnt. Sie ist das, worauf die
// Zeile zeigt, und sie steht direkt darunter.
ok(wahl({ ownName: "Runde", waitingInvitation: { name: "X" }, announcedGroup: { name: "Y" } })
  === "kreis.groupMoveUnverifiedHeld",
  "hält das Gerät beides, gilt die wartende Einladung — auf sie zeigt der Satz");

// DER NAMENS-ZWEIG (1705m). Die Behauptung „mit demselben Namen" darf nur da
// stehen, wo dieses Gerät VERGLICHEN hat und der Vergleich aufging. Alles
// andere — fehlender Name, leerer Name, kein Vergleich — landet auf dem
// namenlosen Satz: eine Gleichheit, die niemand verglichen hat, ist keine
// bekannte Gleichheit, sondern eine unbekannte (0.1.65).
ok(wahl({ ownName: "Runde", waitingInvitation: { name: "Runde" } }) === "kreis.groupMoveUnverifiedHeldSameName",
  "gleicher Name bei der wartenden Einladung → und NUR dann steht die Behauptung da");
ok(wahl({ ownName: "Runde", announcedGroup: { name: "Runde" } }) === "kreis.groupMoveUnverifiedTwiceSameName",
  "gleicher Name bei der zweiten Gruppe → ebenso");
for (const [lage, args] of [
  ["der angekündigte Name fehlt", { ownName: "Runde", announcedGroup: {} }],
  ["der angekündigte Name ist leer", { ownName: "Runde", announcedGroup: { name: "" } }],
  ["der eigene Name fehlt", { announcedGroup: { name: "Runde" } }],
  ["der eigene Name ist leer", { ownName: "", announcedGroup: { name: "" } }],
]) {
  ok(wahl(args) === "kreis.groupMoveUnverifiedTwice",
    `ohne belastbaren Vergleich KEINE Namens-Behauptung (${lage})`);
}
// Und dasselbe in der Einladungs-Gestalt — sonst hinge die Zusage an einem Zweig.
ok(wahl({ ownName: "Runde", waitingInvitation: {} }) === "kreis.groupMoveUnverifiedHeld",
  "ohne belastbaren Vergleich KEINE Namens-Behauptung (Einladung ohne Namen)");

// Der gemessene Fall von eben trägt wirklich die erste Gestalt: die Einladung
// liegt beim Verwalter, und genau darauf zeigt der Satz.
ok(!!aufnahmeModul.heldGroupInvitation(K_NEU_1705),
  "im gemessenen Fall wartet die Einladung wirklich — sonst zeigte der Satz ins Leere");

// ── (D) Ohne eigenen Spiegel entsteht GAR KEINE Absage ─────────────────────
//
// Das ist Halt (3) der Zusage oben: eine Zeile über eine Gruppe, die dieses
// Gerät nicht hat, hätte keinen eigenen Namen — sie müsste ihn vom Draht
// nehmen. Also gibt es sie nicht.
const K_FREMD_ALT = "group-1705ffff11112222bbbb";
alsMitgliedUnter12("GRUENDERIN-HANDY", 6);
buehne(loadGroupMeta(K_FREMD_ALT) === null, "8o: diese Kennung liegt hier wirklich nicht");
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`,
  { ...kBoesesPaket, movedFrom: K_FREMD_ALT });
ok(refusedGroupMoveFor(K_FREMD_ALT) === "",
  "eine Ankündigung über eine Gruppe, die dieses Gerät NICHT hält, merkt sich nichts");
ok(allRefusedGroupMoves().length === 0,
  "und sie legt auch sonst keinen Eintrag an — kein Merker ohne eigenen Spiegel");

// ── (E) Die Zeile geht von selbst wieder weg — auf allen drei Wegen ────────

// (E1) Der Umzug kommt doch an: das Gründer-Gerät kündigt an (Grund 1).
alsMitgliedUnter12("GRUENDERIN-HANDY", 6);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kBoesesPaket);
buehne(refusedGroupMoveFor(K_ALT_1705) === K_NEU_1705, "8o: die Absage steht vor der Heilung");
await empfangeGruppenEreignis(`${K_MIA}:GRUENDERIN-HANDY`, kPaket);
ok(loadGroupMeta(K_NEU_1705) !== null && refusedGroupMoveFor(K_ALT_1705) === "",
  "kommt der Umzug doch an, ist die Absage erledigt — kein Satz über etwas Vorbeies");

// (E2) Der Mensch räumt die wartende Einladung weg: er hat entschieden.
alsMitgliedUnter12("GRUENDERIN-HANDY", 6);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kBoesesPaket);
buehne(refusedGroupMoveFor(K_ALT_1705) === K_NEU_1705 && !!aufnahmeModul.heldGroupInvitation(K_NEU_1705),
  "8o: Absage und wartende Einladung stehen beide");
ok(dismissGroupInvitation(K_NEU_1705) === true, "die wartende Einladung lässt sich wegräumen");
ok(refusedGroupMoveFor(K_ALT_1705) === "",
  "und die Zeile geht MIT — sie fällt nicht auf einen anderen Satz zurück (0.1.80)");

// (E3) Die EIGENE Gruppe geht (11.26). Ein Merker ohne Gegenstand bliebe sonst
// liegen (**R6**).
alsMitgliedUnter12("GRUENDERIN-HANDY", 6);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kBoesesPaket);
buehne(refusedGroupMoveFor(K_ALT_1705) === K_NEU_1705, "8o: die Absage steht vor dem Entfernen");
removeGroupForMe(K_ALT_1705);
ok(refusedGroupMoveFor(K_ALT_1705) === "",
  "entfernt der Mensch die eigene Gruppe, geht der Merker mit");

// (E4) DIE ZWEITE GRUPPE GEHT — der Ausweg, auf den die Zeile selbst zeigt.
//
// BEFUND DES TESTERS (1705j), und er hat eine eigene Pointe: In der Gestalt
// „daneben steht jetzt eine zweite Gruppe … welche du benutzt, entscheidest du"
// sagt der Satz dem Menschen, was zu tun ist — und der Weg dahin ist, die
// zweite zu entfernen (11.26). Tat er genau das, blieb die Zeile stehen und
// fiel still auf den dritten Satz zurück, der gar keinen Ausweg nennt. Die
// Zeile überlebte also ausgerechnet den Ausweg, auf den sie zeigt. 0.1.80
// verbietet diesen Rückfall ausdrücklich („wer sie wegräumt, hat entschieden —
// dann geht die Zeile MIT und fällt NICHT auf einen anderen Satz zurück").
//
// Erwachsen, weil die Gestalt `Twice` nur dort entsteht: unter 12 wird die
// Einladung zur Verwalter-Frage und die zweite Gruppe gibt es gar nicht.
alsMitgliedUnter12("GRUENDERIN-HANDY", 18);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kBoesesPaket);
buehne(refusedGroupMoveFor(K_ALT_1705) === K_NEU_1705 && loadGroupMeta(K_NEU_1705) !== null,
  "8o: Absage und ZWEITE Gruppe stehen beide — sonst ist es nicht die gemessene Gestalt");
ok(gestalt(K_ALT_1705) === "kreis.groupMoveUnverifiedTwice",
  `die Zeile steht in der Gestalt „zweite Gruppe" (war ${gestalt(K_ALT_1705)})`);
removeGroupForMe(K_NEU_1705);
ok(refusedGroupMoveFor(K_ALT_1705) === "",
  "entfernt der Mensch die ZWEITE Gruppe, geht die Zeile MIT — der Ausweg räumt sie ab");
ok(loadGroupMeta(K_ALT_1705) !== null,
  "und seine eigene Gruppe steht unangetastet da — geräumt wurde die zweite, nicht seine");

// (E5) DIESELBE LÜCKE ÜBER DAS ZWEITGERÄT. „Gruppe entfernen" nimmt sie auf
// ALLEN meinen Geräten weg (11.26); dort kommt nur die Lösch-Notiz an, und die
// läuft nicht durch `removeGroupForMe`, sondern durch dieselbe Räum-Stelle.
// Stünde die Räumung an den Aufrufern statt an ihr, bliebe die Zeile am
// Zweitgerät stehen — derselbe Fehler, nur eine Tür weiter (**S12**).
alsMitgliedUnter12("GRUENDERIN-HANDY", 18);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kBoesesPaket);
buehne(refusedGroupMoveFor(K_ALT_1705) === K_NEU_1705, "8o: die Absage steht vor der Lösch-Notiz");
purgeGroupContentLocal(K_NEU_1705);
ok(refusedGroupMoveFor(K_ALT_1705) === "",
  "die Lösch-Notiz eines anderen eigenen Geräts räumt die Zeile ebenso");

// ── (G) DER VERGLICHENE NAME, gefahren statt gestellt (1705m) ─────────────
//
// (C) misst die Satz-Wahl mit gestellten Werten. Hier laufen dieselben vier
// Lagen durch den ECHTEN Empfangs-Weg, denn nur so steht fest, dass der Schirm
// überhaupt zwei vergleichbare Namen zur Hand bekommt — die Werte in (C)
// könnten sonst eine Bühne beschreiben, die es nie gibt.
//
// Befund des Testers (1705k): die Zeile sagte „mit demselben Namen", während
// die Karte darunter „KLICK-HIER-GEWINNSPIEL" hieß. Beide Richtungen stehen
// hier, und die Gegenprobe ist die wichtigere von beiden: ohne sie hieße „keine
// Namens-Behauptung" bloß „die Behauptung gibt es gar nicht mehr".

// (G1) ZWEITE GRUPPE, anderer Name — der gemeldete Fall.
alsMitgliedUnter12("GRUENDERIN-HANDY", 18);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kBoesesPaket);
buehne(loadPersistedChats().find((c) => c.id === K_NEU_1705)?.name === FREMDER_NAME,
  "8o: die zweite Karte heißt wirklich anders — sonst prüft (G1) den Fall gar nicht");
ok(gestalt(K_ALT_1705) === "kreis.groupMoveUnverifiedTwice",
  `anderer Name → KEINE Namens-Behauptung (war ${gestalt(K_ALT_1705)})`);

// (G2) ZWEITE GRUPPE, gleicher Name — der harmlose Normalfall (die Gründerin
// kündigt von ihrem Zweitgerät an, die Gruppe heißt wie sie heißt).
alsMitgliedUnter12("GRUENDERIN-HANDY", 18);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kVomZweitgeraet);
buehne(loadPersistedChats().find((c) => c.id === K_NEU_1705)?.name === "Unsere Runde",
  "8o: die zweite Karte heißt wirklich gleich — sonst prüft (G2) den Fall gar nicht");
ok(gestalt(K_ALT_1705) === "kreis.groupMoveUnverifiedTwiceSameName",
  `gleicher Name → die Behauptung darf stehen (war ${gestalt(K_ALT_1705)})`);

// (G3) WARTENDE EINLADUNG, anderer Name — dieselbe Frage in der anderen
// Gestalt. Unter 12, denn nur dort wartet sie wirklich.
alsMitgliedUnter12("GRUENDERIN-HANDY", 6);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kBoesesPaket);
buehne(aufnahmeModul.heldGroupInvitation(K_NEU_1705)?.name === FREMDER_NAME,
  "8o: die wartende Einladung trägt wirklich den fremden Namen");
ok(gestalt(K_ALT_1705) === "kreis.groupMoveUnverifiedHeld",
  `anderer Name in der Einladung → KEINE Namens-Behauptung (war ${gestalt(K_ALT_1705)})`);

// (G4) WARTENDE EINLADUNG, gleicher Name.
alsMitgliedUnter12("GRUENDERIN-HANDY", 6);
await empfangeGruppenEreignis(`${K_MIA}:${kZweitgeraet}`, kVomZweitgeraet);
buehne(aufnahmeModul.heldGroupInvitation(K_NEU_1705)?.name === "Unsere Runde",
  "8o: die wartende Einladung trägt wirklich denselben Namen");
ok(gestalt(K_ALT_1705) === "kreis.groupMoveUnverifiedHeldSameName",
  `gleicher Name in der Einladung → die Behauptung darf stehen (war ${gestalt(K_ALT_1705)})`);

// UND DER NAME AUS DEM PAKET STEHT WEITER NIRGENDS. Die beiden Werte werden
// VERGLICHEN, nicht gezeigt — was herauskommt, ist ein Schlüssel, den wir
// geschrieben haben, und kein Text vom Draht (**S17**, **R1**).
for (const k of dieFuenf) {
  warnPoint(!deTexte[k].includes(FREMDER_NAME) && !/\{\{/.test(deTexte[k]),
    `kein Satz trägt einen fremden Text oder einen Schlitz dafür (${k})`);
}

// ── (H) DER TRICHTER FÜR EINE AUSGEMUSTERTE EINLADUNG (1705s) ─────────────
//
// Befund des Testers (1705q), und er ist der DRITTE derselben Sorte: an der
// Absage hing dreimal ein Räumen, das an einer Aufruf-Stelle stand und dort
// vergessen wurde. 1705g baute es, 1705j fand die zweite Richtung, und hier
// ist eine dritte Tür — ein MITGLIED der alten Gruppe (es kennt ihre Kennung,
// 11.35) kündigt seine eigene gebundene Gruppe darauf an, die Einladung wird
// zur Verwalter-Frage, und danach nimmt dasselbe Mitglied den Eingeladenen mit
// einem gewöhnlichen `member_removed` wieder heraus. Die Zeile fiel still auf
// den schlichten Satz zurück und stand dann für immer.
//
// Beim dritten Mal wird die BAUFORM geändert (**A20**): es gibt jetzt eine
// Stelle, durch die jede Ausmusterung läuft, und die reine Schreib-Bewegung
// ist nicht mehr exportiert. Dieser Abschnitt misst beides — dass es KEINEN
// zweiten Weg gibt, und dass der eine sich richtig entscheidet.

const { retireHeldGroupInvitation, loadHeldGroupInvitations } = aufnahmeModul;
const { applyHeldGroupInvitation, drainHeldGroupInvitations } =
  await import("../src/app/lib/group-invitation-apply.ts");

// ── (H1) ES GIBT KEINEN ZWEITEN WEG ───────────────────────────────────────
//
// Der stärkste Halt des Abschnitts, und der einzige, der auch für Aufruf-
// Stellen gilt, die dieser Lauf nicht fährt: die Schreib-Bewegung ist privat.
// Wer künftig eine Einladung ausmustert, KANN den Trichter nicht umgehen
// (**S12**) — er findet gar nichts anderes.
ok(aufnahmeModul.dropHeldGroupInvitation === undefined,
  "die reine Schreib-Bewegung ist nicht mehr exportiert — das war das Schlupfloch");
ok(typeof retireHeldGroupInvitation === "function",
  "und der Trichter steht an ihrer Stelle");
{
  const quellen = ["../src/app/lib/group-invitation-apply.ts", "../src/app/hooks/use-child-actions.ts",
    "../src/app/hooks/use-p2p-handlers.ts", "../src/app/components/KreisScreen.tsx"];
  const nennt = quellen.filter((f) =>
    readFileSync(new URL(f, import.meta.url), "utf8").includes("dropHeldGroupInvitation"));
  warnPoint(nennt.length === 0,
    `keine Stelle ausserhalb des Moduls nennt die alte Tür noch (${JSON.stringify(nennt)})`);
}

// ── (H2) DER TRICHTER ENTSCHEIDET AM AUSGANG, NICHT AN EINER ABSICHT ──────
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
noteRefusedGroupMove("group-h1", "group-gh1");
retireHeldGroupInvitation("group-gh1", null);
ok(refusedGroupMoveFor("group-h1") === "",
  "ist KEINE Gruppe daraus geworden, fällt die Absage mit");
noteRefusedGroupMove("group-h2", "group-gh2");
retireHeldGroupInvitation("group-gh2", { name: "Evas Kreis" });
ok(refusedGroupMoveFor("group-h2") === "group-gh2",
  "ist eine Gruppe daraus geworden, BLEIBT sie — die Zeile sagt dann „daneben steht jetzt eine zweite\"");

// ── (H3) DIE TÜR DES TESTERS, gefahren ────────────────────────────────────
//
// Eva ist Mitglied in Bens Runde und kennt darum deren Kennung. Sie kündigt
// ihre EIGENE gebundene Gruppe darauf an — abgelehnt, Absage gemerkt, Einladung
// als Verwalter-Frage geparkt. Dann zieht sie zurück.
const HQ_ALT = "group-1705aaaa3333444455bb";
const evasZweite = await gebundeneKennungVon(EVA_KONTO);

function alsKindInBensRunde() {
  store.clear();
  alsGeraet(KONTO, K_MIA, "Mia");
  saveFsk({ level: 6, verified: true, verifiedAt: "2026-01-01T00:00:00.000Z", method: "parent" });
  store.set("aregoland_identity", JSON.stringify({ deviceId: K_MIA, displayName: "Mia", is_child: true }));
  initGroupSync();
  initGroupMoveFollow();
  saveGroupMeta({ id: HQ_ALT, name: "Bens Runde", createdAt: "2026-01-02T03:04:05.000Z" });
  saveGroupMembers(HQ_ALT, [
    { deviceId: BEN, displayName: "Ben", role: "owner" },
    { deviceId: EVA, displayName: "Eva", role: "member" },
    { deviceId: K_MIA, displayName: "Mia", role: "member" },
  ]);
  savePersistedChat({ id: HQ_ALT, name: "Bens Runde", isGroup: true, lastMessage: "x",
    time: "10:00", sortKey: 42, unreadCount: 0, roomId: HQ_ALT });
}

const evasMitglieder = [
  { deviceId: EVA, displayName: "Eva", role: "owner" },
  { deviceId: K_MIA, displayName: "Mia", role: "member" },
];
const evasAnkuendigung = await baueAnkuendigung({
  konto: EVA_KONTO, absender: EVA, name: "Evas Kreis", gruppe: evasZweite,
  movedFrom: HQ_ALT, mitglieder: evasMitglieder,
});

alsKindInBensRunde();
await empfangeGruppenEreignis(`${K_MIA}:${EVA}`, evasAnkuendigung);
buehne(refusedGroupMoveFor(HQ_ALT) === evasZweite && !!aufnahmeModul.heldGroupInvitation(evasZweite),
  "8o: die Bühne des Testers steht — Absage gemerkt, Einladung wartet");
ok(gestalt(HQ_ALT) === "kreis.groupMoveUnverifiedHeld",
  `die Zeile zeigt auf die wartende Einladung (war ${gestalt(HQ_ALT)})`);
ok(loadGroupMeta(HQ_ALT) !== null,
  "und Bens Runde steht unverändert da — an ihr ist gar nichts");

// Und jetzt zieht Eva zurück: ein gewöhnliches `member_removed`, von ihrer
// eigenen Leitung, auf ihre eigene Gruppe.
await empfangeGruppenEreignis(`${K_MIA}:${EVA}`, {
  _t: "group_event", groupId: evasZweite, action: "member_removed",
  memberDeviceId: K_MIA, senderDeviceId: EVA, senderName: "Eva", ts: new Date().toISOString(),
});
ok(!aufnahmeModul.heldGroupInvitation(evasZweite),
  "die wartende Einladung ist weg — so weit war es immer richtig");
ok(refusedGroupMoveFor(HQ_ALT) === "",
  "UND DIE ZEILE GEHT MIT — kein stiller Rückfall auf einen anderen Satz (0.1.80)");
ok(gestalt(HQ_ALT) === "",
  "an Bens Runde steht danach gar keine Zeile mehr");

// ── (H4) DER NACHWEIS HÄLT NICHT MEHR (`drainHeldGroupInvitations`) ───────
//
// Der erste der beiden Wege, die der Tester benannt und ausdrücklich NICHT
// gefahren hat. Er erreicht denselben Rückfall: die Einladung fällt weg, ohne
// dass eine Gruppe daraus wird.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
initGroupMoveFollow();
saveGroupMeta({ id: HQ_ALT, name: "Bens Runde", createdAt: "2026-01-02T03:04:05.000Z" });
saveGroupMembers(HQ_ALT, [{ deviceId: BEN, displayName: "Ben", role: "owner" },
  { deviceId: ICH, displayName: "Ich", role: "member" }]);
noteRefusedGroupMove(HQ_ALT, evasZweite);
// Eine gehaltene Einladung OHNE gültigen Nachweis auf eine gebundene Kennung:
// `evaluateGroupFounderBinding` weist sie ab, es entsteht keine Gruppe.
parkGroupInvitation({
  groupId: evasZweite, name: "Evas Kreis", members: evasMitglieder,
  senderDeviceId: EVA, fromInvitation: true, heldAt: Date.now(),
}, { me: ICH, inviterName: "Eva" });
buehne(!!aufnahmeModul.heldGroupInvitation(evasZweite) && refusedGroupMoveFor(HQ_ALT) === evasZweite,
  "8o: Einladung ohne Nachweis und Absage stehen");
const ohneNachweis = await applyHeldGroupInvitation(
  aufnahmeModul.heldGroupInvitation(evasZweite), { deviceId: ICH, displayName: "Ich" });
buehne(ohneNachweis === null, "8o: der Nachweis hält wirklich nicht — sonst misst (H4) etwas anderes");
await drainHeldGroupInvitations({ deviceId: ICH, displayName: "Ich" });
ok(!aufnahmeModul.heldGroupInvitation(evasZweite),
  "der Nachhol-Lauf mustert die Einladung aus");
ok(loadGroupMeta(evasZweite) === null,
  "und es entsteht keine Gruppe — das ist der Fall, um den es geht");
ok(refusedGroupMoveFor(HQ_ALT) === "",
  "also fällt die Absage mit — derselbe Rückfall, dieselbe Antwort");

// ── (H5) DAS JA DES VERWALTERS ────────────────────────────────────────────
//
// Der zweite benannte Weg (`use-child-actions.ts`). Er liegt tief in einem
// React-Hook hinter Unterschriften-Prüfung und Verwalter-Schlüsseln; gefahren
// wird darum, woraus er sich zusammensetzt — dieselbe Antwort von
// `applyHeldGroupInvitation`, in denselben Trichter. Dass er den Trichter
// wirklich nimmt, hält (H1): einen anderen Weg gibt es nicht mehr.
//
// BEIDE Ausgänge, denn hier ist der Unterschied entscheidend: sagt der
// Verwalter ja und es entsteht eine Gruppe, muss die Zeile BLEIBEN — sie sagt
// dann, was die vorige Gestalt für genau diesen Fall angekündigt hat.
store.clear();
alsGeraet(KONTO, ICH);
initGroupSync();
saveGroupMeta({ id: HQ_ALT, name: "Bens Runde", createdAt: "2026-01-02T03:04:05.000Z" });
noteRefusedGroupMove(HQ_ALT, evasZweite);
retireHeldGroupInvitation(evasZweite, { name: "Evas Kreis" });
ok(refusedGroupMoveFor(HQ_ALT) === evasZweite,
  "Ja des Verwalters MIT Gruppe → die Zeile bleibt und wird zur zweiten Gestalt");
noteRefusedGroupMove(HQ_ALT, evasZweite);
retireHeldGroupInvitation(evasZweite, null);
ok(refusedGroupMoveFor(HQ_ALT) === "",
  "Ja des Verwalters OHNE Gruppe (Nachweis hält nicht mehr) → die Zeile geht");

// ── (F) Die Schreib-Stelle selbst ──────────────────────────────────────────
store.clear();
alsGeraet(KONTO, ICH);
ok(refusedGroupMoveFor("group-aaa") === "" && allRefusedGroupMoves().length === 0,
  "ein leeres Buch antwortet leer");
noteRefusedGroupMove("group-aaa", "group-gbbb");
ok(refusedGroupMoveFor("group-aaa") === "group-gbbb", "ein Eintrag lässt sich schreiben und lesen");
noteRefusedGroupMove("group-aaa", "group-gccc");
ok(refusedGroupMoveFor("group-aaa") === "group-gccc",
  "die JÜNGSTE Absage gewinnt — beide Geräte der Gründerin kündigen an (1414ac)");
noteRefusedGroupMove("group-aaa", "group-aaa");
ok(refusedGroupMoveFor("group-aaa") === "group-gccc",
  "eine Absage auf sich selbst wird nicht angenommen — sie zeigte auf nichts");
clearRefusedGroupMoveByAnnounced("group-gccc");
ok(refusedGroupMoveFor("group-aaa") === "", "das Räumen über die ANGEKÜNDIGTE Kennung trifft den Eintrag");
noteRefusedGroupMove("group-aaa", "group-gbbb");
clearRefusedGroupMove("group-aaa");
ok(refusedGroupMoveFor("group-aaa") === "", "und das Räumen über die eigene Kennung ebenso");
store.set(REFUSED_KEY, '{"group-aaa":{"announced":""},"group-bbb":"kaputt"}');
ok(allRefusedGroupMoves().length === 0,
  "Schrott zählt als kein Eintrag — ein Merker ins Leere brächte eine Zeile über nichts");

// ── Ergebnis ────────────────────────────────────────────────────────────────
//
// DER BODEN (1414ci). Die Zahl der Prüfzeilen stand bis hierher als Angabe in
// Card 11.36 und im Gate-Kommentar — und ist binnen zwei Tagen zweimal
// auseinandergelaufen, beim zweiten Mal durch ein FREMDES Deckblatt (1484), das
// hier sauber gearbeitet hat und unsere Card gar nicht liest. Eine Angabe, die
// jeder Fremde still ungültig machen kann, trägt nichts: wer 245 misst und 227
// liest, weiß nicht, ob achtzehn dazugekommen oder achtzehn ausgefallen sind.
//
// Der Boden dreht das um. Wachsen ist frei — wer Prüfzeilen HINZUFÜGT, muss
// nichts nachziehen. Nur Schrumpfen fällt auf, und genau das ist der Unfall,
// vor dem die Zahl schützen sollte: ein Abschnitt, der beim Umbau stillschweigend
// verschwindet, während der Lauf grün bleibt.
//
// Wer hier wirklich Prüfzeilen entfernt, setzt den Boden bewusst herunter und
// schreibt dazu, was wegfällt. Das ist die Reibung, die gewollt ist.
//
// Der Boden schützt, was bis zu seiner Zahl reicht — nicht mehr. Wer einen
// Abschnitt HINZUFÜGT und ihn geschützt haben will, hebt ihn darum mit an; wer
// nur nebenbei Zeilen dazulegt (ein fremdes Deckblatt), muss nichts tun. Genau
// diese Freiheit war der Zweck: 1484 hat hier sauber gearbeitet und unsere Card
// nicht gelesen, und das soll es auch nicht müssen.
//
// GEZÄHLT WIRD, WAS DER LAUF ERREICHT HAT — nicht, was gelungen ist (1414cp).
// `pass + fail`, nicht `pass`: sonst senkt JEDE echte rote Zeile den Zähler,
// der Boden feuert mit, und seine Meldung sagt dem Suchenden, jemand habe
// Prüfzeilen ENTFERNT — obwohl nichts entfernt wurde. Gemessen: der Mutant
// `angekuendigt = true` macht 3 Zeilen rot und ergab mit `pass` 242 ok / 4 fail,
// mit `pass + fail` 242 ok / 3 fail. Der Boden ist dafür da, ein still
// verschwundenes Stück zu fangen, und darf keinen einzigen echten Fund
// mit einer falschen Diagnose überschreiben.
// 2457f: 61 reached points (section 9 and the de.json/source reads in 8o) now report through warnPoint and are not counted — 374 − 61.
const BODEN = 313;
const erreicht = pass + fail;
if (erreicht < BODEN) {
  fail++;
  console.error(`FAIL: dieser Lauf erreicht ${erreicht} Prüfzeilen, erwartet sind mindestens ${BODEN} — es ist ein Stück ausgefallen. Wer bewusst welche entfernt, setzt den Boden herunter.`);
}
console.log(`\ngroup-move.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
