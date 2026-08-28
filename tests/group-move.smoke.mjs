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

const { migrateGroupsToBoundIds, followGroupMove, moveGroupContentLocal, initGroupMoveFollow } =
  await import("../src/app/lib/group-move.ts");
const { beginGroupMove, groupMovedTo, openGroupMoves, allGroupMoves } =
  await import("../src/app/lib/group-move-log.ts");
const {
  loadGroupMembers, saveGroupMembers, loadGroupMeta, saveGroupMeta, applyIncomingGroup, initGroupSync,
} = await import("../src/app/lib/menschen-group-members.ts");
const { tombstonedAt } = await import("../src/app/lib/device-sync-tombstones.ts");
const { evaluateGroupFounderBinding } = await import("../src/app/lib/group-founder-binding.ts");
const { isBoundGroupId } = await import("../src/app/lib/room-id.ts");
const {
  loadHistory, saveHistory, loadPersistedChats, savePersistedChat,
  savePendingMessage, loadPendingMessages,
} = await import("../src/app/lib/chats.ts");
const { isChatMuted, setChatMuted } = await import("../src/app/lib/chat-mute.ts");
const { addGroupEventPending, loadGroupEventPending } = await import("../src/app/lib/group-event-pending.ts");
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
ok(umzugsZweig.length > 0, "der Umzugs-Zweig steht im Empfangs-Weg");
ok(umzugsZweig.includes("loadGroupMembers(movedFrom)"),
  "die Berechtigung wird im EIGENEN Spiegel der alten Gruppe nachgeschlagen (S17)");
ok(umzugsZweig.includes("role === 'owner'"),
  "und nur die Gründerin der alten Gruppe darf sie umziehen");
ok(umzugsZweig.includes("isSenderAccountBound"),
  "auch von ihrem Zweitgerät aus (konto-gebunden, nicht geräte-exakt)");
ok(umzugsZweig.includes("verdict.kind === 'accept'"),
  "und nur, wenn der Nachweis für die NEUE Kennung aufgeht");
ok(umzugsZweig.includes("!isBoundGroupId(movedFrom)"),
  "eine schon gebundene Kennung zieht nicht um");
const iUmzug = handlerSrc.indexOf("followGroupMove(movedFrom, evt.groupId);");
const iSpiegel = handlerSrc.indexOf("const senderIsOwner = announced.some(");
ok(iUmzug >= 0 && iSpiegel >= 0 && iUmzug < iSpiegel,
  "der Umzug läuft VOR dem Anlegen des neuen Spiegels — sonst überschriebe er den frischen Namen");

// Und der Gegen-Anker am Speicher: die Absicht steht VOR dem Schieben im Buch.
const moveSrc = readFileSync(new URL("../src/app/lib/group-move.ts", import.meta.url), "utf8");
const eigenerUmzug = moveSrc.slice(moveSrc.indexOf("async function moveOwnGroup"), moveSrc.indexOf("export function followGroupMove"));
ok(eigenerUmzug.indexOf("beginGroupMove(") < eigenerUmzug.indexOf("moveGroupContentLocal("),
  "die Absicht steht im Buch, BEVOR der erste Inhalt geschoben wird");
ok(eigenerUmzug.indexOf("finishGroupMove(") > eigenerUmzug.indexOf("purgeGroupContentLocal("),
  "und wird erst abgehakt, wenn die alte Kennung leer ist");
ok(moveSrc.includes("deleteGroupMetaLocalOnly("),
  "die alte Kennung wird OHNE Lösch-Notiz an die anderen Geräte abgebaut");
ok(!/deleteGroupMeta\(/.test(moveSrc.split("deleteGroupMetaLocalOnly(").join("")),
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
  ["removeGroupTimetableLocal", "moveGroupTimetableLocal"],
  ["removeGroupCostsLocal", "moveGroupCostsLocal"],
  ["removeGroupBudgetLocal", "moveGroupBudgetLocal"],
  ["removeGroupAreaState", "moveGroupAreaState"],
  ["removeGroupSettings", "moveGroupSettings"],
  ["deleteAttachmentsForGroup", "moveAttachmentsForGroup"],
]) {
  ok(!purge.includes(raeumt) || move.includes(zieht),
    `was das Räumen mitnimmt (${raeumt}), zieht der Umzug auch um (${zieht})`);
}

// ── Ergebnis ────────────────────────────────────────────────────────────────
console.log(`\ngroup-move.smoke: ${pass} ok, ${fail} fail`);
process.exit(fail === 0 ? 0 : 1);
