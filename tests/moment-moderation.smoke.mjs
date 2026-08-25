// Smoke für das Gründer-Entfernen bei Momenten (moments.ts, 11.8 — Aufgabe 1323).
//
// Aras 1323: „Ich als Gruppen Gründer würde gerne es auch moderieren können. Ich
// meine Momente, auch löschen können wo andere angelegt haben." Der Gründer
// (`owner`) und der von ihm ernannte `admin` schicken dafür ein `moment_revoke`
// mit gesetztem `removedBy`. Das Paket LÖSCHT Daten auf fremden Geräten — die
// Erlaubnis dafür entscheidet allein die Rollen-Prüfung beim EMPFÄNGER.
//
// Abgesichert (die drei Wege, auf denen sich das Recht erschleichen ließe):
//   • Autorität NUR aus dem eigenen Spiegel (S17): einfaches Mitglied wird
//     abgewiesen, ein behaupteter Absender im Body ändert nichts, und der
//     Gründer einer ANDEREN Gruppe entfernt hier nichts.
//   • Ohne VERGEBENE Gruppen-Kennung am gespeicherten Moment gibt es keine
//     Gruppe, in der eine Rolle gelten könnte — fail-closed. Eine vom Absender
//     mitgeschickte Kennung erteilt kein Recht.
//   • Beim VERFASSER bleibt die Stelle mit einer nüchternen Zeile stehen (er
//     erführe sonst nie, warum sein Beitrag verschwand), bei allen anderen ist
//     der Moment weg — eine Lösch-Spur vor der Gruppe wäre die öffentliche
//     Markierung eines Menschen.
//   • Die Markierung übersteht den GERÄTE-ABGLEICH in beiden LWW-Richtungen und
//     nimmt danach keinen Inhalt mehr an (Herz, Kommentar, Nachzügler-Paket).
//
// Läuft als:  npx tsx tests/moment-moderation.smoke.mjs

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

const {
  applyRemoteMomentRevoke,
  applySyncedMoment,
  addMomentPending,
  dropMomentFromPending,
  loadMomentPending,
  loadMoments,
  mayModerateGroup,
  momentSyncState,
  isMomentRemoved,
  applyMomentReaction,
  applyMomentComment,
  applyReceivedMoment,
} = await import("../src/app/lib/moments.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

// Zeit-Achse relativ zur echten Uhr (Fehler #81): festes Kalender-Datum verboten.
const ANKER = Date.now() - 10 * 86_400_000;
const t = (tage, stunden = 10) => new Date(ANKER + tage * 86_400_000 + stunden * 3_600_000).toISOString();

/** Ich bin „MEIN-HANDY"; wer sonst noch auftaucht, ist ein fremdes Gerät. */
const alsIch = (deviceId = "MEIN-HANDY") =>
  store.set("aregoland_identity", JSON.stringify({ deviceId, displayName: "Ich" }));

/**
 * Mitglieder-Spiegel setzen. GENAU das ist die Quelle der Autorität — was im
 * Paket steht, wird hier nirgends eingetragen.
 */
const spiegel = (map) => store.set("aregoland_group_members", JSON.stringify(map));

const GRUPPE = {
  "group-ab": [
    { deviceId: "GRUENDER", displayName: "Mama", role: "owner" },
    { deviceId: "ADMIN", displayName: "Papa", role: "admin" },
    { deviceId: "MITGLIED", displayName: "Lea", role: "member" },
    { deviceId: "MEIN-HANDY", displayName: "Ich", role: "member" },
  ],
  "group-fremd": [
    { deviceId: "FREMD-GRUENDER", displayName: "Ben", role: "owner" },
  ],
};

const momentVon = (authorDeviceId, over = {}) => ({
  id: "moment-1",
  authorDeviceId,
  authorName: authorDeviceId === "MEIN-HANDY" ? "Ich" : "Lea",
  text: "Hallo Gruppe",
  photo: "data:image/jpeg;base64,AAAA",
  createdAt: t(0),
  updatedAt: t(0),
  groupId: "group-ab",
  recipients: [{ deviceId: "GRUENDER", name: "Mama" }, { deviceId: "MITGLIED", name: "Lea" }],
  ...over,
});

/** Frischer Ausgangszustand: ein Moment liegt lokal, der Spiegel steht. */
const lege = (moment) => {
  store.clear();
  alsIch();
  spiegel(GRUPPE);
  store.set("aregoland_moments", JSON.stringify([moment]));
};

/** Ein Moderations-Paket, wie es über die Leitung käme. */
const paket = (over = {}) => ({
  _t: "moment_revoke",
  momentId: "moment-1",
  authorDeviceId: "MITGLIED",
  deletedAt: t(1),
  removedBy: { name: "Mama" },
  ...over,
});

// ── 1) Wer darf moderieren — die Regel für sich ─────────────────────────────
store.clear(); alsIch(); spiegel(GRUPPE);
ok(mayModerateGroup("group-ab", "GRUENDER") === true, "Gründer darf moderieren");
ok(mayModerateGroup("group-ab", "ADMIN") === true, "vom Gründer ernannter Admin darf moderieren");
ok(mayModerateGroup("group-ab", "MITGLIED") === false, "einfaches Mitglied darf NICHT moderieren");
ok(mayModerateGroup("group-ab", "UNBEKANNT") === false, "wer gar nicht in der Gruppe ist, darf nicht");
ok(mayModerateGroup("group-fremd", "GRUENDER") === false, "der Gründer von nebenan hat hier keine Rolle");
ok(mayModerateGroup("", "GRUENDER") === false, "ohne Gruppe keine Rolle");
ok(mayModerateGroup("group-ab", "") === false, "ohne Gerät keine Rolle");
// Zwei fremde, einander unbekannte Geräte dürfen sich nicht über die
// Personen-Auflösung treffen (sie fällt auf die Geräte-ID selbst zurück).
ok(mayModerateGroup("group-ab", "FREMD-GRUENDER") === false, "fremdes Gerät bekommt keine Rolle geschenkt");

// ── 2) Annahme des Pakets: nur der Gründer/Admin kommt durch ────────────────
lege(momentVon("MITGLIED"));
ok(applyRemoteMomentRevoke(paket(), "MITGLIED") === false, "einfaches Mitglied wird abgewiesen");
ok(loadMoments().length === 1, "… und der Moment liegt unversehrt weiter da");

lege(momentVon("MITGLIED"));
// Der klassische Erschleich-Versuch: das Mitglied SCHREIBT den Gründer in den
// Body. Maßgeblich ist der Transport-Peer, nie das Feld.
ok(applyRemoteMomentRevoke(paket({ senderDeviceId: "GRUENDER", removedBy: { name: "Mama" } }), "MITGLIED") === false,
   "ein behaupteter Absender im Body erteilt kein Recht (S17)");
ok(loadMoments().length === 1, "… Moment bleibt");

lege(momentVon("MITGLIED"));
// Zweiter Versuch: eine mitgeschickte Mitglieder-Liste. Gelesen wird nur der
// eigene Spiegel — ein Feld im Paket wird nirgends nachgeschlagen.
ok(applyRemoteMomentRevoke(paket({ members: [{ deviceId: "MITGLIED", role: "owner" }] }), "MITGLIED") === false,
   "eine mitgeschickte Mitglieder-Liste erteilt kein Recht");
ok(loadMoments().length === 1, "… Moment bleibt");

lege(momentVon("MITGLIED"));
ok(applyRemoteMomentRevoke(paket(), "FREMD-GRUENDER") === false, "der Gründer einer ANDEREN Gruppe entfernt hier nichts");
ok(loadMoments().length === 1, "… Moment bleibt");

lege(momentVon("MITGLIED"));
ok(applyRemoteMomentRevoke(paket(), null) === false, "ohne Transport-Peer wird nichts angenommen");

lege(momentVon("MITGLIED"));
ok(applyRemoteMomentRevoke(paket(), "GRUENDER") === true, "der Gründer wird angenommen");
ok(loadMoments().length === 0, "… bei einem übrigen Mitglied ist der Moment spurlos weg");

lege(momentVon("MITGLIED"));
ok(applyRemoteMomentRevoke(paket(), "ADMIN") === true, "der Admin wird angenommen");
ok(loadMoments().length === 0, "… Moment weg");

// ── 3) Ohne vergebene Gruppen-Kennung: fail-closed ──────────────────────────
lege(momentVon("MITGLIED", { groupId: undefined }));
ok(applyRemoteMomentRevoke(paket(), "GRUENDER") === false,
   "ein Moment OHNE vergebene Kennung wird nicht entfernt — es gibt keine Gruppe, in der eine Rolle gälte");
ok(loadMoments().length === 1, "… Moment bleibt");
// Und die Kennung lässt sich nicht nachreichen: gelesen wird `stored`, nie `msg`.
ok(applyRemoteMomentRevoke(paket({ groupId: "group-ab" }), "GRUENDER") === false,
   "eine vom Absender behauptete Kennung erteilt kein Lösch-Recht");
ok(loadMoments().length === 1, "… Moment bleibt");

// Gegenprobe zum Wert des vorigen Checks: mit vergebener Kennung geht es sehr wohl.
lege(momentVon("MITGLIED"));
ok(applyRemoteMomentRevoke(paket(), "GRUENDER") === true, "Gegenprobe: mit VERGEBENER Kennung greift dieselbe Prüfung");

// ── 4) Beim Verfasser bleibt die Stelle stehen ──────────────────────────────
lege(momentVon("MEIN-HANDY", { authorName: "Ich" }));
ok(applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-HANDY" }), "GRUENDER") === true, "beim Verfasser wird das Paket angenommen");
const markiert = loadMoments()[0];
ok(!!markiert && isMomentRemoved(markiert), "… der Moment ist nicht weg, sondern markiert");
ok(markiert.removedBy?.name === "Mama", "… die Zeile nennt WER (Name aus dem eigenen Spiegel)");
ok(markiert.text === "" && !markiert.photo && !markiert.video, "… Inhalt und Medien sind raus");
ok(!("reason" in (markiert.removedBy ?? {})), "… und NIE warum (den Grund erklärt der Gründer selbst, P11)");
ok(markiert.updatedAt > momentVon("MEIN-HANDY").updatedAt,
   "… der Stempel ist angehoben, sonst überschriebe ein Schwestergerät die Zeile mit seinem Voll-Stand");
ok(applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-HANDY" }), "GRUENDER") === false, "ein zweites Paket erneuert die Zeile nicht");

// Ein Zweitgerät des Verfassers bekommt dasselbe Paket direkt — gleiche Wirkung.
lege(momentVon("MEIN-TABLET"));
store.set("aregoland_device_sync_known_devices", JSON.stringify(["MEIN-TABLET"]));
ok(applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-TABLET" }), "GRUENDER") === true, "Zweitgerät des Verfassers: angenommen");
ok(isMomentRemoved(loadMoments()[0]), "… auch dort bleibt die Stelle mit der Zeile stehen");

// Der Name ist Anzeige-Hilfe, keine Wahrheit: aus dem eigenen Spiegel geholt,
// und eine Geräte-Kennung als „Name" (961) wird verworfen.
lege(momentVon("MEIN-HANDY"));
applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-HANDY", removedBy: { name: "Der Chef" } }), "GRUENDER");
ok(loadMoments()[0].removedBy?.name === "Mama", "der Spiegel-Name schlägt den behaupteten Namen");
lege(momentVon("MEIN-HANDY"));
spiegel({ ...GRUPPE, "group-ab": GRUPPE["group-ab"].map((m) => (m.deviceId === "GRUENDER" ? { ...m, displayName: "a1b2c3d4e5f6" } : m)) });
applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-HANDY", removedBy: { name: "Mama" } }), "GRUENDER");
ok(loadMoments()[0].removedBy?.name === "Mama", "eine Geräte-Kennung als Spiegel-Name wird verworfen, der brauchbare Name gewinnt");
lege(momentVon("MEIN-HANDY"));
spiegel({ ...GRUPPE, "group-ab": GRUPPE["group-ab"].map((m) => (m.deviceId === "GRUENDER" ? { ...m, displayName: "" } : m)) });
applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-HANDY", removedBy: { name: "a1b2c3d4e5f6" } }), "GRUENDER");
ok(loadMoments()[0].removedBy?.name === "", "gar kein brauchbarer Name → leer (die Oberfläche sagt dann nur „aus der Gruppe entfernt“)");

// ── 5) Die Markierung nimmt keinen Inhalt mehr an ───────────────────────────
lege(momentVon("MEIN-HANDY"));
applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-HANDY" }), "GRUENDER");
ok(applyMomentReaction({ _t: "moment_react", momentId: "moment-1", deviceId: "MITGLIED", name: "Lea", on: true, at: t(2) }, "MITGLIED") === false,
   "ein Herz aus der Outbox füllt die leere Stelle nicht wieder auf");
ok(applyMomentComment({ _t: "moment_comment", momentId: "moment-1", comment: { id: "c-1", authorDeviceId: "MITGLIED", authorName: "Lea", text: "?", createdAt: t(2) } }, "MITGLIED") === false,
   "ein Kommentar aus der Outbox ebenso wenig");

// ── 6) Geräte-Abgleich: die Zeile übersteht beide LWW-Richtungen ────────────
//
// ACHTUNG beim Lesen: die Zeile, die das Paket oben setzt, trägt den Stempel der
// ECHTEN Uhr (`stampAfter`) — gegen sie ist jeder Stand auf der `t()`-Achse alt,
// und die LWW-Zweige unten wären gar nicht erreichbar. Für diesen Abschnitt kommt
// die Zeile darum so herein, wie sie ein SCHWESTERGERÄT herüberreicht: mit einem
// kontrollierten Stempel. (Erst so schlagen die Gegenproben an — ohne den Griff
// laufen die Prüfungen grün durch, egal was im Merge steht.)
const legeMarkiert = (stamp) => {
  lege(momentVon("MEIN-HANDY", { updatedAt: stamp }));
  applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: stamp, text: "", photo: undefined, removedBy: { name: "Mama", at: stamp } }));
};

// Ein Nachzügler-Paket über die LEITUNG (Voll-Stand mit frischerem Stempel) darf
// den entfernten Moment nicht wieder auferstehen lassen. Konto-gebunden kommt es
// von meinem eigenen Zweitgerät, das die Zeile noch nicht kennt.
legeMarkiert(t(3));
store.set("aregoland_device_sync_known_devices", JSON.stringify(["MEIN-TABLET"]));
ok(applyReceivedMoment(momentVon("MEIN-HANDY", { updatedAt: t(9), text: "wieder da" }), "MEIN-TABLET") === true,
   "der Nachzügler kommt durch die Bindung (sonst prüfte der Merge unten nichts)");
const nachNachzuegler = loadMoments()[0];
ok(isMomentRemoved(nachNachzuegler) && nachNachzuegler.text === "" && !nachNachzuegler.photo,
   "ein spätes Paket lässt den entfernten Moment nicht wieder auferstehen");

// Richtung A — das Schwestergerät kennt das Paket noch nicht und schickt seinen
// FRISCHEREN Voll-Stand herüber (z.B. weil dort gerade ein Herz eintraf).
legeMarkiert(t(3));
ok(applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: t(9), text: "voller Stand vom Tablet", hearts: [{ deviceId: "MITGLIED", name: "Lea", at: t(9), on: true }] })) === true,
   "der frischere Voll-Stand wird überhaupt verarbeitet (sonst prüfte der Merge unten nichts)");
const nachA = loadMoments()[0];
ok(isMomentRemoved(nachA), "frischerer Voll-Stand vom Schwestergerät nimmt die Zeile NICHT weg");
ok(nachA.text === "" && !nachA.photo && !(nachA.hearts ?? []).length, "… und füllt sie auch nicht wieder auf");

// Richtung B — dieses Gerät kennt das Paket noch nicht, das Schwestergerät schon.
lege(momentVon("MEIN-HANDY"));
const zeile = { name: "Mama", at: t(3) };
ok(applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: t(3), text: "", photo: undefined, removedBy: zeile })) === true,
   "die Zeile reist zum Schwestergerät herüber");
ok(isMomentRemoved(loadMoments()[0]), "… und steht dort an derselben Stelle");
ok(!loadMoments()[0].photo, "… ohne Medien");

// Richtung B ohne neueren Stempel: sie muss trotzdem übernommen werden.
lege(momentVon("MEIN-HANDY", { updatedAt: t(6) }));
applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: t(3), removedBy: zeile }));
ok(isMomentRemoved(loadMoments()[0]), "die Zeile reist auch ohne neueren Stempel herüber");

// Ein neu hereinkommender Eintrag, der schon markiert ist, kommt leer an.
lege(momentVon("MEIN-HANDY"));
store.set("aregoland_moments", "[]");
applySyncedMoment(momentVon("FREMD", { id: "moment-neu", removedBy: zeile, text: "sollte weg", photo: "data:image/jpeg;base64,BBBB" }));
const neuLeer = loadMoments().find((m) => m.id === "moment-neu");
ok(!!neuLeer && neuLeer.text === "" && !neuLeer.photo, "ein markierter Eintrag kommt auch beim Erst-Empfang leer an");

// Der markierte Moment steht weiter im Stand nach draußen — fehlte er, läse ihn
// das Schwestergerät beim Delta als GELÖSCHT und die Zeile wäre dort weg.
lege(momentVon("MEIN-HANDY"));
applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-HANDY" }), "GRUENDER");
const imStand = momentSyncState().find((m) => m.id === "moment-1");
ok(!!imStand && !!imStand.removedBy, "der markierte Moment steht mit seiner Zeile im Stand nach draußen");

// ── 7) Wartende Pakete zum Moment fallen weg ───────────────────────────────
lege(momentVon("MITGLIED"));
addMomentPending("room-1", { kind: "react", momentId: "moment-1", msg: { _t: "moment_react", momentId: "moment-1", deviceId: "MEIN-HANDY", name: "Ich", on: true, at: t(1) } });
addMomentPending("room-2", { kind: "comment", momentId: "moment-1", msg: { _t: "moment_comment", momentId: "moment-1", comment: { id: "c-2", authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "hi", createdAt: t(1) } } });
addMomentPending("room-2", { kind: "react", momentId: "moment-9", msg: { _t: "moment_react", momentId: "moment-9", deviceId: "MEIN-HANDY", name: "Ich", on: true, at: t(1) } });
applyRemoteMomentRevoke(paket(), "GRUENDER");
ok(loadMomentPending("room-1").length === 0 && loadMomentPending("room-2").length === 1,
   "das Entfernen räumt alle wartenden Pakete ZU DIESEM Moment aus allen Leitungen — fremde bleiben liegen");

// dropMomentFromPending für sich (der Sender ruft es direkt).
lege(momentVon("MITGLIED"));
addMomentPending("room-3", { kind: "post", momentId: "moment-1", moment: momentVon("MITGLIED") });
dropMomentFromPending("moment-1");
ok(loadMomentPending("room-3").length === 0, "dropMomentFromPending räumt die Leitung");

// ── 8) Der Autoren-Rückzug bleibt, wie er war ──────────────────────────────
lege(momentVon("MITGLIED"));
ok(applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "moment-1", authorDeviceId: "MITGLIED", deletedAt: t(1) }, "GRUENDER") === false,
   "ohne removedBy gilt weiter die Autoren-Regel: der Gründer zieht nichts Fremdes zurück");
ok(applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "moment-1", authorDeviceId: "MITGLIED", deletedAt: t(1) }, "MITGLIED") === true,
   "… der gebundene Autor schon");
ok(loadMoments().length === 0, "… und sein Moment ist weg");

console.log(`\n${fail === 0 ? "✓" : "X"} ${pass} Checks bestanden, ${fail} rot`);
process.exit(fail === 0 ? 0 : 1);
