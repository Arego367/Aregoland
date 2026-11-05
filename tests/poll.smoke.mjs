// Smoke-Test für Abstimmungen (src/app/lib/poll.ts, 11.21).
//
// Abgesichert (lokale Kern-Logik):
//   • createPoll: Felder, Optionen getrimmt, Mehrfachwahl, Frist.
//   • castVote: Einzelwahl (genau eine), Umschalten, Zurückziehen; Mehrfachwahl.
//   • Auswertung: optionVoteCount, pollVoterCount, optionVoterNames, myPollChoice.
//   • isPollClosed: abgelaufene Frist sperrt das Abstimmen.
//   • removePoll: deleted-Marke, fällt aus der Liste.
//   • applyReceivedPoll: kaputte Eingabe → false; Meta-LWW; Stimmen pro Wähler
//     — und dass ein nur LOKAL vorhandener Wähler die Vereinigung überlebt
//       (1655n: zwei Geräte, zwei Stimmen, und keine fällt weg)
//     union + LWW.
//   • Pending-Outbox: pro Abstimmung nur neueste Fassung.
//   • Fanout-Event-Vertrag: announce feuert mit `recipientDeviceIds` (Regr. 757ad).
//
// Läuft als:  npx tsx tests/poll.smoke.mjs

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
  createPoll,
  loadPolls,
  pollCount,
  castVote,
  removePoll,
  isPollClosed,
  optionVoteCount,
  pollVoterCount,
  optionVoterNames,
  myPollChoice,
  applyReceivedPoll,
  loadPollPending,
  addPollPending,
  removePollPending,
  announcePoll,
} = await import("../src/app/lib/poll.ts");
const { initGroupAreaContentSync } = await import("../src/app/lib/group-area-sync.ts");

// Die Bereichs-Toepfe am Daten-Verteiler anmelden (1655): seit dort spiegelt
// jede Aenderung an einem Kreis-Bereich auch auf die EIGENEN Geraete. Ohne
// Anmeldung ist der Spiegel ein No-op, und der Verteiler schreibt das laut auf
// stderr — ein gruener Lauf saehe im Gate-Protokoll aus wie ein kaputter.
// Gemessen wird der Spiegel selbst in `group-area-sync.smoke.mjs`.
initGroupAreaContentSync();
// Card 11: the polls run in the core's cards module (3956c); their pot is
// registered once it stands — load it once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();


let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

const G = "g1";
const me = { deviceId: "me1", name: "Ich" };
const other = { deviceId: "them2", name: "Du" };

// 1. Anlegen
const p1 = createPoll(G, { question: "Wann?", options: ["Sa", " So ", "  "], multi: false }, me);
ok(p1.question === "Wann?" && p1.groupId === G, "create: Frage/Gruppe");
ok(p1.options.length === 2 && p1.options[1].label === "So", "create: leere Option raus, getrimmt");
ok(p1.multi === false && p1.createdBy === "me1", "create: Einzelwahl + Ersteller");
ok(pollCount(G) === 1, "count 1");

const [sa, so] = p1.options.map((o) => o.id);

// 2. Einzelwahl: genau eine
castVote(p1.id, [sa], me);
ok(myPollChoice(loadPolls(G)[0], "me1").join() === sa, "einzelwahl: Sa gewählt");
castVote(p1.id, [so], me);
let cur = loadPolls(G)[0];
ok(myPollChoice(cur, "me1").join() === so, "einzelwahl: auf So umgeschaltet");
ok(optionVoteCount(cur, sa) === 0 && optionVoteCount(cur, so) === 1, "einzelwahl: alte Stimme weg");
castVote(p1.id, [], me); // leere Wahl = Stimme zurückziehen (Retract-Kontrakt der Lib)
cur = loadPolls(G)[0];
ok(myPollChoice(cur, "me1").length === 0, "einzelwahl: leere Wahl → Stimme zurückgezogen");

// 3. Mehrfachwahl
const p2 = createPoll(G, { question: "Was?", options: ["A", "B", "C"], multi: true }, me);
const [a, b] = p2.options.map((o) => o.id);
castVote(p2.id, [a, b], me);
cur = loadPolls(G).find((p) => p.id === p2.id);
ok(myPollChoice(cur, "me1").length === 2, "mehrfachwahl: zwei Optionen");
ok(optionVoteCount(cur, a) === 1 && optionVoteCount(cur, b) === 1, "mehrfachwahl: beide zählen");

// 4. Frist
const closed = createPoll(G, { question: "Zu?", options: ["x", "y"], multi: false, deadline: "2000-01-01T23:59" }, me);
ok(isPollClosed(closed) === true, "abgelaufene Frist → geschlossen");
const before = optionVoteCount(loadPolls(G).find((p) => p.id === closed.id), closed.options[0].id);
castVote(closed.id, [closed.options[0].id], me);
const after = optionVoteCount(loadPolls(G).find((p) => p.id === closed.id), closed.options[0].id);
ok(before === 0 && after === 0, "geschlossene Abstimmung nimmt keine Stimme an");
const open = createPoll(G, { question: "Auf?", options: ["x", "y"], multi: false, deadline: "2999-01-01T23:59" }, me);
ok(isPollClosed(open) === false, "künftige Frist → offen");

// 5. Löschen
const before5 = pollCount(G);
removePoll(open.id);
ok(pollCount(G) === before5 - 1, "remove → zählt nicht mehr");
ok(!loadPolls(G).some((p) => p.id === open.id), "gelöschte fällt aus der Liste");

// 6. Empfang: kaputt
ok(applyReceivedPoll(null) === false, "receive null → false");
ok(applyReceivedPoll({ id: 1 }) === false, "receive kaputte Struktur → false");

// 7. Empfang: Stimmen-Union pro Wähler (LWW)
const remoteVote = {
  ...p2,
  votes: [
    { voterDeviceId: "me1", voterName: "Ich", optionIds: [a, b], updatedAt: "2020-01-01T00:00:00.000Z" }, // älter → verworfen
    { voterDeviceId: "them2", voterName: "Du", optionIds: [a], updatedAt: new Date().toISOString() }, // 2950c: kein Stempel aus der Zukunft
  ],
};
applyReceivedPoll(remoteVote, "them2"); // 2950c: der belegte Absender; nur SEINE Stimme zaehlt
cur = loadPolls(G).find((p) => p.id === p2.id);
ok(optionVoteCount(cur, a) === 2, "empfang: fremde Stimme union (me + them auf A)");
ok(myPollChoice(cur, "me1").length === 2, "empfang: eigene neuere Stimme bleibt (LWW verwirft alte Fremd-Fassung)");
ok(optionVoterNames(cur, a).sort().join() === ["Du", "Ich"].join(), "voter-Namen je Option");
ok(pollVoterCount(cur) === 2, "pollVoterCount = 2 Wähler");

// 7b. Der Fall, um den es in 1655 wirklich geht: ZWEI Geraete, ZWEI Stimmen.
//
// Abschnitt 7 darueber prueft die Vereinigung — aber er kann sie nicht halten:
// sein eingehendes Paket FUEHRT den lokalen Waehler (`me1`) selbst mit, nur in
// einer aelteren Fassung. Nimmt man die lokale Seite der Vereinigung ganz weg
// (`for (const v of local.votes) byVoter.set(...)`), kommt `me1` eben aus dem
// Paket statt aus dem Bestand, und jeder Halt dort bleibt gruen. Gemessen
// (Pruefer 1655n, hier nachgefahren): dieser Mutant liess poll 27 ok,
// group-area-sync 95 ok, bring-list, group-timetable, group-teardown — ALLES
// gruen, waehrend eine Stimme verschwand.
//
// Was fehlte, ist ein Waehler, den das eingehende Paket NICHT kennt. Genau so
// steht es im Geschwister-Lauf: `bring-list.smoke.mjs` haelt fest, dass ein nur
// lokal vorhandener Posten die Vereinigung ueberlebt. Hier dieselbe Sorte Halt.
//
// Und es ist die Stelle, vor der dieses Deckblatt selbst gewarnt hat: „zwei
// Geraete, zwei Stimmen, und LWW wirft eine weg". Der Merge tut das nicht — er
// vereinigt je Waehler. Ab hier haelt das auch jemand fest.
const nurLokal = {
  voterDeviceId: "solo9", voterName: "Solo", optionIds: [b],
  updatedAt: new Date().toISOString(),
};
// Erst kommt Solos Stimme herein — ab jetzt liegt sie NUR hier.
applyReceivedPoll({ ...p2, votes: [nurLokal] }, "solo9");
cur = loadPolls(G).find((p) => p.id === p2.id);
ok(cur.votes.some((v) => v.voterDeviceId === "solo9"), "aufbau: Solos Stimme liegt lokal (kein Halt, Vorbedingung)");
const vorher = pollVoterCount(cur);

// Und jetzt ein Stand vom zweiten Geraet, der Solo GAR NICHT kennt — und der
// obendrein einen AELTEREN Meta-Stempel traegt: reines „neuester Stempel
// gewinnt" ueber die ganze Abstimmung haette ihn im Ganzen verworfen.
applyReceivedPoll({
  ...p2,
  updatedAt: "2000-01-01T00:00:00.000Z",
  votes: [{ voterDeviceId: "cem3", voterName: "Cem", optionIds: [a], updatedAt: new Date().toISOString() }],
}, "cem3");
cur = loadPolls(G).find((p) => p.id === p2.id);
ok(cur.votes.some((v) => v.voterDeviceId === "solo9"),
  "zwei Geraete: die nur LOKAL vorhandene Stimme ueberlebt die Vereinigung");
ok(cur.votes.some((v) => v.voterDeviceId === "cem3"),
  "zwei Geraete: die neue Stimme vom Zweitgeraet kommt dazu");
ok(pollVoterCount(cur) === vorher + 1,
  `zwei Geraete: genau eine Stimme kommt dazu, keine faellt weg (vorher ${vorher}, jetzt ${pollVoterCount(cur)})`);

// 8. Empfang: neue Abstimmung von einem Peer
const fresh = createPoll("gx", { question: "Neu?", options: ["1", "2"], multi: false }, other);
store.delete("aregoland_polls"); // lokal leeren, dann als Empfang einspielen
ok(applyReceivedPoll(fresh, "them2") === true, "empfang: neue Abstimmung übernommen");
ok(loadPolls("gx").length === 1, "empfang: liegt in ihrer Gruppe");

// 9. Pending-Outbox
// 4348: the queue lies in the travelling pot, addressed by the TARGET device — a
// room is a pair room of THIS device (`targetOfRoom`), so the world has one.
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: "me", keyType: "jwk" }));
const room = "me:peer";
addPollPending(room, p1);
addPollPending(room, { ...p1, updatedAt: "later" });
ok(loadPollPending(room).length === 1, "Pending: pro Id nur eine Fassung");
removePollPending(room, p1.id);
ok(loadPollPending(room).length === 0, "Pending: entfernt");

// 10. Fanout-Event-Vertrag: announce feuert mit `recipientDeviceIds` (Regression 757ad).
let fired = null;
addEventListener("aregoland-send-poll", (e) => { fired = e.detail; });
announcePoll(p1, ["dev2"]);
ok(fired && Array.isArray(fired.recipientDeviceIds) && fired.recipientDeviceIds[0] === "dev2", "announce feuert mit recipientDeviceIds");
ok(fired && fired.poll && fired.poll.id === p1.id, "announce trägt die Abstimmung");

console.log(`${pass} ok, ${fail} fail`);
process.exit(fail ? 1 : 0);
