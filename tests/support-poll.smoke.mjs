// Smoke-Test für den sparsamen Support-Antworten-Abruf
// (src/app/lib/supportTickets.ts, 6 Spaces Module.md „Support-Client").
//
// Anlass (924, aufgefallen bei 923): Der Hintergrund-Abruf fragte JEDE Minute ALLE
// lokal gemerkten Anliegen gleichzeitig ab. Auf einem Testgerät mit ~90 Anliegen
// waren das ~90 parallele Anfragen pro Minute, die sich gegenseitig stauten (die
// Dauer wuchs von 1,9 s auf 2,6 s) — und der Diagnose-Ring (240 Einträge) war nach
// drei Minuten voll damit. Die Fehlersuche, für die der Ring gedacht ist, lief ins
// Leere. Ein Anliegen, dessen Nummer der Server nicht mehr kannte, lief dabei in
// JEDEM Takt erneut in denselben 404.
//
// Abgesichert:
//   • Der Deckel: egal wie viele Anliegen ein Gerät kennt, pro Takt geht höchstens
//     die erlaubte Zahl Abrufe raus. Fällt diese Prüfung, ist der Sturm zurück.
//   • Reihum: der nächste Takt nimmt ein ANDERES Anliegen — sonst würde ein
//     einzelnes Anliegen alle anderen aushungern.
//   • Vorfahrt für frisch bewegte Anliegen: ein Stapel alter Anliegen darf das
//     Anliegen, auf das gerade eine Antwort erwartet wird, nicht verdrängen.
//   • Der 404-Dauerläufer: ein Anliegen, das der Server nicht kennt, verstummt nach
//     drei Fehlgriffen. Netz-Aussetzer und Bremse (429) zählen NICHT als Fehlgriff.
//   • Kein Wiederbeleben: eine Antwort, die eintrudelt, nachdem der Nutzer das
//     Anliegen weggeworfen hat, darf es nicht zurückbringen.
//   • Die Rechnung, um die es geht: 90 Anliegen über vier Stunden passen in den
//     240er-Ring — der Ring deckt also wieder Stunden ab, nicht Minuten.
//
// Läuft als:  npx tsx tests/support-poll.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => {
  if (!listeners.has(t)) listeners.set(t, new Set());
  listeners.get(t).add(fn);
};
globalThis.removeEventListener = (t, fn) => listeners.get(t)?.delete(fn);
globalThis.dispatchEvent = () => true;

// Steuerbare Uhr — der Planer rechnet in echten Zeitabständen.
const realNow = Date.now();
let clock = realNow;
Date.now = () => clock;
const advance = (ms) => {
  clock += ms;
};

const {
  SUPPORT_TICKETS_KEY,
  SUPPORT_CHECK_MISS_LIMIT,
  saveSupportTickets,
  loadSupportTickets,
  dueSupportTickets,
  supportCheckIntervalMs,
  refreshSupportTicket,
  removeSupportTicket,
  getSupportTicket,
} = await import("../src/app/lib/supportTickets.ts");
const { cut, drive, settle } = await import("./harness/source-reader.mjs");

let pass = 0;
let fail = 0;
const ok = (cond, name) => {
  if (cond) {
    pass++;
  } else {
    fail++;
    console.error(`  FAIL: ${name}`);
  }
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const ticket = (issueNumber, over = {}) => ({
  issueNumber,
  token: `t${issueNumber}`,
  state: "open",
  messages: [{ id: "m1", from: "me", text: "Hallo", ts: new Date(clock).toISOString() }],
  lastTeamId: 0,
  updatedAt: new Date(clock).toISOString(),
  ...over,
});

// Server-Attrappe: zählt jede Anfrage und antwortet, was `serverReply` sagt.
let requests = [];
let serverReply = () => ({ status: 200, body: { ok: true, state: "open", replies: [] } });
globalThis.fetch = async (url) => {
  const issueNumber = Number(new URL(url, "https://x/").searchParams.get("issue_number"));
  requests.push(issueNumber);
  const r = serverReply(issueNumber);
  if (r.throws) throw new Error("network down");
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.body };
};
const resetServer = () => {
  requests = [];
  serverReply = () => ({ status: 200, body: { ok: true, state: "open", replies: [] } });
};

/**
 * One tick of the background poll — NOT replayed: the real `sweep` from
 * App.tsx, cut out and driven (2373c). Before, the test had its own
 * `tick(limit = 1)`, so the per-tick cap lived in the test and App.tsx could
 * lift it (`dueSupportTickets(Date.now(), 1000)`) with every line green. Now
 * the limit is whatever App.tsx hands over, and the requests the fake server
 * counts are the ones the app's own tick sends.
 */
const APP = "src/app/App.tsx";
const sweepCut = cut(APP, "sweep");
if (!sweepCut.text.includes("refreshSupportTicket")) {
  console.error(`  FAIL: the support sweep is not found in ${APP} (const sweep = async () => ...)`);
  process.exit(1);
}
const sweepScope = {
  running: false,
  cancelled: false,
  document: { visibilityState: "visible" },
  dueSupportTickets,
  refreshSupportTicket,
  showAppToast: () => {},
  i18n: { t: (k) => k },
  navigateTo: () => {},
};
const sweep = drive(sweepCut.text, sweepScope, { name: APP }).value;
const tick = async () => {
  await sweep();
  await settle();
};

// ===== 1. Der Deckel — der Sturm kann nicht zurückkommen =====
{
  resetServer();
  store.clear();
  saveSupportTickets(Array.from({ length: 90 }, (_, i) => ticket(i + 1)));

  await tick();
  ok(requests.length === 1, "90 gemerkte Anliegen → genau EIN Abruf pro Takt (vorher: 90 gleichzeitig)");

  const first = requests[0];
  advance(MINUTE);
  await tick();
  ok(requests.length === 2, "nächster Takt: wieder nur ein Abruf");
  ok(requests[1] !== first, "reihum — der zweite Takt nimmt ein anderes Anliegen");

  // Ein voller Durchlauf darf kein Anliegen doppelt nehmen, solange andere warten.
  for (let i = 0; i < 20; i++) {
    advance(MINUTE);
    await tick();
  }
  ok(new Set(requests).size === requests.length, "kein Anliegen wird zweimal gefragt, solange andere warten");
}

// ===== 2. Vorfahrt für das Anliegen, auf das eine Antwort erwartet wird =====
{
  resetServer();
  store.clear();
  // 90 alte Anliegen (seit Tagen nichts passiert) + eines, das gerade geschrieben wurde.
  const old = Array.from({ length: 90 }, (_, i) =>
    ticket(i + 1, { updatedAt: new Date(clock - 5 * 24 * HOUR).toISOString() }),
  );
  saveSupportTickets([...old, ticket(999)]);

  await tick();
  ok(requests[0] === 999, "frisch bewegtes Anliegen kommt vor dem Stapel alter dran");

  advance(MINUTE);
  await tick();
  ok(requests[1] === 999, "solange es frisch ist, wird es jede Minute gefragt");

  const hot = getSupportTicket(999);
  ok(supportCheckIntervalMs(hot, Date.now()) === MINUTE, "frisch (< 15 min) → Takt 1 Minute");
  ok(
    supportCheckIntervalMs(ticket(1, { updatedAt: new Date(clock - 3 * HOUR).toISOString() }), Date.now()) ===
      30 * MINUTE,
    "seit Stunden ruhig → Takt 30 Minuten",
  );
  ok(
    supportCheckIntervalMs(ticket(1, { updatedAt: new Date(clock - 5 * 24 * HOUR).toISOString() }), Date.now()) ===
      6 * HOUR,
    "seit Tagen ruhig → Takt 6 Stunden",
  );
  ok(
    supportCheckIntervalMs(ticket(1, { state: "closed" }), Date.now()) === 12 * HOUR,
    "abgeschlossenes Anliegen wird nur noch selten gefragt",
  );
}

// ===== 3. Der 404-Dauerläufer verstummt =====
{
  resetServer();
  store.clear();
  saveSupportTickets([ticket(42)]);
  serverReply = () => ({ status: 404, body: { error: "not_found" } });

  for (let i = 0; i < SUPPORT_CHECK_MISS_LIMIT; i++) {
    await tick();
    advance(MINUTE);
  }
  ok(requests.length === SUPPORT_CHECK_MISS_LIMIT, `nach ${SUPPORT_CHECK_MISS_LIMIT} Fehlgriffen ist Schluss`);

  const before = requests.length;
  for (let i = 0; i < 60; i++) {
    advance(MINUTE);
    await tick();
  }
  ok(requests.length === before, "eine Stunde später fragt niemand mehr nach (vorher: jede Minute ein 404)");

  advance(24 * HOUR);
  await tick();
  ok(requests.length === before + 1, "einmal am Tag wird es trotzdem noch versucht");

  // Antwortet der Server wieder, ist der Fehlgriff-Zähler zurückgesetzt.
  serverReply = () => ({ status: 200, body: { ok: true, state: "open", replies: [] } });
  advance(24 * HOUR);
  await tick();
  ok((getSupportTicket(42).misses ?? 0) === 0, "erfolgreiche Antwort setzt den Fehlgriff-Zähler zurück");
  ok(supportCheckIntervalMs(getSupportTicket(42), Date.now()) === 6 * HOUR, "danach wieder normaler Takt");
}

// ===== 4. Netz-Aussetzer und Bremse zählen nicht als Fehlgriff =====
{
  resetServer();
  store.clear();
  saveSupportTickets([ticket(7)]);

  serverReply = () => ({ throws: true });
  await tick();
  ok((getSupportTicket(7).misses ?? 0) === 0, "Netz weg ≠ Anliegen verschollen");
  ok(getSupportTicket(7).checkedAt === Date.now(), "der Versuch wird trotzdem vermerkt (sonst klemmt der Reihum-Abruf)");

  serverReply = () => ({ status: 429, body: { error: "rate_limited" } });
  advance(MINUTE);
  await tick();
  ok((getSupportTicket(7).misses ?? 0) === 0, "Server-Bremse (429) ≠ Anliegen verschollen");

  // Geräte-Uhr zurückgestellt: der Vermerk liegt plötzlich in der Zukunft.
  saveSupportTickets([{ ...getSupportTicket(7), checkedAt: Date.now() + 30 * 24 * HOUR }]);
  ok(dueSupportTickets(Date.now(), 1).length === 1, "Vermerk aus der Zukunft blockiert den Abruf nicht für immer");
}

// ===== 5. Ein weggeworfenes Anliegen kommt nicht zurück =====
{
  resetServer();
  store.clear();
  saveSupportTickets([ticket(11)]);
  serverReply = () => ({
    status: 200,
    body: { ok: true, state: "open", replies: [{ id: 5, body: "Antwort vom Team", created_at: new Date(clock).toISOString() }] },
  });

  const tk = loadSupportTickets()[0];
  const pending = refreshSupportTicket(tk); // Antwort ist unterwegs …
  removeSupportTicket(11); // … der Nutzer wirft das Anliegen weg
  const { newTeam } = await pending;
  ok(loadSupportTickets().length === 0, "die eintreffende Antwort belebt das weggeworfene Anliegen nicht wieder");
  ok(newTeam.length === 0, "und meldet auch keine neue Antwort dafür");
}

// ===== 6. Neue Team-Antwort kommt trotzdem an =====
{
  resetServer();
  store.clear();
  saveSupportTickets([ticket(21)]);
  serverReply = () => ({
    status: 200,
    body: {
      ok: true,
      state: "closed",
      replies: [{ id: 9, body: "Ist erledigt", created_at: new Date(clock).toISOString() }],
    },
  });

  await tick();
  const after = getSupportTicket(21);
  ok(after.messages.some((m) => m.from === "team" && m.text === "Ist erledigt"), "neue Team-Antwort wird übernommen");
  ok(after.state === "closed", "Status wandert mit");
  ok(after.lastTeamId === 0, "gelesen wird erst im Chat — der ungelesen-Punkt bleibt stehen");
  ok(JSON.parse(localStorage.getItem(SUPPORT_TICKETS_KEY))[0].checkedAt === Date.now(), "Abruf-Vermerk ist gespeichert");
}

// ===== 7. Die Rechnung, um die es geht: der Diagnose-Ring =====
{
  resetServer();
  store.clear();
  // Ein Gerät wie Aras' Handy: viele alte Anliegen, eines gerade bewegt.
  const old = Array.from({ length: 89 }, (_, i) =>
    ticket(i + 1, { updatedAt: new Date(clock - 5 * 24 * HOUR).toISOString() }),
  );
  saveSupportTickets([...old, ticket(999)]);

  let peak = 0;
  for (let i = 0; i < 4 * 60; i++) {
    const before = requests.length;
    await tick();
    peak = Math.max(peak, requests.length - before);
    advance(MINUTE);
  }
  // Vorher: 90 Anfragen pro Minute → 21 600 in vier Stunden, der 240er-Ring war nach
  // drei Minuten voll. Jetzt muss alles davon in den Ring passen.
  ok(peak <= 1, `kein Takt feuert mehr als einen Abruf (Spitze war ${peak}, vorher ~90)`);
  ok(requests.length <= 240, `vier Stunden Support-Abruf passen in den 240er-Ring (waren ${requests.length})`);
  ok(requests.length >= 60, "es wird aber weiter regelmäßig nachgefragt (kein stiller Stillstand)");
}

Date.now = () => realNow;
console.log(`\n${pass} bestanden, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
