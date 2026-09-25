// Reminder sync without a storm (cover sheet 1243) — the two brakes that keep
// the non-debounced path from attacking our own server.
//
// Background (support #108, shell 0.0.50): every switch to `hidden` triggered a
// server sync AT ONCE — with no lower bound and without checking whether
// anything had changed at all. When visibility flapped (there a GPS error,
// otherwise a permission dialog, the share sheet or screen on/off), dozens of
// `POST /push/reminders` stood in the capture within 35 seconds, nearly all
// refused with 429. The content was the same EMPTY set every time — nothing was
// said that the server did not already know.
//
// Both faults would be invisible again: nothing crashes, our own server just
// locks us out — and that then hits the ONE sync that really had something new
// to say. So checked here:
//   • shouldPostReminders  — must this set go out at all? (memory)
//   • planImmediateSync    — when may the immediate path run again? (pause)
//   • syncReminderSchedule — the wiring on the real module: does the first
//                            clearing set really go out, does the repeat really
//                            stay away, and is a refused set retried instead of
//                            wrongly remembered as sent?
//   • usePushRouting       — the wiring of the pause (2373c): the hook's effect
//                            is cut out and driven with fake timers, window and
//                            document; 20 hidden switches in a row must reach
//                            syncReminderSchedule once at once and once as the
//                            trailing run — not 20 times.
//
// Runs as:  npx tsx tests/reminder-sync-storm.smoke.mjs

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Umgebung, bevor das Modul geladen wird ──────────────────────────────────
// Nur das Nötigste: ein localStorage mit ausgeschaltetem Master-Push (damit der
// Abgleich den kurzen Räum-Weg nimmt und keine IndexedDB braucht), ein
// vorhandenes `indexedDB` (das Modul steigt sonst sofort aus) und ein fetch,
// das nur ZÄHLT statt zu senden.

const store = new Map([['aregoland_notifications', JSON.stringify({ push: false })]]);
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.indexedDB = {};

let fetchCount = 0;
let fetchAnswer = () => ({ ok: true });
globalThis.fetch = async () => { fetchCount++; return fetchAnswer(); };

const {
  shouldPostReminders,
  planImmediateSync,
  syncReminderSchedule,
  MIN_IMMEDIATE_SYNC_INTERVAL_MS,
  RESEND_UNCHANGED_AFTER_MS,
} = await import('../src/app/lib/reminder-sync.ts');
const { ts, cut, drive, spy, importsFor, findAll, calleeName } = await import('./harness/source-reader.mjs');

// ── 1. Muss dieser Satz überhaupt raus? ─────────────────────────────────────

const LEER = JSON.stringify([]);
const SATZ = JSON.stringify([{ id: 'aaa', fireAt: 1_000 }]);
const T = 1_700_000_000_000;

ok(
  shouldPostReminders({ next: SATZ, lastSent: null, lastSentAt: 0, now: T }) === true,
  'noch nie etwas gesendet → der Satz geht raus',
);
ok(
  // DER FALLSTRICK: Wer den leeren Satz für „nichts zu sagen" hält, lässt das
  // Räumen ausfallen — der Server weckt dann weiter, obwohl Push aus ist.
  shouldPostReminders({ next: LEER, lastSent: null, lastSentAt: 0, now: T }) === true,
  'der ERSTE leere Räum-Satz geht raus (sonst weckt der Server weiter)',
);
ok(
  shouldPostReminders({ next: LEER, lastSent: SATZ, lastSentAt: T, now: T + 10 }) === true,
  'Räum-Satz nach einem vollen Satz ist eine echte Änderung → raus',
);
ok(
  shouldPostReminders({ next: SATZ, lastSent: LEER, lastSentAt: T, now: T + 10 }) === true,
  'echte Änderung geht SOFORT raus, auch gleich nach dem letzten Senden',
);
ok(
  shouldPostReminders({ next: LEER, lastSent: LEER, lastSentAt: T, now: T + 30_000 }) === false,
  'derselbe Satz kurz danach → kein Netz (das ist der Sturm-Schutz)',
);
ok(
  shouldPostReminders({
    next: LEER, lastSent: LEER, lastSentAt: T, now: T + RESEND_UNCHANGED_AFTER_MS,
  }) === true,
  'derselbe Satz nach der Auffrisch-Frist → geht wieder raus',
);
ok(
  shouldPostReminders({
    next: SATZ,
    lastSent: JSON.stringify([{ id: 'aaa', fireAt: 1_001 }]),
    lastSentAt: T,
    now: T + 10,
  }) === true,
  'eine einzige verschobene Minute ist eine Änderung → raus',
);

// ── 2. Wann darf der sofortige Weg wieder laufen? ───────────────────────────

ok(
  planImmediateSync({ now: T, lastSyncAt: 0, trailingPending: false }) === 0,
  'erster Wechsel → sofort (die Absicht bleibt: der Tab kann gleich weg sein)',
);
ok(
  planImmediateSync({
    now: T + MIN_IMMEDIATE_SYNC_INTERVAL_MS, lastSyncAt: T, trailingPending: false,
  }) === 0,
  'Pause abgelaufen → wieder sofort',
);
{
  const wait = planImmediateSync({ now: T + 1_000, lastSyncAt: T, trailingPending: false });
  ok(
    wait === MIN_IMMEDIATE_SYNC_INTERVAL_MS - 1_000,
    `Wechsel innerhalb der Pause → NACHLAUF ans Ende der Pause (war ${wait})`,
  );
}
ok(
  // Ohne das liefe ein immer wieder neu aufgezogener Zeitgeber beim Flattern
  // nie ab — der Abgleich fiele ganz aus statt sich nur zu verspäten.
  planImmediateSync({ now: T + 1_100, lastSyncAt: T, trailingPending: true }) === null,
  'Nachlauf steht schon → nichts tun, NICHT neu aufziehen',
);
{
  const wait = planImmediateSync({ now: T - 60_000, lastSyncAt: T, trailingPending: false });
  ok(
    wait === MIN_IMMEDIATE_SYNC_INTERVAL_MS,
    `Uhr-Sprung rückwärts wartet höchstens eine Pause (war ${wait})`,
  );
}

// ── 3. Die Verdrahtung am echten Modul ──────────────────────────────────────
// Master-Push ist aus (siehe localStorage oben) → jeder Aufruf will denselben
// leeren Räum-Satz senden. Genau die Lage aus dem Mitschnitt.

const KEY = await (async () => {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  return { privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey) };
})();

{
  fetchCount = 0;
  const erste = await syncReminderSchedule('dev-a', KEY);
  ok(erste === true && fetchCount === 1, 'erster Räum-Satz geht wirklich ans Netz');
  for (let i = 0; i < 20; i++) await syncReminderSchedule('dev-a', KEY);
  ok(fetchCount === 1, `20 weitere Wechsel → immer noch EIN Netz-Aufruf (waren ${fetchCount})`);
}

{
  // Abgewiesen (429 wie im Mitschnitt): Der Satz liegt NICHT beim Server, also
  // darf er auch nicht als gesendet gemerkt sein.
  fetchCount = 0;
  fetchAnswer = () => ({ ok: false, status: 429 });
  const abgewiesen = await syncReminderSchedule('dev-b', KEY);
  ok(abgewiesen === false && fetchCount === 1, 'abgewiesener Satz meldet sich als nicht gesendet');
  fetchAnswer = () => ({ ok: true });
  await syncReminderSchedule('dev-b', KEY);
  ok(fetchCount === 2, `nach einer Abweisung wird erneut versucht (waren ${fetchCount})`);
}

{
  // Dasselbe, wenn das Netz gar nicht erst antwortet (fetch wirft).
  fetchCount = 0;
  fetchAnswer = () => { throw new Error('kein Netz'); };
  await syncReminderSchedule('dev-c', KEY);
  ok(fetchCount === 1, 'Netzfehler: ein Versuch');
  fetchAnswer = () => ({ ok: true });
  await syncReminderSchedule('dev-c', KEY);
  ok(fetchCount === 2, `nach einem Netzfehler wird erneut versucht (waren ${fetchCount})`);
}

{
  // Das Gedächtnis hängt am Gerät: Ein Konto-/Geräte-Wechsel erbt nichts.
  fetchCount = 0;
  await syncReminderSchedule('dev-d', KEY);
  await syncReminderSchedule('dev-e', KEY);
  ok(fetchCount === 2, `zweites Gerät wird nicht vom ersten mitgemerkt (waren ${fetchCount})`);
  await syncReminderSchedule('dev-d', KEY);
  ok(fetchCount === 3, `zurück auf das erste Gerät → wieder senden (waren ${fetchCount})`);
}

// ── 4. The pause wired into the hook (2373c) ───────────────────────────────
// planImmediateSync alone proves nothing if the hook does not ask it. The
// effect of usePushRouting that owns syncNowOrTrailing is cut out and driven:
// real planImmediateSync (from the hook's own import), a fake clock and fake
// timers, a window/document that only record their listeners. What reaches
// syncReminderSchedule is the measurement.
{
  const HOOK = 'src/app/hooks/use-push-routing.ts';
  const effect = cut(HOOK, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
    && calleeName(n.parent) === 'useEffect' && n.parent.arguments[0] === n
    && findAll(n, (d) => ts.isVariableDeclaration(d) && d.name.getText() === 'syncNowOrTrailing').length > 0);
  ok(!!effect.node, 'hook: the effect holding syncNowOrTrailing is found');
  if (effect.node) {
    const log = [];
    let clock = T;
    const timers = [];
    const listeners = new Map();
    const on = (k, fn) => listeners.set(k, fn);
    const doc = { visibilityState: 'visible', addEventListener: on, removeEventListener: () => {} };
    const scope = {
      ...(await importsFor(HOOK, ['planImmediateSync'])),
      identity: { deviceId: 'dev-hook' },
      getSigningKey: () => KEY,
      ensureWebPushSubscription: async () => {},
      disableWebPushSubscription: async () => {},
      defaultPushEnabled: () => false,
      syncReminderSchedule: spy('syncReminderSchedule', async () => true, log),
      Date: { now: () => clock },
      setTimeout: (fn, ms) => { const t = { fn, ms, live: true }; timers.push(t); return t; },
      clearTimeout: (t) => { if (t) t.live = false; },
      window: { addEventListener: on, removeEventListener: () => {} },
      document: doc,
    };
    drive(effect.text, scope, { log, name: HOOK }).value();
    const syncs = () => log.filter((e) => e.name === 'syncReminderSchedule' && e.call).length;
    const hide = () => { doc.visibilityState = 'hidden'; listeners.get('visibilitychange')?.(); };
    // Only the timers a hidden switch queued count (the effect's own debounced
    // start timer is set before the first switch).
    let fromSwitch = Infinity;
    const due = () => timers.slice(fromSwitch).filter((t) => t.live);
    ok(typeof listeners.get('visibilitychange') === 'function', 'hook: a visibilitychange listener is registered');

    fromSwitch = timers.length;
    hide();
    ok(syncs() === 1, `hook: the first hidden switch syncs AT ONCE (were ${syncs()})`);
    for (let i = 0; i < 20; i++) hide();
    ok(syncs() === 1, `hook: 20 more hidden switches within the pause → still ONE sync (were ${syncs()})`);
    ok(due().length === 1, `hook: exactly one trailing run is queued for the end of the pause (were ${due().length})`);
    clock += MIN_IMMEDIATE_SYNC_INTERVAL_MS;
    for (const t of due()) { t.live = false; t.fn(); }
    ok(syncs() === 2, `hook: the trailing run syncs once when the pause ends (were ${syncs()})`);
    for (let i = 0; i < 5; i++) hide();
    ok(syncs() === 2, `hook: the trailing run starts a fresh pause (were ${syncs()})`);
    clock += MIN_IMMEDIATE_SYNC_INTERVAL_MS;
    timers.forEach((t) => { t.live = false; });
    hide();
    ok(syncs() === 3, `hook: after the pause a hidden switch syncs at once again (were ${syncs()})`);
  }
}

console.log(failed === 0 ? '\nAlle Prüfungen bestanden.' : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
