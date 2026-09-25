// Smoke-Test für den abgelaufenen Support-Antwort-Schlüssel
// (src/app/lib/supportTickets.ts, 2 Account Module.md 2.3.1).
//
// Anlass (1018l): Seit 1018d hat der Antwort-Schlüssel eines Support-Anliegens eine
// Frist — 30 Tage nach dem Schließen, und als äußerer Deckel 30 Tage ohne jeden
// Abruf. Danach antwortet `/support/replies` mit 404. Was vorher ein seltener
// Sonderfall war (Anliegen serverseitig fort), ist damit der REGELFALL geworden.
//
// Zwei Dinge waren daran nicht in Ordnung:
//
//   1. Der Nutzer erfuhr nichts. Das Anliegen verschwand nicht — es blieb in der
//      Übersicht stehen und zeigte weiter „Wartet auf Antwort", obwohl auf diesem
//      Faden nie wieder eine ankommen konnte. Dafür gibt es jetzt
//      `supportTicketDetached`, aus dem Übersicht und Chat ihren Hinweis ziehen.
//
//   2. Schreiben heilte den Faden NICHT. Der Server vergibt beim Schreiben auf ein
//      bekanntes Anliegen einen frischen Schlüssel und gibt ihn als `reply_token`
//      zurück — der Text-Weg in `SupportChatTab` warf ihn aber weg und übergab hart
//      `null`. Das Anliegen behielt seinen toten Schlüssel: schreiben ging, Antworten
//      kamen nie wieder an. Genau dieser Fall war vor der Frist praktisch nie zu
//      sehen und wäre danach jedem passiert, der 30 Tage Pause macht.
//
// Abgesichert:
//   • Die Schwelle sitzt genau am Limit — nicht davor, nicht dahinter.
//   • Ein 404 zählt hoch, ein Netz-Aussetzer NICHT (sonst meldete ein Funkloch dem
//     Nutzer einen gerissenen Faden).
//   • Ein geglückter Abruf heilt den Zustand wieder.
//   • Der Text-Sende-Weg reicht den frischen Schlüssel durch und setzt den Zähler
//     zurück — der Regressions-Wächter für Punkt 2.
//   • Die Übersicht nennt den gerissenen Faden vor „Wartet auf Antwort".
//
// Läuft als:  npx tsx tests/support-key-expiry.smoke.mjs

import { cut, drive, importsFor, settle, ts } from "./harness/source-reader.mjs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() {
    return store.size;
  },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const {
  SUPPORT_CHECK_MISS_LIMIT,
  saveSupportTickets,
  getSupportTicket,
  supportTicketDetached,
  refreshSupportTicket,
} = await import("../src/app/lib/supportTickets.ts");

let pass = 0;
let fail = 0;
const ok = (cond, name) => {
  if (cond) {
    pass++;
    console.log(`  ok   ${name}`);
  } else {
    fail++;
    console.error(`  FAIL ${name}`);
  }
};

const ticket = (issueNumber, over = {}) => ({
  issueNumber,
  token: `t${issueNumber}`,
  state: "open",
  messages: [{ id: "m1", from: "me", text: "Hallo", ts: new Date().toISOString() }],
  lastTeamId: 0,
  updatedAt: new Date().toISOString(),
  ...over,
});

// ── 1. Die Schwelle ────────────────────────────────────────────────────────────
console.log("\nSchwelle „Faden gerissen\"");
ok(!supportTicketDetached(ticket(1)), "frisches Anliegen: Faden steht");
ok(
  !supportTicketDetached(ticket(2, { misses: SUPPORT_CHECK_MISS_LIMIT - 1 })),
  "ein Fehlgriff unter dem Limit: noch kein gerissener Faden",
);
ok(
  supportTicketDetached(ticket(3, { misses: SUPPORT_CHECK_MISS_LIMIT })),
  "genau am Limit: Faden gilt als gerissen",
);
ok(
  supportTicketDetached(ticket(4, { misses: SUPPORT_CHECK_MISS_LIMIT + 5 })),
  "weit über dem Limit: bleibt gerissen",
);

// ── 2. Was den Zähler bewegt ───────────────────────────────────────────────────
console.log("\nWas den Zähler hochzählt — und was nicht");

const withFetch = async (impl, fn) => {
  const prev = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = prev;
  }
};

// 404 = „kenne diesen Schlüssel nicht" → das ist der abgelaufene Schlüssel.
store.clear();
saveSupportTickets([ticket(10)]);
await withFetch(
  async () => ({ ok: false, status: 404, json: async () => ({}) }),
  async () => {
    for (let i = 0; i < SUPPORT_CHECK_MISS_LIMIT; i++) {
      await refreshSupportTicket(getSupportTicket(10));
    }
  },
);
ok(supportTicketDetached(getSupportTicket(10)), "drei 404 hintereinander → Faden gerissen");

// Netz weg: darf NICHT als gerissener Faden gelten — sonst behauptet ein Funkloch
// dem Nutzer, sein Anliegen sei abgelaufen.
store.clear();
saveSupportTickets([ticket(11)]);
await withFetch(
  async () => {
    throw new Error("offline");
  },
  async () => {
    for (let i = 0; i < SUPPORT_CHECK_MISS_LIMIT + 2; i++) {
      await refreshSupportTicket(getSupportTicket(11));
    }
  },
);
ok(!supportTicketDetached(getSupportTicket(11)), "Netz-Aussetzer zählt NICHT als gerissener Faden");

// Bremse (429) ebenso wenig.
store.clear();
saveSupportTickets([ticket(12)]);
await withFetch(
  async () => ({ ok: false, status: 429, json: async () => ({}) }),
  async () => {
    for (let i = 0; i < SUPPORT_CHECK_MISS_LIMIT + 2; i++) {
      await refreshSupportTicket(getSupportTicket(12));
    }
  },
);
ok(!supportTicketDetached(getSupportTicket(12)), "Bremse (429) zählt NICHT als gerissener Faden");

// Heilung: ein geglückter Abruf setzt zurück.
store.clear();
saveSupportTickets([ticket(13, { misses: SUPPORT_CHECK_MISS_LIMIT })]);
ok(supportTicketDetached(getSupportTicket(13)), "Ausgangslage: Faden gilt als gerissen");
await withFetch(
  async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      state: "open",
      final: false,
      replies: [{ id: 77, body: "Antwort vom Team", created_at: new Date().toISOString() }],
    }),
  }),
  async () => {
    await refreshSupportTicket(getSupportTicket(13));
  },
);
ok(!supportTicketDetached(getSupportTicket(13)), "geglückter Abruf heilt den Zustand wieder");

// ── 3. Regression guard: the fresh key must not be lost ──────────────────────
//
// The path lives in `SupportChatTab.handleSendSupport` and hangs on a React
// component that is not rendered here. So the handler itself is cut out of the
// screen and DRIVEN (2373b): an existing thread whose key ran out (misses at the
// limit) is written to, `POST /support` answers with a fresh `reply_token`, and
// what lands in the real ticket store is the measurement. Before 1018l a hard
// `null` stood at the call site — a line one skims over, whose effect („answers
// never arrive again") only shows 30 days later. A commented-out
// `token: replyToken || …` or `misses: 0` changes what is stored, so it is seen.
console.log("\nRegression guard: fresh key on an existing thread");
const CHAT = "src/app/components/SupportChatTab.tsx";
const chatReal = await importsFor(CHAT, ["getSupportTicket", "upsertSupportTicket", "supportTicketDetached"]);
const persistCut = cut(CHAT, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
  && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.name.getText() === "persistSupportTicket");
const sendCut = cut(CHAT, "handleSendSupport");
ok(!!persistCut.node && !!sendCut.node, "send handler and ticket persist found in the chat screen");
const sendThrough = async (vorher, antwort) => {
  store.clear();
  saveSupportTickets([vorher]);
  const posts = [];
  const persist = persistCut.node ? drive(persistCut.text, { upsertSupportTicket: chatReal.upsertSupportTicket }, { name: CHAT }).value : () => {};
  const scope = {
    supportInput: "Noch da?", supportPendingFiles: [], identity: { deviceId: "dev-1" }, supportSending: false,
    supportAttachTechInfo: false, supportAttachDiag: false, supportAttachSettings: false,
    supportTicket: getSupportTicket(vorher.issueNumber),
    i18n: { language: "de" }, t: (k) => k,
    detectSupportPlatform: () => "Desktop", loadAlId: () => null,
    persistSupportTicket: persist,
    fetch: async (url, init) => { posts.push({ url, body: JSON.parse(init?.body ?? "{}") }); return antwort; },
  };
  if (sendCut.node) {
    try { await drive(sendCut.text, scope, { name: CHAT }).value(); } catch (e) { posts.push({ threw: e.message }); }
  }
  await settle();
  return { posts, nachher: getSupportTicket(vorher.issueNumber) };
};
const antwortMit = (replyToken) => ({ ok: true, status: 200, json: async () => ({ ok: true, issue_number: 20, reply_token: replyToken }) });

{
  const tot = ticket(20, { token: "t-tot", misses: SUPPORT_CHECK_MISS_LIMIT });
  ok(supportTicketDetached(tot), "starting point: the thread counts as detached");
  const { posts, nachher } = await sendThrough(tot, antwortMit("t-frisch"));
  ok(posts.length === 1 && posts[0].url === "/support" && posts[0].body.issue_number === 20,
    "counter-probe: the drive really sends on the existing thread (POST /support with its number)");
  ok(nachher?.messages?.length === 2, `…and the own message is stored on it (${nachher?.messages?.length})`);
  ok(nachher?.token === "t-frisch", `existing thread takes the key from the server answer, not a hard \`null\` (${nachher?.token})`);
  ok(!!nachher && (nachher.misses ?? 0) === 0 && !supportTicketDetached(nachher),
    `writing resets the miss counter, the hint disappears again (misses ${nachher?.misses ?? 0})`);
}
{
  // Counter-probe for the `||`: a server answer without a key keeps the old one.
  const lebend = ticket(21, { token: "t-alt" });
  const { nachher } = await sendThrough(lebend, { ok: true, status: 200, json: async () => ({ ok: true, issue_number: 21, reply_token: null }) });
  ok(nachher?.token === "t-alt" && nachher?.messages?.length === 2, `no key in the answer: the old key stays (${nachher?.token})`);
}

// The overview status must check the detached thread BEFORE „waiting for an
// answer" — otherwise the list keeps saying something is still coming. Driven:
// the real `statusLabel` of the tickets tab runs over a detached, a fresh and
// an answered ticket.
const LIST = "src/app/components/SupportTicketsTab.tsx";
const labelCut = cut(LIST, "statusLabel");
ok(!!labelCut.node, "statusLabel found in the tickets overview");
const label = labelCut.node
  ? drive(labelCut.text, { ...(await importsFor(LIST, ["supportTicketDetached"])), t: (k) => k }, { name: LIST }).value
  : () => "";
ok(label(ticket(30)) === "help.ticketsStatusWaiting", `counter-probe: a fresh thread says waiting (${label(ticket(30))})`);
const gerissen = ticket(31, { misses: SUPPORT_CHECK_MISS_LIMIT });
ok(label(gerissen) === "help.ticketsStatusDetached",
  `overview shows the detached thread BEFORE „waiting for an answer" (${label(gerissen)})`);
ok(label({ ...gerissen, messages: [...gerissen.messages, { id: "m2", from: "team", text: "x", ts: new Date().toISOString() }] }) === "help.ticketsStatusDetached",
  "…and before „answered\"");

console.log(`\n${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
