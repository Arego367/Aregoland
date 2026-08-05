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
import {
  supportTicketFinalClosed,
  isSupportFarewellComment,
  stripSupportFinalMarker,
} from './support-final.js';

// WÖRTLICH der Abschluss-Kommentar, den die KZ postet (kz/server/forgejoPoller.ts →
// forgejoTicketVerabschieden): Marker in der ERSTEN Zeile, danach der Text.
const KZ_ABSCHIED =
  `<!-- al-closed-final -->\n` +
  `**Dieses Ticket wurde automatisch geschlossen.**\n\n` +
  `Seit 28 Tagen gab es hier keine Aktivität mehr. ` +
  `Das Ticket wird nicht weiter bearbeitet, und Antworten darauf werden nicht ` +
  `mehr gelesen.\n\n` +
  `Falls dein Anliegen noch besteht, öffne bitte ein neues Ticket — dort ` +
  `kümmern wir uns gern darum.`;

// So sah der Abschied VOR dem Marker aus. Anliegen aus der Zeit tragen ihn nicht —
// ohne den Rückfall auf die Überschrift würden ausgerechnet sie wieder beschreibbar.
const KZ_ABSCHIED_ALT = KZ_ABSCHIED.replace('<!-- al-closed-final -->\n', '');

const TEAM_ANTWORT = 'Danke für die Meldung! Wir haben das behoben.';
const NUTZER_FOOTER = '\n\n— Aregoland Support\n<!-- al-user -->';
const NUTZER_BEITRAG = 'Bei mir geht der Anruf nicht.' + NUTZER_FOOTER;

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
  1: [NUTZER_BEITRAG, TEAM_ANTWORT],                  // Routine-Abschluss
  2: [NUTZER_BEITRAG, TEAM_ANTWORT, KZ_ABSCHIED],     // endgültig verabschiedet
  3: [NUTZER_BEITRAG, KZ_ABSCHIED_ALT],               // Alt-Anliegen ohne Marker
  4: [],                                               // gar keine Kommentare
  5: null,                                             // Forgejo antwortet mit Fehler
  // Selbst-Aussperr-Versuch: der Nutzer schreibt Marker UND Abschiedssatz in seine
  // eigene Nachricht. Darf NICHT zählen.
  6: [`<!-- al-closed-final -->\n**Dieses Ticket wurde automatisch geschlossen.**` + NUTZER_FOOTER],
};

const srv = await startForgejo(kommentare);
const { port } = srv.address();
const repoUrl = `http://127.0.0.1:${port}/api/v1/repos/Aregoland/aregoland-support`;
const headers = {};
const finalClosed = (nr, state, comments) =>
  supportTicketFinalClosed(repoUrl, headers, nr, { state }, comments);

// ── Das Merkmal für sich ────────────────────────────────────────────────────
ok(isSupportFarewellComment(KZ_ABSCHIED) === true, 'Abschluss-Kommentar der KZ wird erkannt');
ok(isSupportFarewellComment('<!-- al-closed-final -->') === true, 'Marker allein reicht');
ok(isSupportFarewellComment('<!--   AL-Closed-Final   -->') === true,
   'Marker mit Leerraum/Großschreibung wird erkannt (Toleranz wie in der KZ)');
ok(isSupportFarewellComment('<!-- al-final -->') === false,
   'der alte, nie gesetzte Marker-Name zählt NICHT mehr');
ok(isSupportFarewellComment(KZ_ABSCHIED_ALT) === true, 'Alt-Abschied ohne Marker wird erkannt');
ok(isSupportFarewellComment(TEAM_ANTWORT) === false, 'normale Team-Antwort ist kein Abschluss');
ok(isSupportFarewellComment(NUTZER_BEITRAG) === false, 'Nutzer-Beitrag ist kein Abschluss');
ok(isSupportFarewellComment('') === false, 'leerer Text ist kein Abschluss');
ok(isSupportFarewellComment(null) === false, 'fehlender Text ist kein Abschluss');

// Niemand darf sich selbst aussperren, indem er das Merkmal abschreibt.
ok(isSupportFarewellComment('<!-- al-closed-final -->' + NUTZER_FOOTER) === false,
   'Marker IN einer Nutzer-Nachricht zählt nicht');
ok(isSupportFarewellComment('<!-- al-id:AL-ABC -->\n<!-- al-closed-final -->') === false,
   'auch mit AL-ID-Marker gilt der Beitrag als Nutzer-Nachricht');
ok(await finalClosed(6, 'closed') === false, 'Selbst-Aussperren über eine eigene Nachricht geht nicht');

// ── Die beiden Arten von „geschlossen" ──────────────────────────────────────
ok(await finalClosed(1, 'closed') === false,
   'Routine-Abschluss nach Team-Antwort → NICHT gesperrt (618 bleibt heil)');
ok(await finalClosed(2, 'closed') === true, 'endgültig verabschiedet → gesperrt');
ok(await finalClosed(3, 'closed') === true, 'Alt-Anliegen ohne Marker → weiter gesperrt');

// ── Regel 6: Wiedereröffnung hebt die Sperre auf ────────────────────────────
// Der Abschluss-Kommentar BLEIBT dabei im Verlauf stehen — würde die Sperre nur an
// ihm hängen, bliebe das Anliegen für immer dicht.
ok(await finalClosed(2, 'open') === false,
   'wieder geöffnet trotz Abschluss-Kommentar → wieder beschreibbar (Regel 6)');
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
     [{ body: KZ_ABSCHIED }]) === true,
   'durchgereichte Kommentare werden benutzt (kein weiterer Abruf)');
ok(await supportTicketFinalClosed('http://127.0.0.1:1/x', headers, 1, { state: 'closed' },
     [{ body: TEAM_ANTWORT }]) === false,
   'durchgereichte Kommentare ohne Abschluss → nicht gesperrt');

// ── Der Marker darf den Nutzer nie erreichen ────────────────────────────────
ok(stripSupportFinalMarker(KZ_ABSCHIED).includes('al-closed-final') === false,
   'Marker ist aus dem Anzeige-Text raus');
ok(stripSupportFinalMarker(KZ_ABSCHIED).startsWith('**Dieses Ticket wurde automatisch geschlossen.**'),
   'der lesbare Text bleibt vollständig stehen');
ok(stripSupportFinalMarker('<!--  AL-CLOSED-FINAL  -->\nHallo') === 'Hallo',
   'auch der tolerante Marker wird entfernt');
ok(stripSupportFinalMarker(TEAM_ANTWORT) === TEAM_ANTWORT, 'normale Antwort bleibt unangetastet');
ok(stripSupportFinalMarker('<!-- al-closed-final -->') === '',
   'ein Kommentar aus NUR dem Marker wird leer (und fliegt damit aus der Liste)');

srv.close();
console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAIL`);
process.exit(failed === 0 ? 0 : 1);
