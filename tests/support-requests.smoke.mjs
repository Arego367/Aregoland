// Smoke-Test 3295m — die Anliegen auf dem Gerät und die Suche der Hilfe-Seite
// (src/app/lib/support-tickets.ts, src/app/hooks/use-bedienung.ts; Karte 2.3/2.3.9).
//
// Läuft als:  npx tsx tests/support-requests.smoke.mjs
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};
globalThis.window ??= globalThis;
const bus = new EventTarget();
globalThis.dispatchEvent ??= (e) => bus.dispatchEvent(e);
globalThis.addEventListener ??= (...a) => bus.addEventListener(...a);
globalThis.removeEventListener ??= (...a) => bus.removeEventListener(...a);
globalThis.CustomEvent ??= class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };

// 3642bz: card 0's reports live in the core's cards module (card 0.134.5),
// which the app loads after the first paint; here it is waited for once.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

const {
  mergeAnswers, supportTicketStatus, supportTicketTitle, recordSupportTicket, loadSupportTickets,
  hideSupportTicket, markSupportTicketDone, markSupportTicketRead, recordSupportFollowup, latestSupportAnswer, supportWaitingSince,
} = await import("../src/app/lib/support-tickets.ts");
const { bedienungTreffer, bedienungVorschlaege } = await import("../src/app/hooks/use-bedienung.ts");

let failed = 0;
function check(name, ok, detail = "") {
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${detail}`}`);
}
const T = (n) => String(n).repeat(32);
const answer = (ticket, text = "Antwort") => ({ ticket, text, video: null, section: null, answeredAt: 5 });

// ── Zustand und Titel ───────────────────────────────────────────────────────
check("ohne Antwort: wartet", supportTicketStatus({ ticket: T(1), text: "x", sentAt: 1 }) === "waiting");
check("mit Antwort: beantwortet", supportTicketStatus({ ticket: T(1), text: "x", sentAt: 1, answer: answer(T(1)) }) === "answered");
check("erledigt schlägt beantwortet", supportTicketStatus({ ticket: T(1), text: "x", sentAt: 1, answer: answer(T(1)), doneAt: 9 }) === "done");
check("der Titel ist die erste Zeile mit Text", supportTicketTitle({ ticket: T(1), text: "\n  Kalender doppelt \nmehr", sentAt: 1 }) === "Kalender doppelt");
check("anderswo gefragt: kein Titel", supportTicketTitle({ ticket: T(1), text: null, sentAt: 1 }) === null);

// ── Antworten einsortieren ──────────────────────────────────────────────────
{
  const list = [{ ticket: T(1), text: "a", sentAt: 1 }, { ticket: T(2), text: null, sentAt: 1, hidden: true }];
  const r = mergeAnswers(list, [answer(T(1)), answer(T(2)), answer(T(3))]);
  check("eine neue Antwort ist ungelesen", r.list.find((t) => t.ticket === T(1)).unread === true);
  check("eine Antwort auf ein entferntes Anliegen bleibt draußen", !r.list.find((t) => t.ticket === T(2)).answer && !r.neuTickets.includes(T(2)));
  check("eine fremde Antwort wird ein Anliegen von anderswo", r.list.some((t) => t.ticket === T(3) && t.text === null && t.unread));
  check("neu sind genau die zwei", r.neuTickets.join() === [T(1), T(3)].join(), r.neuTickets.join());
  const again = mergeAnswers(r.list, [answer(T(1))]);
  check("dieselbe Antwort noch einmal ist nicht neu", again.neu === 0);
}

// ── 3295n: die Nachfrage im selben Anliegen ────────────────────────────────
{
  const erste = { ...answer(T(5), "Erste"), answeredAt: 10 };
  const base = [{ ticket: T(5), text: "Frage", sentAt: 1, answer: erste, followups: [{ text: "Hilft nicht", sentAt: 20 }] }];
  check("eine offene Nachfrage: das Anliegen wartet wieder", supportTicketStatus(base[0]) === "waiting" && supportWaitingSince(base[0]) === 20);
  const zweite = { ...answer(T(5), "Zweite"), answeredAt: 30 };
  const r = mergeAnswers(base, [erste, zweite]);
  const t5 = r.list[0];
  check("die erste Antwort noch einmal ändert nichts", t5.answer.text === "Erste");
  check("die neue Antwort landet bei der Nachfrage, ungelesen", t5.followups[0].answer?.text === "Zweite" && t5.unread === true && r.neuTickets.join() === T(5));
  check("danach: beantwortet, die neueste Antwort ist die zweite", supportTicketStatus(t5) === "answered" && latestSupportAnswer(t5).text === "Zweite");
  check("ohne offene Nachfrage überschreibt eine dritte nichts als neu", mergeAnswers(r.list, [zweite]).neu === 0);
}

// ── 3375bi: eine Meldung — ihre Antwort ist ungelesen, öffnet aber kein Anliegen ──
{
  const list = [{ ticket: T(7), text: null, sentAt: 1, report: { name: "Bob" } }];
  const r = mergeAnswers(list, [answer(T(7), "Wir haben es angesehen")]);
  const t7 = r.list[0];
  check("die Antwort auf eine Meldung steht bei ihr, ungelesen", t7.answer?.text === "Wir haben es angesehen" && t7.unread === true);
  check("sie ist kein neues Anliegen (kein Hinweis, der das Support-Fenster öffnet)", r.neuTickets.length === 0 && r.neu === 0);
}

// ── Auf dem Gerät ───────────────────────────────────────────────────────────
recordSupportTicket(T(4), "Erste Zeile\nRest", { files: ["a.png"], diag: true, filesMissing: 1 });
let t4 = loadSupportTickets().find((t) => t.ticket === T(4));
check("aufgezeichnet mit Dateien, Diagnose und Fehlendem", t4 && t4.diag === true && t4.files[0] === "a.png" && t4.filesMissing === 1);
recordSupportTicket(T(4), "Erste Zeile\nRest", { files: ["a.png"], diag: true, filesMissing: 1, issue: 12 });
recordSupportFollowup(T(4), "Nachfrage", 50);
const mitNachfrage = loadSupportTickets().find((t) => t.ticket === T(4));
check("die Nachfrage steht am Anliegen, mit seinem Issue", mitNachfrage.issue === 12 && mitNachfrage.followups[0].text === "Nachfrage" && supportTicketStatus(mitNachfrage) === "waiting");
markSupportTicketDone(T(4), 77);
t4 = loadSupportTickets().find((t) => t.ticket === T(4));
check("erledigt trägt seine Zeit", t4.doneAt === 77 && supportTicketStatus(t4) === "done");
store.set("aregoland_support_tickets", JSON.stringify([{ ...t4, unread: true }]));
markSupportTicketRead(T(4));
check("gelesen nimmt den Punkt", !loadSupportTickets()[0].unread);
hideSupportTicket(T(4));
check("entfernt: nicht mehr in der Liste", loadSupportTickets().length === 0);
check("… aber gemerkt, ohne den Text", JSON.parse(store.get("aregoland_support_tickets"))[0].hidden === true && JSON.parse(store.get("aregoland_support_tickets"))[0].text === null);

// ── Suche und Hinweise ──────────────────────────────────────────────────────
const index = [
  { file: "0 Übersicht Bedienung.md", title: "Übersicht" },
  { file: "2 Mein Konto Bedienung.md", title: "Mein Konto" },
  { file: "5 Alltag Bedienung.md", title: "Alltag" },
];
const bodies = {
  "0 Übersicht Bedienung.md": "Kalender, Geburtstage, Konto, alles",
  "2 Mein Konto Bedienung.md": "Dein Konto. Einmal Kalender.",
  "5 Alltag Bedienung.md": "Der Kalender zeigt Geburtstage. Kalender teilen. Kalender abonnieren.",
};
check("die Leser-Suche hält die Reihenfolge der Anleitung",
  bedienungTreffer(index, bodies, "kalender").map((e) => e.title).join() === "Übersicht,Mein Konto,Alltag");
check("die Hilfe-Karte zeigt zuerst, wo es am meisten steht",
  bedienungTreffer(index, bodies, "kalender", true)[0].title === "Alltag");
check("ein Treffer im Titel geht vor", bedienungTreffer(index, bodies, "konto", true)[0].title === "Mein Konto");
const h = bedienungVorschlaege(index, bodies, "Im Kalender stehen Geburtstage doppelt");
check("Hinweis: das passende Kapitel, nie die Übersicht", h.length > 0 && h[0].title === "Alltag" && !h.some((e) => e.title === "Übersicht"), h.map((e) => e.title).join());
check("kurzer Text: keine Hinweise", bedienungVorschlaege(index, bodies, "Kalen").length === 0);

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
