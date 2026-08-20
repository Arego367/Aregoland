// Erinnerungs-Abgleich ohne Sturm (Deckblatt 1243) — die zwei Bremsen, die den
// nicht entprellten Weg davon abhalten, unseren eigenen Server anzugreifen.
//
// Vorgeschichte (Support #108, Hülle 0.0.50): Jeder Wechsel auf `hidden` löste
// SOFORT einen Server-Abgleich aus — ohne Untergrenze und ohne zu prüfen, ob
// sich überhaupt etwas geändert hat. Flatterte die Sichtbarkeit (dort ein
// GPS-Fehler, sonst ein Berechtigungs-Dialog, das Teilen-Blatt oder Bildschirm
// an/aus), standen dutzende `POST /push/reminders` in 35 Sekunden im
// Mitschnitt, fast alle mit 429 abgewiesen. Der Inhalt war dabei jedes Mal
// derselbe LEERE Satz — gesagt wurde also nichts, was der Server nicht wusste.
//
// Beide Fehler wären wieder unsichtbar: Nichts stürzt ab, es wird nur der eigene
// Server ausgesperrt — und das trifft dann den EINEN Abgleich, der wirklich
// etwas Neues zu sagen hätte. Darum hier geprüft:
//   • shouldPostReminders  — Muss dieser Satz überhaupt raus? (Gedächtnis)
//   • planImmediateSync    — Wann darf der sofortige Weg wieder laufen? (Pause)
//   • syncReminderSchedule — die Verdrahtung am echten Modul: geht der erste
//                            Räum-Satz wirklich raus, bleibt die Wiederholung
//                            wirklich aus, und wird ein abgewiesener Satz
//                            wiederholt statt fälschlich als gesendet gemerkt?
//
// Läuft als:  npx tsx tests/reminder-sync-storm.smoke.mjs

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

console.log(failed === 0 ? '\nAlle Prüfungen bestanden.' : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
