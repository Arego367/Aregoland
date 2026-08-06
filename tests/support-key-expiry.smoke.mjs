// Smoke-Test für den abgelaufenen Support-Antwort-Schlüssel
// (src/app/lib/supportTickets.ts, 2 Mein Konto Modul.md 2.3.1).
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
//
// Läuft als:  npx tsx tests/support-key-expiry.smoke.mjs

import { readFileSync } from "node:fs";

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

// ── 3. Regressions-Wächter: der frische Schlüssel darf nicht verloren gehen ─────
//
// Der Weg liegt in `SupportChatTab.onSent` und hängt an einer React-Komponente,
// die hier nicht gerendert wird. Geprüft wird darum der Vertrag an der Aufrufstelle:
// Der Erfolgs-Zweig von `POST /support` MUSS `data.reply_token` durchreichen. Genau
// dort stand vor 1018l ein hartes `null` — eine Zeile, die man beim Lesen überfliegt
// und deren Wirkung („Antworten kommen nie wieder an") erst 30 Tage später auffällt.
console.log("\nRegressions-Wächter: frischer Schlüssel beim bestehenden Anliegen");
const chatSrc = readFileSync(new URL("../src/app/components/SupportChatTab.tsx", import.meta.url), "utf8");

const existingTicketCall = chatSrc.match(/if\s*\(activeTicket\)\s*\n?\s*onSent\(activeTicket\.issueNumber,\s*([^)]*)\)/);
ok(!!existingTicketCall, "Aufrufstelle für das bestehende Anliegen gefunden");
ok(
  !!existingTicketCall && /reply_token/.test(existingTicketCall[1]),
  "bestehendes Anliegen bekommt den Schlüssel aus der Server-Antwort (nicht hart `null`)",
);

// Und der Zähler muss beim Schreiben zurückgesetzt werden — sonst bliebe der
// Hinweis „ruht" stehen, obwohl der Faden gerade wieder steht.
const onSentExisting = chatSrc.match(/if\s*\(activeTicket\)\s*\{\s*persistSupportTicket\(\{[\s\S]*?\}\);\s*\}/);
ok(!!onSentExisting, "Fortschreib-Block für das bestehende Anliegen gefunden");
ok(
  !!onSentExisting && /misses:\s*0/.test(onSentExisting[0]),
  "Schreiben setzt den Fehlgriff-Zähler zurück (Hinweis verschwindet wieder)",
);

// Der Übersicht-Status muss den gerissenen Faden VOR „Wartet auf Antwort" prüfen —
// sonst zeigt die Liste weiter, es käme noch etwas.
const listSrc = readFileSync(new URL("../src/app/components/SupportTicketsTab.tsx", import.meta.url), "utf8");
const labelFn = listSrc.match(/const statusLabel[\s\S]*?\n\s{2}\};/);
ok(!!labelFn, "statusLabel in der Anliegen-Übersicht gefunden");
ok(
  !!labelFn &&
    labelFn[0].indexOf("supportTicketDetached") >= 0 &&
    labelFn[0].indexOf("supportTicketDetached") < labelFn[0].indexOf("ticketsStatusWaiting"),
  "Übersicht prüft den gerissenen Faden VOR „Wartet auf Antwort\"",
);

console.log(`\n${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
