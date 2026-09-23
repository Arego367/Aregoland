// Smoke für das Gründer-Entfernen bei Momenten (moments.ts, 11.8 — Aufgabe 1323).
//
// Aras 1323: „Ich als Gruppen Gründer würde gerne es auch moderieren können. Ich
// meine Momente, auch löschen können wo andere angelegt haben." Die Gründerin
// (`owner`) schickt dafür ein `moment_revoke` mit gesetztem `removedBy`. Seit
// 1380 ist sie die EINZIGE privilegierte Person im Kreis — die frühere zweite
// Rolle `admin` konnte niemand vergeben und ist weg. Das Paket LÖSCHT Daten auf fremden Geräten — die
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

// Medien-Speicher (1461) — ohne ihn prueft die Datei den Rueckfall-Zweig
// (Bytes bleiben am Eintrag) statt des echten Wegs.
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
const idb = makeIndexedDB();
globalThis.indexedDB = idb.indexedDB;
/** Die Bytes, wie sie im Medien-Speicher liegen. */
const mediaBytes = (id) => idb.stores.get("media")?.get(id)?.dataUrl ?? null;

const {
  applyRemoteMomentRevoke,
  applySyncedMoment,
  addMomentPending,
  dropMomentFromPending,
  loadMomentPending,
  listMomentPendingRooms,
  loadMoments,
  mayModerateGroup,
  momentSyncState,
  isMomentRemoved,
  applyMomentReaction,
  applyMomentComment,
  applyReceivedMoment,
  addOwnMoment,
  assignMissingMomentGroupIds,
  moderationGroupIdOf,
  mayModerateMoment,
  revetClaimedMomentGroups,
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

/** Wie der Kreis-Schirm die Liste beim Posten baut: der owner aus MEINEM Spiegel. */
const loadGroupMembersFuerTest = (groupId) =>
  (JSON.parse(store.get("aregoland_group_members") ?? "{}")[groupId] ?? [])
    .filter((m) => m.role === "owner")
    .map((m) => m.deviceId);

const momentVon = (authorDeviceId, over = {}) => ({
  id: "moment-1",
  authorDeviceId,
  authorName: authorDeviceId === "MEIN-HANDY" ? "Ich" : "Lea",
  text: "Hallo Gruppe",
  photo: "data:image/jpeg;base64,AAAA",
  createdAt: t(0),
  updatedAt: t(0),
  groupId: "group-ab",
  // BEGLAUBIGT (11.27): so sieht ein Moment aus, dessen Kennung geprüft ist —
  // entweder habe ich ihn selbst gepostet oder der Autor war beim Empfang
  // nachweislich Mitglied genau dieser Gruppe. Nur so eine Kennung begründet ein
  // Lösch-Recht; der Fall OHNE Marke steht weiter unten in Abschnitt 3b.
  groupIdVetted: true,
  // Wen der AUTOR als Moderation anerkennt (11.27) — so sieht ein Moment aus, den
  // eine aktuelle App gepostet hat. Ohne diese Liste darf NIEMAND entfernen; der
  // Fall steht in Abschnitt 3d.
  moderators: ["GRUENDER", "ADMIN"],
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
// 1380: `admin` ist keine Rolle mehr. Ein noch gespeicherter Eintrag aus der
// Zeit, in der ein `member_added` die Rolle aus dem Draht setzen konnte, gilt
// nicht — sonst bliebe die tote Rolle über den Bestand doch am Leben.
ok(mayModerateGroup("group-ab", "ADMIN") === false, "ein gespeicherter `admin` darf NICHT moderieren");
ok(mayModerateGroup("group-ab", "MITGLIED") === false, "einfaches Mitglied darf NICHT moderieren");
ok(mayModerateGroup("group-ab", "UNBEKANNT") === false, "wer gar nicht in der Gruppe ist, darf nicht");
ok(mayModerateGroup("group-fremd", "GRUENDER") === false, "der Gründer von nebenan hat hier keine Rolle");
ok(mayModerateGroup("", "GRUENDER") === false, "ohne Gruppe keine Rolle");
ok(mayModerateGroup("group-ab", "") === false, "ohne Gerät keine Rolle");
// Zwei fremde, einander unbekannte Geräte dürfen sich nicht über die
// Personen-Auflösung treffen (sie fällt auf die Geräte-ID selbst zurück).
ok(mayModerateGroup("group-ab", "FREMD-GRUENDER") === false, "fremdes Gerät bekommt keine Rolle geschenkt");

// ── 2) Annahme des Pakets: nur die Gründerin kommt durch ────────────────────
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
ok(applyRemoteMomentRevoke(paket(), "ADMIN") === false, "ein gespeicherter `admin` wird abgewiesen");
ok(loadMoments().length === 1, "… Moment bleibt");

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

// ── 3b) Eine ABGELEITETE Kennung erteilt nichts (Befund zu 1323b) ──────────
//
// Der Nachzug (11.2, `assignMissingMomentGroupIds`) rät die Gruppe aus der
// Empfänger-Menge und schreibt sie in denselben `groupId`-Platz wie eine geprüfte
// Kennung. Wer beim Entfernen nur „ist eine Kennung da?" fragt, macht das Raten
// zur Rechtsgrundlage — und das Raten ist STEUERBAR.

// Zuerst die Regel für sich: Kennung ja, Beglaubigung nein → kein Recht.
lege(momentVon("MITGLIED", { groupIdVetted: undefined }));
ok(moderationGroupIdOf(loadMoments()[0]) === "", "eine Kennung ohne Beglaubigung begründet keine Autorität");
ok(applyRemoteMomentRevoke(paket(), "GRUENDER") === false,
   "… und der echte Gründer entfernt darüber nichts (fail-closed, trifft auch den Bestand von vorher)");
ok(loadMoments().length === 1, "… der Moment bleibt");

// Wer beglaubigt, beglaubigt sich nicht selbst.
store.clear(); alsIch(); spiegel(GRUPPE);
// 1381: `.done` — der Rueckgabewert traegt jetzt Ergebnis ODER Grund.
const eigener = (await addOwnMoment({
  authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "meiner",
  groupId: "group-ab", recipients: [{ deviceId: "MITGLIED", name: "Lea" }],
})).done;
ok(eigener.groupIdVetted === true, "mein EIGENER Post ist beglaubigt — die Gruppe habe ich selbst gewählt");
// Der Post trägt die Moderations-Liste MIT hinaus — ohne sie käme beim Empfänger
// ein Moment an, den niemand entfernen darf, und die Funktion wäre still tot.
const eigenerMitListe = (await addOwnMoment({
  authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "meiner",
  groupId: "group-ab", recipients: [{ deviceId: "MITGLIED", name: "Lea" }],
  moderators: loadGroupMembersFuerTest("group-ab"),
})).done;
ok(JSON.stringify(eigenerMitListe.moderators) === JSON.stringify(["GRUENDER"]),
   "… und trägt die Moderations-Liste des Autors mit hinaus");
ok(loadMoments().find((m) => m.id === eigenerMitListe.id)?.moderators?.length === 1,
   "… sie liegt auch im Speicher");

store.clear(); alsIch(); spiegel(GRUPPE);
await applyReceivedMoment(momentVon("MITGLIED", { id: "m-v1", groupIdVetted: undefined }), "MITGLIED");
ok(moderationGroupIdOf(loadMoments()[0]) === "group-ab",
   "Empfang beglaubigt, wenn der Autor in MEINEM Spiegel Mitglied dieser Gruppe ist");

store.clear(); alsIch(); spiegel(GRUPPE);
// Der Absender behauptet die Beglaubigung selbst — sie wird weggeworfen und neu
// vergeben. Hier ist der Autor kein Mitglied, also fällt die Kennung ganz weg.
await applyReceivedMoment(momentVon("FREMD", { id: "m-v2", groupIdVetted: true }), "FREMD");
const behauptet = loadMoments()[0];
ok(!behauptet.groupId && !behauptet.groupIdVetted,
   "eine im Paket BEHAUPTETE Beglaubigung wird weggeworfen (sonst schriebe der Absender sie sich selbst)");
ok(!!behauptet, "… der Moment selbst bleibt trotzdem erhalten (1076)");

// Und jetzt der ganze Weg, wie er beim Nutzer abliefe.
console.log("── 3c) End-to-End: Kontakt erschleicht sich Lösch-Recht über eine eigene Gruppe ──");
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
// Alice kennt NUR Mallorys Gruppe. Mallory hat sie ihr angekündigt und dabei die
// Mitglieder-Liste SELBST bestimmt — der Bootstrap in `onGroupAnnounce` übernimmt
// sie bei leerem Spiegel samt Rollen. Also steht Bob darin, ohne je gefragt zu
// werden, und Mallory steht als `owner` da.
spiegel({
  "group-mallory": [
    { deviceId: "MALLORY", displayName: "Mallory", role: "owner" },
    { deviceId: "BOB", displayName: "Bob", role: "member" },
    { deviceId: "ALICE", displayName: "Alice", role: "member" },
  ],
});
const bobsMoment = {
  id: "moment-bob", authorDeviceId: "BOB", authorName: "Bob", text: "Bobs Beitrag",
  photo: "data:image/jpeg;base64,AAAA", createdAt: t(0), updatedAt: t(0),
  groupId: "group-echt",
  // Bobs eigener Spiegel: in seiner ECHTEN Gruppe ist Chefin die Gründerin.
  moderators: ["CHEFIN"],
  recipients: [{ deviceId: "ALICE", name: "Alice" }, { deviceId: "MALLORY", name: "Mallory" }],
};
ok(await applyReceivedMoment(bobsMoment, "BOB") === true, "Bobs Moment kommt bei Alice an");
ok(!loadMoments()[0].groupId, "… die Kennung wird abgenommen, Alice kennt group-echt noch nicht (1076, gewollt)");
const mallorysPaket = { _t: "moment_revoke", momentId: "moment-bob", authorDeviceId: "BOB", deletedAt: t(1), removedBy: { name: "Mallory" } };
ok(applyRemoteMomentRevoke(mallorysPaket, "MALLORY") === false, "Mallorys Paket wird abgewiesen — noch ohne Kennung");
// Der Nachzug läuft, wie ihn der Kreis-Schirm aufruft: Kandidaten sind ALLE
// Gruppen aus Alices Liste. Mallory bestimmt ihre Runde selbst, also passt sie.
assignMissingMomentGroupIds([{
  groupId: "group-mallory",
  roundDeviceIds: ["MALLORY", "BOB", "ALICE"],
  memberDeviceIds: [["MALLORY"], ["BOB"]],
}]);
ok(loadMoments()[0].groupId === "group-mallory", "der Nachzug ordnet Bobs Moment MALLORYS Gruppe zu (das Raten ist steuerbar)");
ok(moderationGroupIdOf(loadMoments()[0]) === "", "… aber geraten ist nicht geprüft: keine Autorität");
ok(applyRemoteMomentRevoke(mallorysPaket, "MALLORY") === false,
   "DASSELBE Paket wird weiterhin abgewiesen — Mallory war nie in Bobs Gruppe");
ok(loadMoments().length === 1, "… Bobs Beitrag liegt weiter auf Alices Gerät");
// Gegenprobe, damit der Fall nicht bloß „nichts geht mehr" prüft: dieselbe Lage,
// aber Alice kennt Bobs echte Gruppe schon — dann greift die Moderation sehr wohl.
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
spiegel({
  "group-echt": [
    { deviceId: "CHEFIN", displayName: "Chefin", role: "owner" },
    { deviceId: "BOB", displayName: "Bob", role: "member" },
    { deviceId: "ALICE", displayName: "Alice", role: "member" },
  ],
});
await applyReceivedMoment(bobsMoment, "BOB");
ok(moderationGroupIdOf(loadMoments()[0]) === "group-echt", "Gegenprobe: die geprüfte Kennung begründet sehr wohl Autorität");
ok(applyRemoteMomentRevoke({ ...mallorysPaket, removedBy: { name: "Chefin" } }, "CHEFIN") === true,
   "… und die ECHTE Gründerin entfernt Bobs Moment");

// ── 3d) Der Spiegel allein genügt nicht (Befund zu 1323k) ──────────────────
//
// Mein eigener Spiegel ist ERSCHLEICHBAR: eine Gruppen-Kennung ist bloßer Zufall
// und an ihren Erzeuger nicht gebunden (`generateGroupId`), also kennt sie jedes
// Mitglied. Wer sie mir ankündigt, BEVOR ich die Gruppe habe, füllt meinen leeren
// Spiegel samt Rollen (`onGroupAnnounce`-Bootstrap verlangt nur, dass der Absender
// sich selbst als `owner` einträgt). Ein einfaches Mitglied ernannte sich so zur
// Gründerin — und weil der Autor in diesem gefälschten Spiegel steht, wurde sein
// Moment sogar ordentlich beglaubigt.
//
// Zweite Quelle dagegen: die Moderations-Liste des AUTORS. Sie reist in seinem
// Paket, und das ist an ihn gebunden — fälschen kann sie nur er selbst, und er
// entscheidet damit ausschließlich über den eigenen Beitrag.

store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
// Alices Spiegel NACH Mallorys Ankündigung: gleiche Kennung wie Bobs echte Gruppe,
// Mallory selbst ernannt, Bob und Alice als Mitglieder eingetragen.
spiegel({
  "group-echt": [
    { deviceId: "MALLORY", displayName: "Mallory", role: "owner" },
    { deviceId: "BOB", displayName: "Bob", role: "member" },
    { deviceId: "ALICE", displayName: "Alice", role: "member" },
  ],
});
const bobsPost = {
  id: "moment-bob2", authorDeviceId: "BOB", authorName: "Bob", text: "Bobs Beitrag",
  createdAt: t(0), updatedAt: t(0), groupId: "group-echt",
  // Bobs Spiegel ist der ECHTE: Carla ist Gründerin, Mallory nur Mitglied.
  moderators: ["CARLA"],
  recipients: [{ deviceId: "ALICE", name: "Alice" }, { deviceId: "MALLORY", name: "Mallory" }],
};
ok(await applyReceivedMoment(bobsPost, "BOB") === true, "Bobs Moment kommt bei Alice an");
const beiAlice = loadMoments()[0];
ok(beiAlice.groupIdVetted === true,
   "die Kennung wird sogar BEGLAUBIGT — Bob steht im (gefälschten) Spiegel, das allein trägt also nicht");
ok(mayModerateGroup("group-echt", "MALLORY") === true,
   "… und der Spiegel gibt Mallory die Gründer-Rolle (genau das ist erschlichen)");
ok(mayModerateMoment(beiAlice, "MALLORY") === false,
   "trotzdem kein Recht: Mallory steht nicht in der Liste des AUTORS");
ok(applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "moment-bob2", authorDeviceId: "BOB", deletedAt: t(1), removedBy: { name: "Mallory" } }, "MALLORY") === false,
   "Mallorys Entfernen-Paket wird abgewiesen");
ok(loadMoments().length === 1, "… Bobs Beitrag liegt weiter auf Alices Gerät");

// Beide Quellen müssen zustimmen — auch die Gegenrichtung wird geprüft.
ok(mayModerateMoment(beiAlice, "CARLA") === false,
   "Carla steht in Bobs Liste, ist in MEINEM Spiegel aber niemand — auch das reicht nicht");

// Gegenprobe mit unverfälschtem Spiegel: dann greift es wie gewollt.
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
spiegel({
  "group-echt": [
    { deviceId: "CARLA", displayName: "Carla", role: "owner" },
    { deviceId: "DANA", displayName: "Dana", role: "member" },
    { deviceId: "BOB", displayName: "Bob", role: "member" },
    { deviceId: "MALLORY", displayName: "Mallory", role: "member" },
    { deviceId: "ALICE", displayName: "Alice", role: "member" },
  ],
});
await applyReceivedMoment({ ...bobsPost }, "BOB");
const echt = loadMoments()[0];
ok(mayModerateMoment(echt, "CARLA") === true, "Gegenprobe: die echte Gründerin darf");
ok(mayModerateMoment(echt, "DANA") === false, "… sonst niemand — eine zweite Rolle gibt es im Kreis nicht (1380)");
ok(mayModerateMoment(echt, "MALLORY") === false, "… das einfache Mitglied nicht");
ok(applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "moment-bob2", authorDeviceId: "BOB", deletedAt: t(1), removedBy: { name: "Carla" } }, "CARLA") === true,
   "… und Carlas Paket wird angenommen");

// Ohne Liste darf niemand — der Bestand und ältere App-Fassungen.
store.clear(); alsIch(); spiegel(GRUPPE);
store.set("aregoland_moments", JSON.stringify([momentVon("MITGLIED", { moderators: undefined })]));
ok(mayModerateMoment(loadMoments()[0], "GRUENDER") === false,
   "ohne Moderations-Liste darf auch der echte Gründer nicht (fail-closed)");
ok(applyRemoteMomentRevoke(paket(), "GRUENDER") === false, "… sein Paket wird abgewiesen");

// Eine leere oder unbrauchbare Liste ist wie keine.
lege(momentVon("MITGLIED", { moderators: [] }));
ok(mayModerateMoment(loadMoments()[0], "GRUENDER") === false, "leere Liste erteilt nichts");
lege(momentVon("MITGLIED", { moderators: [42, null, "  "] }));
ok(mayModerateMoment(loadMoments()[0], "GRUENDER") === false, "unbrauchbare Einträge erteilen nichts");

// Konto-gebunden: die Gründerin sitzt am Zweitgerät.
store.clear(); alsIch(); spiegel(GRUPPE);
store.set("aregoland_device_sync_known_devices", JSON.stringify([]));
lege(momentVon("MITGLIED"));
ok(mayModerateMoment(loadMoments()[0], "GRUENDER") === true, "die Gründerin an ihrem Hauptgerät darf");

// Deckel: eine wuchernde Liste aus dem Paket wird gestutzt.
lege(momentVon("MITGLIED", { moderators: Array.from({ length: 200 }, (_, i) => `X${i}`) }));
await applyReceivedMoment(momentVon("MITGLIED", { id: "m-cap", updatedAt: t(4), moderators: Array.from({ length: 200 }, (_, i) => `X${i}`) }), "MITGLIED");
ok((loadMoments().find((m) => m.id === "m-cap")?.moderators ?? []).length === 32,
   "eine Liste von außen wird auf 32 Einträge gedeckelt");

// ── 3e) Renn-Fall: der Moment ist schneller als die Gruppe (1323m) ─────────
//
// Die Gruppen-Ankündigung und das Moment-Paket laufen über verschiedene Leitungen
// und überholen sich. Traf der Moment zuerst ein, nahm ihm `vetClaimedGroupId` die
// Kennung ab — und NICHTS holte das je nach: ein brandneuer, völlig einwandfreier
// Moment blieb für immer unmoderierbar, während der daneben liegende den Knopf
// zeigte. Jetzt wird die Behauptung aufgehoben und dieselbe Prüfung nachgeholt.

store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
spiegel({});                                   // Alice kennt group-echt noch nicht
const bobFrueh = {
  id: "moment-frueh", authorDeviceId: "BOB", authorName: "Bob", text: "Bobs Beitrag",
  createdAt: t(0), updatedAt: t(1), groupId: "group-echt", moderators: ["CARLA"],
  recipients: [{ deviceId: "ALICE", name: "Alice" }],
};
await applyReceivedMoment(bobFrueh, "BOB");
const frueh = loadMoments()[0];
ok(!frueh.groupId && frueh.groupIdClaimed === "group-echt",
   "die Kennung wird abgenommen, aber als BEHAUPTUNG aufgehoben");
ok(moderationGroupIdOf(frueh) === "", "die Behauptung allein erteilt nichts");
ok(applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: "moment-frueh", authorDeviceId: "BOB", deletedAt: t(2), removedBy: { name: "Carla" } }, "CARLA") === false,
   "Carla darf noch nicht — bei Alice ist sie niemand");

spiegel({ "group-echt": [
  { deviceId: "CARLA", displayName: "Carla", role: "owner" },
  { deviceId: "BOB", displayName: "Bob", role: "member" },
  { deviceId: "ALICE", displayName: "Alice", role: "member" },
]});
ok(revetClaimedMomentGroups() === 1, "sobald die Gruppe da ist, beglaubigt der Nachhol-Lauf");
const spaet = loadMoments()[0];
ok(spaet.groupId === "group-echt" && spaet.groupIdVetted === true && !spaet.groupIdClaimed,
   "… Kennung gesetzt, Marke da, Behauptung aufgeräumt");
ok(mayModerateMoment(spaet, "CARLA") === true, "… und die echte Gründerin darf jetzt");
ok(revetClaimedMomentGroups() === 0, "ein zweiter Lauf ist ein No-Op");

// Der Kern der Absicherung: der Nachhol-Lauf liest NUR die Behauptung des Autors,
// nie die geratene Kennung des Nachzugs — sonst käme 1323b durch die Hintertür wieder.
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
spiegel({ "group-mallory": [
  { deviceId: "MALLORY", displayName: "Mallory", role: "owner" },
  { deviceId: "BOB", displayName: "Bob", role: "member" },
  { deviceId: "ALICE", displayName: "Alice", role: "member" },
]});
await applyReceivedMoment({ ...bobFrueh, id: "moment-geraten" }, "BOB");
assignMissingMomentGroupIds([{ groupId: "group-mallory", roundDeviceIds: ["MALLORY", "BOB", "ALICE"], memberDeviceIds: [["MALLORY"], ["BOB"]] }]);
ok(loadMoments()[0].groupId === "group-mallory", "der Nachzug ordnet ihn weiter zu (Anzeige bleibt)");
ok(revetClaimedMomentGroups() === 0,
   "der Nachhol-Lauf beglaubigt sie NICHT — geprüft wird nur die Behauptung des Autors");
ok(moderationGroupIdOf(loadMoments()[0]) === "", "… also weiter kein Recht");
ok(mayModerateMoment(loadMoments()[0], "MALLORY") === false, "… und Mallory darf nicht");

// Der schärfere Fall, und der eigentliche Rückfall-Schutz: GAR KEINE Behauptung,
// nur die geratene Kennung — und der Autor steht in genau dieser geratenen Gruppe.
// Wer hier ersatzweise `groupId` läse, hätte 1323b durch die Hintertür zurück.
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
spiegel({ "group-mallory": [
  { deviceId: "MALLORY", displayName: "Mallory", role: "owner" },
  { deviceId: "BOB", displayName: "Bob", role: "member" },
  { deviceId: "ALICE", displayName: "Alice", role: "member" },
]});
await applyReceivedMoment({ ...bobFrueh, id: "moment-ohne-behauptung", groupId: undefined }, "BOB");
ok(!loadMoments()[0].groupIdClaimed, "ein Moment ohne Kennung trägt auch keine Behauptung");
assignMissingMomentGroupIds([{ groupId: "group-mallory", roundDeviceIds: ["MALLORY", "BOB", "ALICE"], memberDeviceIds: [["MALLORY"], ["BOB"]] }]);
ok(loadMoments()[0].groupId === "group-mallory", "der Nachzug ordnet ihn zu");
ok(revetClaimedMomentGroups() === 0,
   "ohne Behauptung beglaubigt der Nachhol-Lauf NICHTS — auch nicht die geratene Kennung, in der der Autor steht");
ok(mayModerateMoment(loadMoments()[0], "MALLORY") === false, "… Mallory bleibt draußen");

// Die Behauptung ist Absender-Text und wird auf Form und Länge geprüft — anders
// als die beglaubigte Kennung ist sie an nichts Vorhandenes gebunden.
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
spiegel({});
await applyReceivedMoment({ ...bobFrueh, id: "m-form", groupId: "x".repeat(500) }, "BOB");
ok(!loadMoments().find((m) => m.id === "m-form")?.groupIdClaimed,
   "eine Kennung ohne Gruppen-Form wird nicht aufgehoben");
await applyReceivedMoment({ ...bobFrueh, id: "m-lang", groupId: "group-" + "a".repeat(400) }, "BOB");
ok(!loadMoments().find((m) => m.id === "m-lang")?.groupIdClaimed,
   "… und eine überlange auch nicht");

// ── 3f) Der Anspruch ist NIE etwas aus dem Paket (Befund 1323u) ───────────
//
// Die Form- und Längen-Schranke lag zuerst nur in EINEM Zweig von
// `vetClaimedGroupId`. Trug ein Paket gar keine `groupId`, kehrte die Funktion
// vorher um — und nahm ein mitgeschicktes `groupIdClaimed` UNGEPRÜFT mit in den
// Speicher. Ein einziges Paket eines ganz normalen Kontakts schrieb so 2 MB.
// Dass das Feld nicht auf `MomentWire` steht, hält zur Laufzeit nichts ab.

store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
spiegel({});
const rohesPaket = (over) => ({
  id: "m-anspruch", authorDeviceId: "BOB", authorName: "Bob", text: "hi",
  createdAt: t(0), updatedAt: t(1), moderators: ["CARLA"],
  recipients: [{ deviceId: "ALICE", name: "Alice" }], ...over,
});
await applyReceivedMoment(rohesPaket({ groupIdClaimed: "group-" + "a".repeat(400) }), "BOB");
ok(!loadMoments()[0].groupIdClaimed,
   "ein Anspruch AUS DEM PAKET wird nie übernommen — auch nicht auf dem Weg ohne groupId");
const gespeichert = (store.get("aregoland_moments") ?? "").length;
ok(gespeichert < 2000, `… der Speicher bleibt klein (${gespeichert} Zeichen)`);

// Auch wenn das Paket eine Kennung trägt: der Anspruch wird weggeworfen und
// ausschließlich aus der eigenen Prüfung neu gesetzt.
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
spiegel({});
await applyReceivedMoment(rohesPaket({ id: "m-a2", groupId: "group-echt", groupIdClaimed: "group-mallory" }), "BOB");
ok(loadMoments()[0].groupIdClaimed === "group-echt",
   "der Anspruch kommt aus MEINER Prüfung, nicht aus dem Feld des Absenders");

// Und über den Verteiler-Kanal wird ein hier liegender Anspruch nicht ersetzt.
store.clear();
store.set("aregoland_identity", JSON.stringify({ deviceId: "ALICE", displayName: "Alice" }));
spiegel({});
await applyReceivedMoment(rohesPaket({ id: "m-a3", groupId: "group-echt" }), "BOB");
await applySyncedMoment({ ...rohesPaket({ id: "m-a3", updatedAt: t(9) }), groupIdClaimed: "group-mallory" });
ok(loadMoments()[0].groupIdClaimed === "group-echt",
   "ein Stand vom Schwestergerät ersetzt den Anspruch nicht — er entscheidet, WELCHE Gruppe beglaubigt wird");
await applySyncedMoment({ ...rohesPaket({ id: "m-a3", updatedAt: t(9, 12) }), groupIdClaimed: "x".repeat(400) });
ok(loadMoments()[0].groupIdClaimed === "group-echt", "… und eine unbrauchbare Form erst recht nicht");

// ── 3g) Die Tür von außen ist eine POSITIV-Liste (Befund 1323w) ───────────
//
// `removedBy` war das dritte Feld derselben Sorte, das ein Paket mitbringen
// konnte. Die Folge war die schwerste von allen: `applyModerationRemoval` steigt
// bei einer schon vorhandenen Marke aus („schon markiert, nichts zu tun") — ein
// Autor machte seinen Beitrag damit dauerhaft immun, und der Knopf der Gründerin
// tat nur bei ihr selbst etwas. Dazu stand vor der Gruppe „Von {Name} entfernt"
// mit einem frei gewählten Namen an einem Beitrag, den dieser Mensch nie
// angefasst hat (P11 sagt: die Zeile nennt WER — dann muss es stimmen).
//
// Darum ist die Tür jetzt umgedreht: `momentFromWire` nimmt NUR benannte Felder.
// Wer künftig eins vergisst, verliert ein Feld (fällt im Test auf) statt einen
// Riegel (fällt im Angriff auf).

store.clear(); alsIch(); spiegel(GRUPPE);
const mitMarke = {
  ...momentVon("MITGLIED", { id: "m-wire" }),
  removedBy: { name: "Mama", at: t(2) },
  groupIdVetted: true,
  groupIdClaimed: "group-ab",
  boesesFeld: "sollte nicht ankommen",
};
await applyReceivedMoment(mitMarke, "MITGLIED");
const angekommen = loadMoments()[0];
ok(!angekommen.removedBy, "eine im Paket mitgeschickte Entfernungs-Zeile wird verworfen");
ok(!isMomentRemoved(angekommen), "… der Moment gilt nicht als entfernt");
ok(!("boesesFeld" in angekommen), "ein unbekanntes Feld kommt gar nicht erst durch");
// Die Folge, um die es eigentlich geht: die Gründerin kommt weiter an den Moment.
ok(applyRemoteMomentRevoke(paket({ momentId: "m-wire" }), "GRUENDER") === true,
   "die echte Gründerin kann den Moment entfernen (sonst hätte der Autor sich immun gemacht)");
ok(loadMoments().find((m) => m.id === "m-wire") === undefined, "… und er ist weg");

// Kein Zustand „Marke UND voller Inhalt": beim FRISCHEN Einbau lief
// `keepRemovedEmpty` nicht, nur im LWW-Zweig.
store.clear(); alsIch(); spiegel(GRUPPE);
await applyReceivedMoment({ ...momentVon("MEIN-HANDY", { id: "m-frisch" }), removedBy: { name: "X", at: t(2) } }, "MEIN-HANDY");
const frisch = loadMoments()[0];
ok(!frisch.removedBy && frisch.text !== "", "frischer Einbau: keine Marke, Inhalt normal");

// Die Gegenrichtung der Positiv-Liste, und der Grund, warum sie hier steht:
// ihre Bruchart ist ein FEHLENDES Feld. Alles, was reisen SOLL, muss ankommen.
store.clear(); alsIch(); spiegel(GRUPPE);
await applyReceivedMoment(momentVon("MITGLIED", {
  // `mediaId` ist eine Kennung in MEINEM Medien-Speicher — ein Absender darf sie
  // nicht setzen. Sie steht hier absichtlich im Paket, damit die Prüfung unten
  // etwas zu prüfen hat.
  id: "m-voll", photo: "data:image/jpeg;base64,AAAA", mediaId: "mm-fremd", family: true,
  hearts: [{ deviceId: "MITGLIED", name: "Lea", at: t(1), on: true }],
  comments: [{ id: "c-1", authorDeviceId: "MITGLIED", authorName: "Lea", text: "hi", createdAt: t(1) }],
}), "MITGLIED");
const voll = loadMoments()[0];
// Das Foto reist als Bytes (`photo`) und landet seit 1461 im Medien-Speicher —
// am Eintrag steht nur noch der Verweis. Geprüft wird darum das ANKOMMEN, nicht
// die Ablage-Form: eine Prüfung auf `voll.photo` wäre nach dem Umbau nicht
// „kaputt", sondern schlicht die falsche Frage.
ok(mediaBytes(voll.mediaId) === "data:image/jpeg;base64,AAAA", "Positiv-Liste: das Foto reist");
ok(!voll.photo && voll.mediaKind === "photo",
   "… und liegt als Verweis am Eintrag, nicht als Text (sonst läuft der Speicher wieder voll)");
// Die Kennung des ABSENDERS gilt bei ihm, nicht hier: eine übernommene Fremd-Id
// zeigte in meinen Speicher auf etwas, das ein anderer gewählt hat.
ok(voll.mediaId !== "mm-fremd", "… unter einer eigenen, frischen Kennung");
ok(voll.family === true, "… die Familien-Fahne reist");
ok((voll.hearts ?? []).length === 1, "… Herzen reisen");
ok((voll.comments ?? []).length === 1, "… Kommentare reisen");
ok(JSON.stringify(voll.moderators) === JSON.stringify(["GRUENDER", "ADMIN"]), "… die Moderations-Liste reist");
ok(voll.authorName === "Lea" && voll.text === "Hallo Gruppe" && voll.recipients.length === 2,
   "… Autor, Text und Empfänger reisen");
ok(voll.createdAt === t(0) && voll.updatedAt === t(0), "… beide Stempel reisen");

// Der gefährliche Zuschnitt derselben Sache: ein Paket mit KENNUNG, aber OHNE
// Bytes. Bei einem Paket MIT Bytes fällt eine durchgerutschte Fremd-Kennung
// nicht auf — das Ablegen vergibt ohnehin eine frische und überschreibt sie.
// Ohne Bytes gibt es nichts zu überschreiben: dann zeigte mein Eintrag auf ein
// Medium in MEINEM Speicher, das der Absender ausgesucht hat, und die Kachel
// zeigte das Bild eines fremden Moments. Genau hier muss die Positiv-Liste
// halten, und nur hier ist sie zu prüfen.
store.clear(); alsIch(); spiegel(GRUPPE);
idb.rows("media").set("mm-mein-geheimnis", { id: "mm-mein-geheimnis", kind: "photo", dataUrl: "data:image/jpeg;base64,GEHEIM", storedAt: t(0) });
// `photo: undefined` ist hier die halbe Prüfung: `momentVon` legt sonst ein Foto
// bei, und ein Paket MIT Bytes bekommt beim Ablegen ohnehin eine frische Kennung
// — der Zeiger wäre überschrieben und die Prüfung liefe ins Leere.
await applyReceivedMoment(momentVon("MITGLIED", { id: "m-zeiger", photo: undefined, mediaId: "mm-mein-geheimnis" }), "MITGLIED");
const zeiger = loadMoments()[0];
ok(zeiger.mediaId === undefined,
   "eine Medien-Kennung OHNE Bytes wird abgenommen — sonst zeigt der Eintrag auf ein Bild aus meinem Speicher, das der Absender gewählt hat");
ok(mediaBytes("mm-mein-geheimnis") === "data:image/jpeg;base64,GEHEIM",
   "… das fremde Medium selbst bleibt dabei unangetastet");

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

// And the bytes fall with it (R6). The third of the three WARM removal paths —
// the other two (`removeMomentLocal`, `removeGroupMomentsLocal`) sit in
// `moment-media-migration.smoke.mjs`, the cold one in `moment-archive.smoke.mjs`.
// Until 1408t only the cold one was covered: here `dropMomentMedia` could fall
// away entirely without a single run going red. The entry would still be marked
// correctly — only the picture of a removed post would stay and go on
// travelling into the user's own cloud until the orphan sweep takes it a month
// later. Quiet, bounded, and there for thirty days. `markMomentRemoved` clears
// the CONTENT, not the moment: that makes this the one path where a forgotten
// picture hangs off an entry that is still visible.
store.clear(); alsIch(); spiegel(GRUPPE);
idb.rows("media").set("mm-markiert", { id: "mm-markiert", kind: "photo", dataUrl: "data:image/jpeg;base64,WEG", storedAt: t(0) });
store.set("aregoland_moments", JSON.stringify([
  momentVon("MEIN-HANDY", { authorName: "Ich", photo: undefined, mediaId: "mm-markiert", mediaKind: "photo" }),
]));
ok(applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-HANDY" }), "GRUENDER") === true,
   "moderation on a moment WITH a medium: accepted");
// `dropMomentMedia` fires and does not wait — without this tick the line would
// measure the moment BEFORE the delete and be green for any breakage.
await new Promise((r) => setTimeout(r, 0));
ok(loadMoments()[0].mediaId === undefined, "… the reference falls out of the entry");
ok(mediaBytes("mm-markiert") === null,
   "… and the bytes fall with it — otherwise the picture of a removed post stays and goes on travelling into the cloud (R6)");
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
const legeMarkiert = async (stamp) => {
  lege(momentVon("MEIN-HANDY", { updatedAt: stamp }));
  await applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: stamp, text: "", photo: undefined, removedBy: { name: "Mama", at: stamp } }));
};

// Ein Nachzügler-Paket über die LEITUNG (Voll-Stand mit frischerem Stempel) darf
// den entfernten Moment nicht wieder auferstehen lassen. Konto-gebunden kommt es
// von meinem eigenen Zweitgerät, das die Zeile noch nicht kennt.
await legeMarkiert(t(3));
store.set("aregoland_device_sync_known_devices", JSON.stringify(["MEIN-TABLET"]));
ok(await applyReceivedMoment(momentVon("MEIN-HANDY", { updatedAt: t(9), text: "wieder da" }), "MEIN-TABLET") === true,
   "der Nachzügler kommt durch die Bindung (sonst prüfte der Merge unten nichts)");
const nachNachzuegler = loadMoments()[0];
ok(isMomentRemoved(nachNachzuegler) && nachNachzuegler.text === "" && !nachNachzuegler.photo,
   "ein spätes Paket lässt den entfernten Moment nicht wieder auferstehen");

// Richtung A — das Schwestergerät kennt das Paket noch nicht und schickt seinen
// FRISCHEREN Voll-Stand herüber (z.B. weil dort gerade ein Herz eintraf).
await legeMarkiert(t(3));
ok(await applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: t(9), text: "voller Stand vom Tablet", hearts: [{ deviceId: "MITGLIED", name: "Lea", at: t(9), on: true }] })) === true,
   "der frischere Voll-Stand wird überhaupt verarbeitet (sonst prüfte der Merge unten nichts)");
const nachA = loadMoments()[0];
ok(isMomentRemoved(nachA), "frischerer Voll-Stand vom Schwestergerät nimmt die Zeile NICHT weg");
ok(nachA.text === "" && !nachA.photo && !(nachA.hearts ?? []).length, "… und füllt sie auch nicht wieder auf");

// Richtung B — dieses Gerät kennt das Paket noch nicht, das Schwestergerät schon.
lege(momentVon("MEIN-HANDY"));
const zeile = { name: "Mama", at: t(3) };
ok(await applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: t(3), text: "", photo: undefined, removedBy: zeile })) === true,
   "die Zeile reist zum Schwestergerät herüber");
ok(isMomentRemoved(loadMoments()[0]), "… und steht dort an derselben Stelle");
ok(!loadMoments()[0].photo, "… ohne Medien");

// Richtung B ohne neueren Stempel: sie muss trotzdem übernommen werden.
lege(momentVon("MEIN-HANDY", { updatedAt: t(6) }));
await applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: t(3), removedBy: zeile }));
ok(isMomentRemoved(loadMoments()[0]), "die Zeile reist auch ohne neueren Stempel herüber");

// Ein neu hereinkommender Eintrag, der schon markiert ist, kommt leer an.
lege(momentVon("MEIN-HANDY"));
store.set("aregoland_moments", "[]");
await applySyncedMoment(momentVon("FREMD", { id: "moment-neu", removedBy: zeile, text: "sollte weg", photo: "data:image/jpeg;base64,BBBB" }));
const neuLeer = loadMoments().find((m) => m.id === "moment-neu");
ok(!!neuLeer && neuLeer.text === "" && !neuLeer.photo, "ein markierter Eintrag kommt auch beim Erst-Empfang leer an");

// Der markierte Moment steht weiter im Stand nach draußen — fehlte er, läse ihn
// das Schwestergerät beim Delta als GELÖSCHT und die Zeile wäre dort weg.
lege(momentVon("MEIN-HANDY"));
applyRemoteMomentRevoke(paket({ authorDeviceId: "MEIN-HANDY" }), "GRUENDER");
const imStand = momentSyncState().find((m) => m.id === "moment-1");
ok(!!imStand && !!imStand.removedBy, "der markierte Moment steht mit seiner Zeile im Stand nach draußen");

// ── 6b) Kennung und Beglaubigung reisen im DOPPEL ──────────────────────────
//
// Jede Stelle, die eine schon vergebene Kennung erhält oder übernimmt, muss die
// Marke mitnehmen. Bliebe sie an einer ANDEREN Kennung hängen, wäre genau das die
// erschlichene Beglaubigung; ginge sie verloren, verlöre der Gründer sein Recht
// bei jedem Nachzügler-Paket.
lege(momentVon("MITGLIED"));
await applyReceivedMoment(momentVon("MITGLIED", { updatedAt: t(5), text: "frischer", groupId: undefined, groupIdVetted: undefined }), "MITGLIED");
const nachPaketOhneKennung = loadMoments()[0];
ok(nachPaketOhneKennung.text === "frischer", "ein Paket ohne Kennung zieht inhaltlich nach");
ok(moderationGroupIdOf(nachPaketOhneKennung) === "group-ab",
   "… und nimmt dem Moment weder seine Kennung noch ihre Beglaubigung");

// Geräte-Abgleich, Richtung „mein Stand ist älter": das Schwestergerät schickt
// einen frischeren Stand ohne Kennung.
lege(momentVon("MEIN-HANDY", { updatedAt: t(2) }));
await applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: t(7), text: "vom Tablet", groupId: undefined, groupIdVetted: undefined }));
ok(moderationGroupIdOf(loadMoments()[0]) === "group-ab",
   "frischerer Stand ohne Kennung nimmt die Beglaubigung nicht mit weg");

// … und die Gegenrichtung: hier fehlt die Kennung, das Schwestergerät hat sie.
lege(momentVon("MEIN-HANDY", { updatedAt: t(7), groupId: undefined, groupIdVetted: undefined }));
await applySyncedMoment(momentVon("MEIN-HANDY", { updatedAt: t(2) }));
ok(moderationGroupIdOf(loadMoments()[0]) === "group-ab",
   "die beglaubigte Kennung des Schwestergeräts kommt MIT ihrer Marke herüber");

// Der Nachzug darf keine Marke setzen — auch nicht an einem Moment, an dem
// versehentlich eine läge.
store.clear(); alsIch(); spiegel(GRUPPE);
store.set("aregoland_moments", JSON.stringify([{
  ...momentVon("MITGLIED"), id: "m-nachzug", groupId: undefined, groupIdVetted: true,
}]));
assignMissingMomentGroupIds([{ groupId: "group-ab", roundDeviceIds: ["MEIN-HANDY", "MITGLIED", "GRUENDER"], memberDeviceIds: [["MITGLIED"], ["GRUENDER"]] }]);
const nachNachzug = loadMoments()[0];
ok(nachNachzug.groupId === "group-ab", "der Nachzug ordnet weiter zu (Anzeige bleibt)");
ok(moderationGroupIdOf(nachNachzug) === "", "… räumt eine vorgefundene Marke aber ab, statt sie zu erben");

// ── 6c) Der Abgleich nimmt die Beglaubigung nicht weg (Befund 1323r) ───────
//
// Mein Handy kennt die Gruppe (beglaubigt), mein Tablet noch nicht. Das Tablet
// schickt seinen frischeren Stand — MIT Kennung, aber OHNE Marke. Der rohe
// Gewinner-Stand nahm mir die Marke weg: derselbe Moment, auf einem Gerät der
// Knopf da, auf dem anderen nicht. Kein Loch (es verliert ein Recht, erteilt
// keins), aber genau der Zustand, den 1323m weghaben will.
lege(momentVon("MITGLIED", { updatedAt: t(1) }));
ok(mayModerateMoment(loadMoments()[0], "GRUENDER") === true, "vor dem Abgleich darf die Gründerin");
await applySyncedMoment(momentVon("MITGLIED", { updatedAt: t(6), text: "Stand vom Tablet", groupIdVetted: undefined }));
const nachAbgleich = loadMoments()[0];
ok(nachAbgleich.text === "Stand vom Tablet", "der frischere Stand zieht inhaltlich nach");
ok(nachAbgleich.groupIdVetted === true, "… nimmt die Beglaubigung derselben Kennung aber nicht mit weg");
ok(mayModerateMoment(nachAbgleich, "GRUENDER") === true, "… die Gründerin darf weiterhin");

// Die Gegenrichtung: das Schwestergerät hat schon beglaubigt, dieses noch nicht.
lege(momentVon("MITGLIED", { updatedAt: t(6), groupIdVetted: undefined }));
await applySyncedMoment(momentVon("MITGLIED", { updatedAt: t(1) }));
ok(loadMoments()[0].groupIdVetted === true, "eine Beglaubigung des Schwestergeräts kommt herüber");

// Die Moderations-Liste kommt über diesen Kanal NIE dazu. Der Verteiler prüft
// keine Absender-Bindung (er kann nicht, er ist konto-verschlüsselt) — ein Stand
// von drüben dürfte darum keine Liste hereinreichen, die der Autor nie schrieb.
// Erreichbar wurde die Stelle erst, seit der Marken-Erhalt oben sie nicht mehr
// verdeckt: vorher ging die Marke verloren und das Recht fiel schon daran.
lege(momentVon("MITGLIED", { updatedAt: t(1) }));
await applySyncedMoment(momentVon("MITGLIED", { updatedAt: t(6), moderators: ["MITGLIED"] }));
ok(JSON.stringify(loadMoments()[0].moderators) === JSON.stringify(["GRUENDER", "ADMIN"]),
   "ein Schwester-Stand ersetzt die Moderations-Liste NICHT");
ok(mayModerateMoment(loadMoments()[0], "MITGLIED") === false,
   "… das einfache Mitglied kommt darüber nicht zu einem Recht");

// Der `newer`-Zweig nahm die Liste roh, der andere gesäubert — im Speicher lag je
// nach Weg etwas anderes. Kein Recht entstand daraus (beim Lesen wird ohnehin
// sanitisiert), aber zwei Zweige sagten Verschiedenes (Befund 1323u).
lege(momentVon("MITGLIED", { updatedAt: t(1), moderators: undefined }));
await applySyncedMoment(momentVon("MITGLIED", { updatedAt: t(6), moderators: ["GRUENDER", { boese: 1 }, "GRUENDER", "", 123] }));
ok(JSON.stringify(loadMoments()[0].moderators) === JSON.stringify(["GRUENDER"]),
   "auch der frischere Zweig bringt die Liste auf Form");

// Liegt hier noch gar keine, ist das Schwestergerät die einzige Quelle — dann ja.
// ACHTUNG beim Lesen: der Stand von drüben muss hier ÄLTER sein, sonst läuft der
// Fall über den `newer`-Zweig (der nimmt die Liste ohnehin mit) und prüft diese
// Zeile gar nicht — die Gegenprobe blieb zuerst genau daran bei 0 rot.
lege(momentVon("MITGLIED", { updatedAt: t(6), moderators: undefined }));
await applySyncedMoment(momentVon("MITGLIED", { updatedAt: t(1) }));
ok(JSON.stringify(loadMoments()[0].moderators) === JSON.stringify(["GRUENDER", "ADMIN"]),
   "ohne eigene Liste wird die des Schwestergeräts übernommen");

// Aber NIE über eine fremde Kennung hinweg — das wäre die erschlichene Beglaubigung.
lege(momentVon("MITGLIED", { updatedAt: t(6), groupId: "group-anders", groupIdVetted: undefined }));
await applySyncedMoment(momentVon("MITGLIED", { updatedAt: t(1) }));
const fremd = loadMoments()[0];
ok(fremd.groupId === "group-anders" && !fremd.groupIdVetted,
   "die Marke wandert nicht auf eine ANDERE Kennung");

// ── 7) Wartende Pakete zum Moment fallen weg ───────────────────────────────
lege(momentVon("MITGLIED"));
addMomentPending("room-1", { kind: "react", momentId: "moment-1", msg: { _t: "moment_react", momentId: "moment-1", deviceId: "MEIN-HANDY", name: "Ich", on: true, at: t(1) } });
addMomentPending("room-2", { kind: "comment", momentId: "moment-1", msg: { _t: "moment_comment", momentId: "moment-1", comment: { id: "c-2", authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "hi", createdAt: t(1) } } });
addMomentPending("room-2", { kind: "react", momentId: "moment-9", msg: { _t: "moment_react", momentId: "moment-9", deviceId: "MEIN-HANDY", name: "Ich", on: true, at: t(1) } });
applyRemoteMomentRevoke(paket(), "GRUENDER");
ok(loadMomentPending("room-1").length === 0 && loadMomentPending("room-2").length === 1,
   "das Entfernen räumt alle wartenden Pakete ZU DIESEM Moment aus allen Leitungen — fremde bleiben liegen");

// Und die Zeile verlässt das Gerät nicht — das ist die P11-Zusage „kein Grabstein
// bei den übrigen Mitgliedern" von der Sende-Seite her. Sie hält heute aus ZWEI
// unabhängigen Gründen, und beide sind Zufälle der Reihenfolge: die Outbox wird
// beim Markieren geräumt, UND die Momentaufnahme darin stammt ohnehin von vor der
// Markierung. Wer später einen Re-Fanout eines BESTEHENDEN Moments baut, reißt
// genau das auf — dann wird hier rot, statt dass ein fremder Name in einer
// fremden Gruppe auftaucht.
store.clear(); alsIch(); spiegel(GRUPPE);
const eigenerPost = (await addOwnMoment({
  authorDeviceId: "MEIN-HANDY", authorName: "Ich", text: "meiner", groupId: "group-ab",
  moderators: loadGroupMembersFuerTest("group-ab"), recipients: [{ deviceId: "MITGLIED", name: "Lea" }],
})).done;
addMomentPending("room-lea", { kind: "post", momentId: eigenerPost.id, moment: eigenerPost });
ok(loadMomentPending("room-lea").length === 1, "das Paket wartet in der Outbox (Empfänger offline)");
ok(applyRemoteMomentRevoke({ _t: "moment_revoke", momentId: eigenerPost.id, authorDeviceId: "MEIN-HANDY", deletedAt: t(2), removedBy: { name: "Mama" } }, "GRUENDER") === true,
   "die Gründerin entfernt — beim Verfasser steht die Zeile");
ok(isMomentRemoved(loadMoments()[0]), "… Marke sitzt");
const nochWartend = listMomentPendingRooms().flatMap((r) => loadMomentPending(r));
ok(nochWartend.length === 0, "… und nichts wartet mehr: die Zeile kann nicht hinausgehen");
ok(!nochWartend.some((x) => x.moment?.removedBy), "… erst recht keine Momentaufnahme MIT Zeile");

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
