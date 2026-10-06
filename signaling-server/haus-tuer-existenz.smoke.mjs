// Deckblatt 1660 — die zwei letzten Türen, an denen ein Haus, das es NICHT
// gibt, anders aussieht als ein Haus, in dem man nicht Mitglied ist.
//
// ── DER BEFUND (gemessen, Tester 1660c) ────────────────────────────────────
//
// 1535 hat `space-meta:` und `space-mls:` auf die Zugehörigkeit gestellt und
// dabei ausdrücklich verlangt: beide Lagen müssen gleich aussehen, sonst ist
// die Abweisung selbst der Existenz-Melder. Zwei Türen desselben Hauses taten
// das weiter:
//
//   * `space-chat:<Haus>:__call__` — echtes Haus → `channel_access_denied`,
//     erfundenes → `joined`. 5000 geratene Kennungen in 2046 ms, 0 abgewiesen,
//     1 Treffer, 0 Fehltreffer.
//   * `space-call:<Haus>` — echtes Haus → STILL (1197), erfundenes →
//     `space_call_joined`, und der Fremde wurde nebenbei Moderator eines frisch
//     erzeugten Anrufs.
//
// Dazu ein zweiter, leiserer Melder an derselben Tür: der UNSIGNIERTE Aufrufer
// bekam `ownership_required` nur dort, wo eine Anwesenheits-Liste lag.
//
// Und die Bestands-Form der Haus-Kennung ist durchzählbar — 1525 bindet nur
// NEUE Häuser. Ein Riegel, der sich darauf stützt, dass jemand eine Kennung
// nicht kennt, ist keiner (S12).
//
// ── WAS DIESER LAUF FESTNAGELT ────────────────────────────────────────────
//
//   H1  `space-chat:<X>:__call__` antwortet beiden Lagen gleich.
//   H2  `space-call:<X>` antwortet beiden Lagen gleich.
//   H3  Der unsignierte Aufrufer bekommt an BEIDEN Lagen denselben Rahmen.
//   H4  Die Gegenrichtung: der Gründer kommt in den Anruf seines brandneuen
//       Hauses (noch keine Liste publiziert), das Mitglied in den seines
//       eingerichteten — und ein OFFENER Kanal bleibt für das Mitglied offen
//       (für den Fremden seit 1670 nicht mehr; das misst
//       `haus-kanal-mitgliedschaft.smoke.mjs`).
//
// Jeder Halt hat seinen eigenen Aufbau, und unten steht zu jedem Mutanten, an
// WELCHEM Halt er stirbt — ein Mutant belegt nur die Zusicherungen bis dahin.
//
// ── DIE STELLE, DIE MAN ÜBERSIEHT ─────────────────────────────────────────
//
// „Er bekommt nichts" ist an einer Leitung, die nie zustande kam, trivial wahr,
// und eine zu früh gelesene Abwesenheit BESTEHT. Darum wartet dieser Lauf nicht
// auf eine Frist, sondern auf eine SPERRE: nach dem geprüften `join` geht ein
// zweiter auf einen belanglosen Raum raus, und gelesen wird erst, wenn DESSEN
// `joined` da ist. Kommt es nicht, wird der Lauf ROT statt still zu bestehen.
//
// WO DIESER LAUF LÄUFT: im Deploy-Gate, ohne Zutun — `tests/core-flows-gate.sh`
// sammelt Phase 1b per Glob ALLE `signaling-server/*.smoke.mjs`.
//
// Lauf:  node signaling-server/haus-tuer-existenz.smoke.mjs

import { unlinkSync, existsSync } from 'fs';
import { WebSocket } from './websocket-client.js';
import { makeIdentity, online, lineProof } from './test-child-identity.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';
import {
  gebundeneHausKennung, verankereHaus, publiziereAnwesenheitsListe,
} from './test-space-anchor.mjs';

const TEST_DB = smokeDbPath('haus-tuer-existenz.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}/ws-signal`;

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}
function aufbau(cond, label) {
  expect(cond, `AUFBAU ${label}`);
  if (!cond) { console.log(`\n${ok} ok, ${fail} fehlgeschlagen (Aufbau gescheitert — Abbruch)`); process.exit(1); }
}

// Identitäten VOR dem Server-Import: die Hand-Freischaltung der FSK-Stufe wird
// beim Start EINMAL gelesen, und ohne Stufe weist der Anker-Weg das Anlegen ab.
const gruender = await makeIdentity();
const mitglied = await makeIdentity();
const fremd    = await makeIdentity();   // angemeldet, gehört nirgends dazu
const alle = [gruender, mitglied, fremd];

process.env.DB_PATH = TEST_DB;
process.env.PORT = String(TEST_PORT);
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.AREGOLAND_ACCOUNT_FSK = JSON.stringify(
  Object.fromEntries(alle.map((x) => [x.id, 18])),
);

await import('./server.js');

{
  const deadline = Date.now() + 8000;
  let ready = false;
  while (Date.now() < deadline) {
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) { ready = true; break; } } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!ready) { console.error('Server horcht nicht — Smoke abgebrochen.'); process.exit(1); }
}

// HAUS      — verankert, Anwesenheits-Liste publiziert (der eingerichtete Fall)
// NEU       — verankert, noch KEINE Liste (das brandneue echte Haus)
// PHANTOM   — gibt es nicht. Gebunden an denselben Gründer, damit die FORM
//             stimmt und der Unterschied allein „existiert / existiert nicht" ist.
const HAUS    = gebundeneHausKennung(gruender.id, '1660-haus');
const NEU     = gebundeneHausKennung(gruender.id, '1660-neu');
const PHANTOM = gebundeneHausKennung(gruender.id, '1660-phantom');

const offen = [];
for (const who of alle) offen.push(await online(TEST_PORT, who));  // Schlüssel live beweisen (374)

await verankereHaus(BASE, HAUS, gruender.id, { privateKey: gruender.priv, publicKeyJwk: gruender.jwk });
await verankereHaus(BASE, NEU,  gruender.id, { privateKey: gruender.priv, publicKeyJwk: gruender.jwk });
await publiziereAnwesenheitsListe(
  BASE, HAUS, gruender.id, { privateKey: gruender.priv, publicKeyJwk: gruender.jwk },
  [mitglied.id],
  // Ein gewöhnlicher, OFFENER Kanal steht bewusst NICHT in der Liste: „keine
  // Zeile" heißt dort „nicht beschränkt" (182k) — für Zugehörige. Wer nicht
  // zum Haus gehört, kommt seit 1670 auch dort nicht hinein.
);

const warte = (ms) => new Promise((r) => setTimeout(r, ms));
let sentinelNr = 0;

/**
 * Ein Beitritts-Versuch auf frischer Leitung.
 *
 * Die SPERRE ist der Kern: nach dem geprüften `join` geht ein zweiter auf einen
 * belanglosen Raum raus. Erst wenn DESSEN `joined` eingelaufen ist, hat der
 * Server die Nachricht davor fertig bearbeitet — was bis dahin nicht kam, kommt
 * nicht mehr. Eine feste Wartezeit wäre genau die Sorte Annahme, die unter Last
 * umfällt: zu früh gelesen heißt bei einer Abwesenheits-Prüfung BESTANDEN, und
 * ein leer bestandener Lauf fällt niemandem auf.
 */
function versuch(roomId, { wer = null, signiert = true, frist = 6000 } = {}) {
  const sentinel = `tuer-sperre-${++sentinelNr}`;
  return new Promise((fertig) => {
    const ws = new WebSocket(WS_URL);
    const erg = { rahmen: [], closeCode: null, sperreKam: false };
    let entschieden = false;
    const abschluss = () => {
      if (entschieden) return; entschieden = true;
      clearTimeout(t);
      try { ws.close(); } catch {}
      fertig(erg);
    };
    const t = setTimeout(abschluss, frist);
    ws.on('open', async () => {
      if (wer) {
        const rahmen = { type: 'auth', deviceId: wer.id };
        // 2955bs: der Nachweis ist an diese Leitung gebunden (auth_v 3) und
        // wird darum erst hier, nach `open`, auf `ws` gebaut.
        if (signiert) {
          try { Object.assign(rahmen, await lineProof(ws, wer, 'auth')); } catch {}
        }
        try { ws.send(JSON.stringify(rahmen)); } catch {}
      } else {
        try { ws.send(JSON.stringify({ type: 'join', roomId })); ws.send(JSON.stringify({ type: 'join', roomId: sentinel })); } catch {}
      }
    });
    ws.on('message', (roh) => {
      let m; try { m = JSON.parse(roh.toString()); } catch { return; }
      // 2955bs: die Nonce-Antwort des Nachweises gehört nicht in den Vergleich.
      if (m.type === 'auth_challenge') return;
      if (m.type === 'auth_ok') {
        // Erst nach `auth_ok` beitreten — der Server prüft den Nachweis
        // asynchron, ein vorgezogenes `join` überholte ihn.
        try { ws.send(JSON.stringify({ type: 'join', roomId })); ws.send(JSON.stringify({ type: 'join', roomId: sentinel })); } catch {}
        return;
      }
      if (m.room === sentinel || m.roomId === sentinel) {
        // Die Sperre selbst gehört nicht in den Vergleich.
        if (m.type === 'joined') { erg.sperreKam = true; abschluss(); }
        return;
      }
      erg.rahmen.push(m);
    });
    ws.on('close', (code) => { if (!entschieden) erg.closeCode = code; abschluss(); });
    ws.on('error', () => abschluss());
  });
}

// Was der Aufrufer WIRKLICH sieht — Rahmen-Folge und Close-Code, nicht eine
// Behauptung darüber.
const bild = (r) => `${r.rahmen.map((x) => x.type).join(',')}|close=${r.closeCode}`;

/**
 * Die Sperre MUSS eingelaufen sein, sonst misst die Zeile darunter nichts. Eine
 * Leitung, die vorher mit `close` weggeht (4001), hat ihre Antwort dagegen
 * bereits gegeben — dort ist das Ausbleiben der Sperre die Antwort selbst.
 */
function gemessen(r, label) {
  aufbau(r.sperreKam || r.closeCode !== null, `${label}: der Server hat geantwortet (Sperre oder Close)`);
}

// ══ H1 — `space-chat:<Haus>:__call__` ═══════════════════════════════════════
{
  const CALL_ACL_HAUS    = `space-chat:${HAUS}:__call__`;
  const CALL_ACL_PHANTOM = `space-chat:${PHANTOM}:__call__`;

  const echt    = await versuch(CALL_ACL_HAUS,    { wer: fremd });
  const phantom = await versuch(CALL_ACL_PHANTOM, { wer: fremd });
  gemessen(echt, 'H1 echtes Haus');
  gemessen(phantom, 'H1 Phantom');

  expect(!echt.rahmen.some((m) => m.type === 'joined'),
    'H1 echtes Haus: der Fremde kommt nicht in den Sentinel-Kanal');
  expect(!phantom.rahmen.some((m) => m.type === 'joined'),
    'H1 Phantom: kein Beitritt (bis 1660 kam hier `joined` — der Melder)');
  expect(bild(echt) === bild(phantom),
    `H1 ununterscheidbar: echtes Haus ≡ Phantom ("${bild(echt)}" / "${bild(phantom)}")`);
  expect(!echt.rahmen.some((m) => m.type === 'channel_access_denied'),
    'H1 kein `channel_access_denied` mehr — das nannte die Haus-Kennung zurück');
}

// ══ H2 — `space-call:<Haus>` ════════════════════════════════════════════════
{
  const echt    = await versuch(`space-call:${HAUS}`,    { wer: fremd });
  const phantom = await versuch(`space-call:${PHANTOM}`, { wer: fremd });
  gemessen(echt, 'H2 echtes Haus');
  gemessen(phantom, 'H2 Phantom');

  expect(!echt.rahmen.some((m) => m.type === 'space_call_joined'),
    'H2 echtes Haus: der Fremde kommt nicht in den Anruf');
  expect(!phantom.rahmen.some((m) => m.type === 'space_call_joined'),
    'H2 Phantom: kein Anruf-Beitritt (bis 1660 wurde er hier Moderator)');
  expect(bild(echt) === bild(phantom),
    `H2 ununterscheidbar: echtes Haus ≡ Phantom ("${bild(echt)}" / "${bild(phantom)}")`);
  expect(echt.rahmen.length === 0 && phantom.rahmen.length === 0,
    'H2 beide schweigen — wie der still Rausgeworfene seit 1197');
}

// ══ H3 — der unsignierte Aufrufer ═══════════════════════════════════════════
//
// Der zweite, leisere Melder derselben Tür. Der Rahmen bleibt (P14: ein
// abgebrochenes Signieren ist ein echter Fall und sagt nichts über das Haus) —
// er muss nur für BEIDE Lagen derselbe sein.
{
  const echt    = await versuch(`space-call:${HAUS}`,    { wer: mitglied, signiert: false });
  const phantom = await versuch(`space-call:${PHANTOM}`, { wer: mitglied, signiert: false });
  gemessen(echt, 'H3 echtes Haus');
  gemessen(phantom, 'H3 Phantom');

  const grund = (r) => r.rahmen.find((m) => m.type === 'space_call_error')?.error ?? null;
  expect(grund(echt) === 'ownership_required',
    'H3 echtes Haus: unsigniert → `ownership_required` (unverändert, 202g)');
  expect(grund(phantom) === 'ownership_required',
    'H3 Phantom: derselbe Rahmen — bis 1660 kam hier `space_call_joined`');
  expect(bild(echt) === bild(phantom),
    `H3 ununterscheidbar: echtes Haus ≡ Phantom ("${bild(echt)}" / "${bild(phantom)}")`);
}

// ══ H4 — die Gegenrichtung ═════════════════════════════════════════════════
//
// Ohne sie sagt jedes „kommt nicht rein" nichts: ein Aufbau, in dem NIEMAND
// hineinkommt, wäre in allen Zeilen darüber grün.
{
  const m = await versuch(`space-call:${HAUS}`, { wer: mitglied });
  gemessen(m, 'H4 Mitglied');
  expect(m.rahmen.some((x) => x.type === 'space_call_joined'),
    'H4 Mitglied kommt in den Anruf seines Hauses');

  // Das brandneue echte Haus: verankert, Liste noch nicht publiziert. Der
  // GRÜNDER wird über den Anker aufgelöst und kommt hinein — sonst ließe sich
  // der erste Anruf eines frischen Hauses gar nicht anfangen.
  const g = await versuch(`space-call:${NEU}`, { wer: gruender });
  gemessen(g, 'H4 Gründer im neuen Haus');
  expect(g.rahmen.some((x) => x.type === 'space_call_joined'),
    'H4 Gründer kommt in den Anruf seines brandneuen Hauses (noch keine Liste)');

  // Und der bekannte, gewollte Preis: ein MITGLIED ist in diesem Fenster noch
  // nicht als zugehörig erkennbar. Steht hier als Zusicherung, nicht als
  // Befund — derselbe Preis wie an den HTTP-Wegen seit 1273 Schritt D.
  const mNeu = await versuch(`space-call:${NEU}`, { wer: mitglied });
  gemessen(mNeu, 'H4 Mitglied im neuen Haus');
  expect(!mNeu.rahmen.some((x) => x.type === 'space_call_joined'),
    'H4 Preis: ohne publizierte Liste kommt das Mitglied noch nicht hinein — das Fenster schließt der Gründer');

  // Ein GEWÖHNLICHER, offener Kanal bleibt für das MITGLIED offen. Bis 1670
  // stand hier der Fremde und die Zusicherung, dass er hineinkommt — genau das
  // hat 1670 zugemacht. Der Fremde wird dort gemessen
  // (`haus-kanal-mitgliedschaft.smoke.mjs`); hier bleibt die Gegenrichtung.
  const kanal = await versuch(`space-chat:${HAUS}:ch-plausch`, { wer: mitglied });
  gemessen(kanal, 'H4 offener Kanal');
  expect(kanal.rahmen.some((x) => x.type === 'joined'),
    'H4 offener Kanal des echten Hauses bleibt für das Mitglied offen');
}

// ── Schluss ──────────────────────────────────────────────────────────────
for (const ws of offen) { try { ws.close(); } catch {} }
await warte(200);

console.log(`\n${ok} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
