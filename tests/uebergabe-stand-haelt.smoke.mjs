// Deckblatt 1273 Schritt V — eine Abwesenheit ist keine Entwarnung.
//
// DER BEFUND (Tester, gemessen). Die Auffrischung beim Wiederverbinden LÖSCHTE
// den lokalen Erben-Übergabe-Stand, sobald die Server-Antwort für ein Haus
// keinen Eintrag trug. Diese Abwesenheit hatte drei Bedeutungen, und alle fielen
// auf denselben leeren Wert:
//   1. „nichts in Übergabe"  — echte Aussage,
//   2. „übersprungen"        — der Server belegt die Zugehörigkeit des Aufrufers
//                              nicht (seit 1273 Schritt D) und sagt gar nichts,
//   3. „konnte nicht fragen" — Netz weg, HTTP-Fehler.
//
// Die Folge war schwerer als ein fehlender Hinweis: der ganze Erben-Block der
// Oberfläche hängt an `founderDeletion`, und `space_heir_advanced` kann den
// Stand nur fortschreiben, nicht neu anlegen. Einmal weg heißt: der Erbe sieht
// sein Angebot nie, die 60-Tage-Frist läuft weiter, danach ist das Haus weg.
//
// WAS DIESER LAUF PRÜFT, und warum er in `tests/` liegt und nicht bei den
// Server-Smokes: die Server-Hälfte (`answered` in der Antwort) misst
// `signaling-server/haus-ohne-anmeldung.smoke.mjs`. Hier läuft die CLIENT-Hälfte
// — und zwar der ECHTE App-Code, nicht ein Nachbau:
//   * `applyFounderDeletionAnswer` (`src/app/lib/space-founder-deletion.ts`) —
//     die Entscheidung „darf ich den bekannten Stand wegräumen?",
//   * `fetchFounderDeletionStatus` (`src/app/lib/spaces-api.ts`) — die Frage,
//     ob ein Fehlschlag noch als „nichts gefunden" durchgeht,
//   * `founderDeletionFromAdvance` — ob der Fortschritts-Ruf den Stand auch
//     ANLEGEN darf (1273 Schritt X; die Server-Hälfte dazu misst
//     `signaling-server/uebergabe-fortschritt-ruf.smoke.mjs`).
//
// Die Regel wurde für diesen Lauf aus dem `use-inbox-listener`-Hook in ein
// eigenes Modul gezogen. Vorher stand sie als Fließtext mitten in einem
// Reconnect-Zweig, den man nur mit laufender Leitung erreicht — der Tester
// musste die Zeilen aus der Datei SCHNEIDEN, um sie zu messen. Ein Lauf, der
// eine Datei aufschneidet, misst beim nächsten Umbau etwas anderes.
//
// WO DIESER LAUF LÄUFT: kuratiert im Deploy-Gate (`tests/core-flows-gate.sh`,
// Phase 1). Der Glob aus Phase 1b greift nicht — der sammelt nur
// `signaling-server/*.smoke.mjs`, und dieser Lauf lädt App-Code, also `tsx`.
//
// VERLÄSSLICHKEIT — gemessen, nicht geschätzt:
//   * Gegen den HEILEN Stand: 8 von 8 Läufen grün, 0 falsch rot.
//   * Gegen den KAPUTTEN Stand: 4 Mutanten, jeder vor dem Lauf im Baum
//     nachgewiesen, je 3 Läufe, jedes Mal dieselbe Zahl:
//       - der Client löscht wieder bedingungslos (ohne `answered`)   → 2 rot
//       - ein HTTP-Fehler liefert wieder ein leeres Ergebnis         → 2
//       - ein Netz-Abbruch liefert wieder ein leeres Ergebnis        → 2
//       - der Fortschritts-Ruf darf wieder nur fortschreiben         → 1
//   * Ohne Server, ohne Netz, ohne Timer, ~2 s: die Abfrage-Fälle fahren gegen
//     eine unerreichbare Adresse bzw. ein vorgegebenes `fetch`.
//
// Lauf:  npx tsx tests/uebergabe-stand-haelt.smoke.mjs

// ── Browser-Umgebung, die der App-Code beim Laden erwartet ──────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;

const { applyFounderDeletionAnswer, founderDeletionUnveraendert, founderDeletionFromAdvance } = await import('../src/app/lib/space-founder-deletion.ts');
const { fetchFounderDeletionStatus } = await import('../src/app/lib/spaces-api.ts');

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

const EINTRAG = {
  old_founder_id: 'AC-ALTER-GRUENDER',
  founder_deleted_at: '2026-08-01T00:00:00.000Z',
  grace_ends_at: '2026-09-30T00:00:00.000Z',
  current_heir_index: 1,
  current_heir_window_ends_at: '2026-09-10T00:00:00.000Z',
  reason: 'manual',
};
const LOKAL = {
  oldFounderId: 'AC-ALTER-GRUENDER',
  founderDeletedAt: '2026-08-01T00:00:00.000Z',
  graceEndsAt: '2026-09-30T00:00:00.000Z',
  currentHeirIndex: 1,
  currentHeirWindowEndsAt: '2026-09-10T00:00:00.000Z',
  reason: 'manual',
};
const haus = (fd) => [{ id: 'space-v', ...(fd ? { founderDeletion: { ...fd } } : {}) }];

// ── Der Kern: die drei Abwesenheiten sind wieder unterscheidbar ─────────────

{
  // (1) Beantwortet UND kein Eintrag = echt „nichts in Übergabe" → löschen.
  const s = haus(LOKAL);
  const dirty = applyFounderDeletionAnswer(s, { deletions: {}, answered: new Set(['space-v']) });
  expect(dirty === true && !s[0].founderDeletion,
    'beantwortet, kein Eintrag → der Stand wird weggeräumt');
}
{
  // (2) NICHT beantwortet (der Server hat das Haus übersprungen) → behalten.
  //     Das ist der gemessene Schaden: der Server antwortete `200 {}`, und der
  //     Client las daraus eine Entwarnung.
  const s = haus(LOKAL);
  const dirty = applyFounderDeletionAnswer(s, { deletions: {}, answered: new Set() });
  expect(dirty === false && !!s[0].founderDeletion,
    'übersprungen → der Stand BLEIBT stehen');
}
{
  // (3) Gar nicht gefragt (Netz weg) → nichts anfassen.
  const s = haus(LOKAL);
  const dirty = applyFounderDeletionAnswer(s, null);
  expect(dirty === false && !!s[0].founderDeletion,
    'unbeantwortet (null) → der Stand BLEIBT stehen');
}
{
  // (4) Alt-Server ohne das Feld → wie (3). Sonst fiele ein frischer Client an
  //     einem alten Server auf genau die kaputte Lesart zurück.
  const s = haus(LOKAL);
  const dirty = applyFounderDeletionAnswer(s, { deletions: {}, answered: null });
  expect(dirty === false && !!s[0].founderDeletion,
    'Server ohne `answered` → der Stand BLEIBT stehen');
}

// ── Gegenproben: der Weg muss auch noch das Richtige TUN ───────────────────

{
  // Ein Haus ohne lokalen Stand bekommt ihn — sonst wäre alles oben auch grün,
  // wenn die Funktion grundsätzlich nichts mehr täte.
  const s = haus(null);
  const dirty = applyFounderDeletionAnswer(s, {
    deletions: { 'space-v': EINTRAG }, answered: new Set(['space-v']),
  });
  expect(dirty === true && s[0].founderDeletion?.currentHeirIndex === 1,
    'Eintrag da, lokal nichts → der Stand wird angelegt');
}
{
  // Fortschritt wird übernommen (nächster Erbe).
  const s = haus(LOKAL);
  const dirty = applyFounderDeletionAnswer(s, {
    deletions: { 'space-v': { ...EINTRAG, current_heir_index: 2 } }, answered: new Set(['space-v']),
  });
  expect(dirty === true && s[0].founderDeletion?.currentHeirIndex === 2,
    'Fortschritt der Übergabe wird übernommen');
}
{
  // Unveränderter Stand schreibt nicht — sonst stieße jeder Reconnect die
  // Oberfläche neu an.
  const s = haus(LOKAL);
  const dirty = applyFounderDeletionAnswer(s, {
    deletions: { 'space-v': EINTRAG }, answered: new Set(['space-v']),
  });
  expect(dirty === false, 'unveränderter Stand → kein Schreiben');
}
{
  // Ein Eintrag zählt auch dann, wenn `answered` ihn (Alt-Server) nicht nennt.
  const s = haus(null);
  const dirty = applyFounderDeletionAnswer(s, {
    deletions: { 'space-v': EINTRAG }, answered: null,
  });
  expect(dirty === true && !!s[0].founderDeletion,
    'Alt-Server: ein vorhandener Eintrag wird trotzdem übernommen');
}

// ── Der WIEDERHOLTE Übergabe-Ruf darf folgenlos bleiben (1273 Schritt X) ──
//
// Der Ruf `space_founder_deleted` kommt seit dem Übergabe-Takt stündlich, statt
// genau einmal — sonst erreichte er nur, wer im Augenblick der Konto-Löschung
// online war. Dieselbe Vergleichs-Regel entscheidet dort, ob überhaupt etwas
// passiert.
{
  expect(founderDeletionUnveraendert(LOKAL, { ...LOKAL }) === true,
    'derselbe Stand noch einmal → unverändert, nichts passiert');
  expect(founderDeletionUnveraendert(undefined, LOKAL) === false,
    'noch kein Stand da → nicht unverändert (der Ruf trägt etwas Neues)');
  expect(founderDeletionUnveraendert(LOKAL, { ...LOKAL, currentHeirIndex: 2 }) === false,
    'nächster Erbe → nicht unverändert');
  expect(founderDeletionUnveraendert(LOKAL, { ...LOKAL, graceEndsAt: '2026-10-31T00:00:00.000Z' }) === false,
    'andere Frist → nicht unverändert');
}

// ── Der Fortschritts-Ruf darf den Stand auch ANLEGEN (1273 Schritt X) ─────
//
// `space_heir_advanced` konnte ihn bisher nur fortschreiben. Wer den EINMALIGEN
// `space_founder_deleted` verpasst hatte, kam damit nie wieder an einen Stand —
// und ohne Stand sieht der Erbe sein Angebot nie, während die 60-Tage-Frist
// weiterläuft. Der Fortschritts-Ruf feuert dagegen von selbst — gemessen genau
// vier Mal über die 60-Tage-Frist (Tage 14/28/42/56, nachgewiesen in
// `signaling-server/uebergabe-fortschritt-ruf.smoke.mjs`), nicht periodisch.
const RUF = {
  old_founder_id: 'AC-ALTER-GRUENDER',
  founder_deleted_at: '2026-08-01T00:00:00.000Z',
  grace_ends_at: '2026-09-30T00:00:00.000Z',
  current_heir_index: 2,
  current_heir_window_ends_at: '2026-09-24T00:00:00.000Z',
};
{
  const neu = founderDeletionFromAdvance(undefined, RUF);
  expect(neu?.currentHeirIndex === 2 && neu?.oldFounderId === 'AC-ALTER-GRUENDER'
    && neu?.founderDeletedAt === RUF.founder_deleted_at,
    'ohne Stand: der Fortschritts-Ruf LEGT ihn an');
}
{
  // Fehlt eines der Felder, wird NICHTS angelegt — lieber kein Stand als ein
  // erfundener (P16). Trifft einen Server-Stand vor 1273.
  for (const feld of ['old_founder_id', 'founder_deleted_at', 'grace_ends_at', 'current_heir_window_ends_at']) {
    const luecke = { ...RUF };
    delete luecke[feld];
    expect(founderDeletionFromAdvance(undefined, luecke) === null,
      `ohne \`${feld}\`: es wird nichts angelegt`);
  }
}
{
  // Mit vorhandenem Stand: fortschreiben wie bisher — und die unveränderlichen
  // Felder bleiben die des ERSTEN Rufs. Über diesen Weg lässt sich also weder
  // der alte Gründer noch der Löschzeitpunkt eines bekannten Standes umschreiben.
  const neu = founderDeletionFromAdvance(LOKAL, { ...RUF, old_founder_id: 'AC-ANGREIFER', founder_deleted_at: '2020-01-01T00:00:00.000Z' });
  expect(neu?.currentHeirIndex === 2, 'mit Stand: der Erben-Index wird fortgeschrieben');
  expect(neu?.oldFounderId === LOKAL.oldFounderId, 'und der alte Gründer bleibt der des ersten Rufs');
  expect(neu?.founderDeletedAt === LOKAL.founderDeletedAt, 'und der Löschzeitpunkt auch');
}
{
  expect(founderDeletionFromAdvance(LOKAL, { ...RUF, current_heir_index: LOKAL.currentHeirIndex, current_heir_window_ends_at: LOKAL.currentHeirWindowEndsAt, grace_ends_at: LOKAL.graceEndsAt }) === null,
    'derselbe Fortschritt noch einmal → nichts zu tun');
}

// ── Die echte Abfrage: ein Fehlschlag ist kein leeres Ergebnis ─────────────
{
  // Ohne erreichbare Server-Adresse schlägt die Anfrage fehl. Vorher kam dafür
  // `{}` heraus — Zeichen für Zeichen dasselbe wie „nichts in Übergabe", und
  // der Aufrufer räumte darauf weg. Der Tester hat das gemessen, indem er den
  // Server mitten im Lauf abgeschossen hat.
  const antwort = await fetchFounderDeletionStatus(['space-v']);
  expect(antwort === null, 'geplatzte Abfrage (Netz weg) liefert `null`, nicht ein leeres Ergebnis');
  // Und die beiden greifen ineinander: genau dieses `null` lässt den Stand stehen.
  const s = haus(LOKAL);
  applyFounderDeletionAnswer(s, antwort);
  expect(!!s[0].founderDeletion, 'und damit bleibt der Stand über einen Netz-Aussetzer erhalten');
}
{
  // Der zweite Fehlschlag-Weg: der Server ANTWORTET, aber mit einem Fehler.
  // Ein eigener Fall, weil er im Code an einer anderen Zeile hängt als der
  // Netz-Abbruch oben — ohne ihn wäre die halbe Regel ungemessen.
  const echtesFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
  try {
    const antwort = await fetchFounderDeletionStatus(['space-v']);
    expect(antwort === null, 'Server antwortet mit Fehler → `null`, nicht ein leeres Ergebnis');
    const s = haus(LOKAL);
    applyFounderDeletionAnswer(s, antwort);
    expect(!!s[0].founderDeletion, 'und der Stand bleibt auch dabei stehen');
  } finally {
    globalThis.fetch = echtesFetch;
  }
}
{
  // Gegenprobe zu beiden: eine ECHTE Antwort wird auch als solche gelesen —
  // sonst wären die vier Fälle oben auch grün, wenn die Funktion immer `null`
  // lieferte und die Auffrischung damit ganz tot wäre.
  const echtesFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true, status: 200,
    json: async () => ({ deletions: { 'space-v': EINTRAG }, answered: ['space-v'] }),
  });
  try {
    const antwort = await fetchFounderDeletionStatus(['space-v']);
    expect(antwort !== null && !!antwort.deletions['space-v'], 'echte Antwort: Eintrag kommt an');
    expect(antwort?.answered instanceof Set && antwort.answered.has('space-v'),
      'echte Antwort: `answered` wird als Menge gelesen');
    const s = haus(null);
    applyFounderDeletionAnswer(s, antwort);
    expect(s[0].founderDeletion?.currentHeirIndex === 1, 'und der Stand landet am Haus');
  } finally {
    globalThis.fetch = echtesFetch;
  }
}

console.log(`\n${ok} Prüfungen bestanden, ${fail} fehlgeschlagen.`);
process.exit(fail === 0 ? 0 : 1);
