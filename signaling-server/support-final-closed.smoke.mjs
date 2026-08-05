// 990 — Smoke-Test der Sperre „endgültig abgeschlossenes Anliegen ist schreibgeschützt".
//
// Geprüft wird die ECHTE Funktion aus support-final.js (kein Spiegel), gegen ein
// nachgebautes Forgejo. Der Kern ist die Unterscheidung zweier Arten von „closed":
//   Routine-Abschluss nach der Team-Antwort  → beschreibbar (618 bleibt heil)
//   endgültiger Abschluss nach langer Stille → gesperrt
// Ein Fehler in diese Richtung ist teuer: sperrt sie zu viel, kann niemand mehr auf
// eine frische Antwort nachhaken; sperrt sie zu wenig, schreiben Leute ins Nichts.
//
//   node support-final-closed.smoke.mjs
import http from 'http';
import { supportTicketFinalClosed, isSupportFarewellComment } from './support-final.js';

// WÖRTLICH der Text, den die KZ vor dem endgültigen Schließen postet
// (kz/server/forgejoPoller.ts → forgejoTicketVerabschieden). Ändert sich der Text
// dort, muss dieser Test rot werden — sonst fiele die Sperre still aus.
const KZ_ABSCHIEDS_TEXT =
  `**Dieses Ticket wurde automatisch geschlossen.**\n\n` +
  `Seit 28 Tagen gab es hier keine Aktivität mehr. ` +
  `Das Ticket wird nicht weiter bearbeitet, und Antworten darauf werden nicht ` +
  `mehr gelesen.\n\n` +
  `Falls dein Anliegen noch besteht, öffne bitte ein neues Ticket — dort ` +
  `kümmern wir uns gern darum.`;

const TEAM_ANTWORT = 'Danke für die Meldung! Wir haben das behoben.';
const NUTZER_BEITRAG = 'Bei mir geht der Anruf nicht.\n\n— Aregoland Support\n<!-- al-user -->';

// Nachgebautes Forgejo: liefert Kommentare je Issue-Nummer. `null` = Abruf schlägt fehl.
function startForgejo(kommentareJeIssue) {
  return new Promise((resolve) => {
    const srv = http.createServer((r, res) => {
      const m = /\/issues\/(\d+)\/comments/.exec(r.url || '');
      const nr = m ? Number(m[1]) : 0;
      const list = kommentareJeIssue[nr];
      if (list === null || list === undefined) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end('{}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(list.map((body, i) => ({ id: nr * 100 + i, body }))));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'} — ${msg}`); if (!cond) failed++; };

const kommentare = {
  1: [NUTZER_BEITRAG, TEAM_ANTWORT],                    // Routine-Abschluss
  2: [NUTZER_BEITRAG, TEAM_ANTWORT, KZ_ABSCHIEDS_TEXT], // endgültig verabschiedet
  3: [NUTZER_BEITRAG, '<!-- al-final -->'],             // nur der Marker
  4: [],                                                 // gar keine Kommentare
  5: null,                                               // Forgejo antwortet mit Fehler
};

const srv = await startForgejo(kommentare);
const { port } = srv.address();
const repoUrl = `http://127.0.0.1:${port}/api/v1/repos/Aregoland/aregoland-support`;
const headers = {};
const finalClosed = (nr, state, comments) =>
  supportTicketFinalClosed(repoUrl, headers, nr, { state }, comments);

// ── Die Textprüfung für sich ────────────────────────────────────────────────
ok(isSupportFarewellComment(KZ_ABSCHIEDS_TEXT) === true, 'Abschieds-Text der KZ wird erkannt');
ok(isSupportFarewellComment('<!-- al-final -->') === true, 'unsichtbarer Marker wird erkannt');
ok(isSupportFarewellComment(TEAM_ANTWORT) === false, 'normale Team-Antwort ist kein Abschied');
ok(isSupportFarewellComment(NUTZER_BEITRAG) === false, 'Nutzer-Beitrag ist kein Abschied');
ok(isSupportFarewellComment('') === false, 'leerer Text ist kein Abschied');
ok(isSupportFarewellComment(null) === false, 'fehlender Text ist kein Abschied');

// ── Die beiden Arten von „geschlossen" ──────────────────────────────────────
ok(await finalClosed(1, 'closed') === false,
   'Routine-Abschluss nach Team-Antwort → NICHT gesperrt (618 bleibt heil)');
ok(await finalClosed(2, 'closed') === true,
   'endgültig verabschiedet → gesperrt');
ok(await finalClosed(3, 'closed') === true,
   'Marker allein reicht zum Sperren');

// ── Regel 6: Wiedereröffnung hebt die Sperre auf ────────────────────────────
// Der Abschieds-Kommentar BLEIBT dabei im Verlauf stehen — würde die Sperre nur an
// ihm hängen, bliebe das Anliegen für immer dicht.
ok(await finalClosed(2, 'open') === false,
   'wieder geöffnet trotz Abschieds-Kommentar → wieder beschreibbar (Regel 6)');
ok(await finalClosed(1, 'open') === false, 'offenes Anliegen ist nie gesperrt');

// ── Im Zweifel nicht sperren ────────────────────────────────────────────────
ok(await finalClosed(4, 'closed') === false, 'geschlossen ohne Kommentare → nicht gesperrt');
ok(await finalClosed(5, 'closed') === false, 'Forgejo-Fehler beim Kommentar-Abruf → nicht gesperrt');
ok(await supportTicketFinalClosed(repoUrl, headers, 2, null) === false,
   'Issue gar nicht ladbar → nicht gesperrt');
ok(await supportTicketFinalClosed('http://127.0.0.1:1/x', headers, 2, { state: 'closed' }) === false,
   'Forgejo nicht erreichbar → nicht gesperrt');

// ── Schon geladene Kommentare werden benutzt (kein zweiter Abruf) ───────────
// /support/replies reicht seine Liste durch; kommt sie an, darf das Netz gar nicht
// gefragt werden — hier mit einer unerreichbaren Adresse belegt.
ok(await supportTicketFinalClosed('http://127.0.0.1:1/x', headers, 2, { state: 'closed' },
     [{ body: KZ_ABSCHIEDS_TEXT }]) === true,
   'durchgereichte Kommentare werden benutzt (kein weiterer Abruf)');
ok(await supportTicketFinalClosed('http://127.0.0.1:1/x', headers, 1, { state: 'closed' },
     [{ body: TEAM_ANTWORT }]) === false,
   'durchgereichte Kommentare ohne Abschied → nicht gesperrt');

srv.close();
console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAIL`);
process.exit(failed === 0 ? 0 : 1);
