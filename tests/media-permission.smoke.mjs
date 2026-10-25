// Aufgabe 945a — Smoke-Test für die Galerie-Berechtigung (media-permission.ts).
//
// Anlass: Die App fragte die Medien-Berechtigung NIE an. `requestMediaPermissions()`
// und `addPermissionResultListener()` waren exportiert, hatten aber keinen einzigen
// Aufrufer. Auf einer frisch eingerichteten App war `hasMediaPermissions()` damit
// immer falsch, der Schalter „Automatisch ins Nest aufnehmen" sprang sichtbar auf
// AN — und es passierte nichts, ohne ein Wort an den Nutzer.
//
// Geprüft wird der ECHTE Modul-Code (kein Nachbau) über die dokumentierte
// Test-Naht `MediaPermissionPorts`; Android braucht es dafür nicht. Die Fragen,
// an denen der Ablauf hängt:
//   1. Wird überhaupt gefragt — und nur EINMAL, wenn zwei Schalter kurz
//      nacheinander umgelegt werden?
//   2. Trägt die Antwort die Zugriffs-Stufe (Teil-Zugriff!) bis zur Oberfläche?
//   3. Ist ein NEIN ein Nein — und ist „hier gibt es keine Galerie" (PC/Browser)
//      ausdrücklich KEIN Nein?
//   4. Bleibt eine späte Antwort (Frist abgelaufen, Rückkehr aus den
//      Android-Einstellungen) verwertbar, statt den Schalter unter der Hand
//      zurückzustellen?
//   5. Stellt das Einschalten den Schalter bei einem Nein wirklich zurück?
//
// Lauf:  npx tsx tests/media-permission.smoke.mjs

// ── Browser-Umgebung nachstellen (window/localStorage/document) ──────────────
const win = new EventTarget();
win.addEventListener = EventTarget.prototype.addEventListener.bind(win);
win.removeEventListener = EventTarget.prototype.removeEventListener.bind(win);
win.dispatchEvent = EventTarget.prototype.dispatchEvent.bind(win);
globalThis.window = win;
globalThis.localStorage = {
  s: new Map(),
  getItem(k) { return this.s.has(k) ? this.s.get(k) : null; },
  setItem(k, v) { this.s.set(k, String(v)); },
  removeItem(k) { this.s.delete(k); },
};

const {
  ensureMediaPermission,
  getLastMediaAccessMode,
  isMediaAccessDenied,
} = await import('../src/app/lib/native/media-permission.ts');
const {
  addPermissionResultListener,
  normalizeMediaAccessMode,
} = await import('../src/app/lib/native/photo-backup-bridge.ts');
const { enableNestAutoCapture } = await import('../src/app/lib/nest/nest-capture-manager.ts');
const { isNestAutoCapture } = await import('../src/app/lib/nest/nest-capture-settings.ts');
// 3835c (card 10): the Nest capture switches run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

/**
 * Anschlüsse für den Test: `answer` entscheidet, WIE die Hülle antwortet
 * (`event` = Ergebnis-Ereignis, `return` = Rückkehr in die App mit erteiltem
 * Zugriff, `silence` = gar nichts, damit die Frist greift).
 */
function makePorts({ answer, granted = true, mode = 'full', has = false, timeoutMs = 20 }) {
  const state = { requests: 0, listeners: new Set(), returns: new Set(), has };
  return {
    state,
    ports: {
      available: () => true,
      has: async () => state.has,
      request: () => {
        state.requests++;
        if (answer === 'event') {
          setTimeout(() => { for (const l of state.listeners) l({ granted, mode }); }, 1);
        } else if (answer === 'return') {
          setTimeout(() => { state.has = true; for (const l of state.returns) l(); }, 1);
        }
        // 'silence': keine Antwort — die Frist unten entscheidet.
      },
      onResult: (l) => { state.listeners.add(l); return () => state.listeners.delete(l); },
      onReturn: (l) => { state.returns.add(l); return () => state.returns.delete(l); },
      timeoutMs,
    },
  };
}

// ── 1) Rohwert der Stufe: nur die drei bekannten Werte kommen durch ───────────
{
  expect('stufe: "partial" kommt durch', normalizeMediaAccessMode('partial'), 'partial');
  expect('stufe: leerer Wert → unbekannt', normalizeMediaAccessMode(undefined), null);
  // Prototyp-Falle: ein Tabellen-Zugriff hätte hier ein Objekt bzw. eine
  // Funktion geliefert, an der `??`/`||` vorbeilaufen.
  expect('stufe: "__proto__" → unbekannt', normalizeMediaAccessMode('__proto__'), null);
  expect('stufe: "constructor" → unbekannt', normalizeMediaAccessMode('constructor'), null);
}

// ── 2) Ergebnis-Ereignis der Hülle: granted UND Stufe kommen an ──────────────
{
  const seen = [];
  const off = addPermissionResultListener((r) => seen.push(r));
  const fire = (detail) => window.dispatchEvent(
    new CustomEvent('aregolandnative:photo-backup-permission-result', { detail }),
  );
  fire({ granted: true, mode: 'partial' });
  fire({ granted: false, mode: 'none' });
  // Alte Hülle ohne `mode`: „ja/nein" bleibt verwertbar, Stufe unbekannt.
  fire({ granted: true });
  off();
  fire({ granted: true, mode: 'full' }); // nach dem Abmelden: nichts mehr
  expect('ereignis: Teil-Zugriff kommt mit Stufe an', seen[0], { granted: true, mode: 'partial' });
  expect('ereignis: Ablehnung kommt an', seen[1], { granted: false, mode: 'none' });
  expect('ereignis: ohne Stufe bleibt ja/nein', seen[2], { granted: true, mode: null });
  expect('ereignis: Abmelden wirkt', seen.length, 3);
}

// ── 3) Voller Zugriff: gefragt, erteilt, Stufe gemerkt ───────────────────────
{
  const { ports, state } = makePorts({ answer: 'event', granted: true, mode: 'full' });
  const outcome = await ensureMediaPermission(ports);
  expect('voll: es wurde gefragt', state.requests, 1);
  expect('voll: erteilt', outcome, { granted: true, mode: 'full' });
  expect('voll: kein Nein', isMediaAccessDenied(outcome), false);
  expect('voll: Stufe gemerkt', getLastMediaAccessMode(), 'full');
}

// ── 4) Teil-Zugriff: bleibt als „partial" stehen (die UI erklärt ihn) ────────
{
  const { ports } = makePorts({ answer: 'event', granted: true, mode: 'partial' });
  const outcome = await ensureMediaPermission(ports);
  expect('teil: Stufe im Ergebnis', outcome.mode, 'partial');
  expect('teil: kein Nein', isMediaAccessDenied(outcome), false);
  expect('teil: Stufe gemerkt (überlebt Neustart)', getLastMediaAccessMode(), 'partial');
}

// ── 5) Ablehnung: Nein ist Nein, und die alte Stufe wird vergessen ───────────
{
  const { ports } = makePorts({ answer: 'event', granted: false, mode: 'none' });
  const outcome = await ensureMediaPermission(ports);
  expect('nein: nicht erteilt', outcome.granted, false);
  expect('nein: zählt als Ablehnung', isMediaAccessDenied(outcome), true);
  // Sonst erklärte die App morgen einen Teil-Zugriff, den es nicht mehr gibt.
  expect('nein: gemerkte Stufe vergessen', getLastMediaAccessMode(), null);
}

// ── 6) Keine Galerie-Brücke (Browser/PC): NICHT als Ablehnung werten ─────────
{
  const outcome = await ensureMediaPermission({
    available: () => false,
    has: async () => false,
    request: () => { throw new Error('darf hier nie fragen'); },
    onResult: () => () => {},
    onReturn: () => () => {},
    timeoutMs: 10,
  });
  expect('ohne Brücke: Grund genannt', outcome.reason, 'unavailable');
  expect('ohne Brücke: KEINE Ablehnung', isMediaAccessDenied(outcome), false);
}

// ── 7) Zwei Schalter kurz nacheinander → EIN Dialog ──────────────────────────
{
  const { ports, state } = makePorts({ answer: 'event', granted: true, mode: 'full' });
  const [a, b] = await Promise.all([ensureMediaPermission(ports), ensureMediaPermission(ports)]);
  expect('doppelt: nur einmal gefragt', state.requests, 1);
  expect('doppelt: beide bekommen die Antwort', [a.granted, b.granted], [true, true]);
}

// ── 8) Rückkehr aus den Android-Einstellungen zählt als Ja ───────────────────
{
  const { ports } = makePorts({ answer: 'return', timeoutMs: 5000 });
  const outcome = await ensureMediaPermission(ports);
  expect('rückkehr: erteilt', outcome.granted, true);
  expect('rückkehr: Stufe unbekannt (kein Ereignis)', outcome.mode, null);
}

// ── 9) Frist abgelaufen: der tatsächliche Stand entscheidet, nicht die Annahme ─
{
  // Ohne Antwort, aber Zugriff liegt vor → kein falsches „abgelehnt", der
  // Schalter darf NICHT unter der Hand zurückgestellt werden.
  const { ports } = makePorts({ answer: 'silence', has: true, timeoutMs: 10 });
  const outcome = await ensureMediaPermission(ports);
  expect('frist: mit Zugriff → erteilt', { granted: outcome.granted, reason: outcome.reason }, { granted: true, reason: 'timeout' });
  expect('frist: mit Zugriff → keine Ablehnung', isMediaAccessDenied(outcome), false);
}
{
  const { ports } = makePorts({ answer: 'silence', has: false, timeoutMs: 10 });
  const outcome = await ensureMediaPermission(ports);
  expect('frist: ohne Zugriff → Ablehnung', isMediaAccessDenied(outcome), true);
}

// ── 10) Einschalten der Auto-Aufnahme: Nein stellt den Schalter zurück ───────
{
  const DEV = 'AC-0000-1111-2222-3333-4444-5555';
  const yes = async () => ({ granted: true, mode: 'full' });
  const no = async () => ({ granted: false, mode: 'none' });
  const nowhere = async () => ({ granted: false, mode: 'none', reason: 'unavailable' });

  await enableNestAutoCapture(DEV, 'photos', yes);
  expect('einschalten: mit Ja bleibt der Schalter an', isNestAutoCapture(DEV, 'photos'), true);

  await enableNestAutoCapture(DEV, 'photos', no);
  expect('einschalten: mit Nein geht der Schalter zurück', isNestAutoCapture(DEV, 'photos'), false);

  // PC/Browser: kein Dialog möglich, aber der Schalter trägt die Absicht —
  // genau wie im Bereich Dokumente. Er darf NICHT zurückspringen.
  await enableNestAutoCapture(DEV, 'videos', nowhere);
  expect('einschalten: ohne Brücke bleibt der Schalter an', isNestAutoCapture(DEV, 'videos'), true);

  // Dokumente haben keine Galerie-Quelle → es wird gar nicht erst gefragt.
  let asked = 0;
  await enableNestAutoCapture(DEV, 'documents', async () => { asked++; return { granted: false, mode: 'none' }; });
  expect('einschalten: Dokumente fragen nicht', asked, 0);
  expect('einschalten: Dokumente bleiben an', isNestAutoCapture(DEV, 'documents'), true);
}

console.log(failed ? '\nFEHLGESCHLAGEN' : '\nAlles gruen');
process.exit(failed ? 1 : 0);
