// Der Inbox-Riegel: was ein Zweig an ABSENDER-NACHWEIS verlangt, steht an einer
// Stelle — und ein Zweig ohne Eintrag laeuft nicht (Aufgabe 1301, Schritt A).
//
// DER BEFUND (gemessen, 1298 Schritt C). Der Inbox-Socket nimmt jeden Rahmen an,
// den irgendwer in `inbox:<Geraete-ID>` hineinrelayt — der Relay-Raum steht
// jedem offen (S2: Vermittler, nie Speicher), und die eigene App braucht ihn
// genau so. Der Schutz gehoert darum nach S13 in die Zweige. Dort fehlte er: 4
// von 4 Angriffen einer ROHEN Verbindung ohne jede Anmeldung gingen durch —
// Konto fern-loeschen, FSK eines Kindes auf 18, Kind von seinen Verwaltern
// loesen, Fremd-Haus einspielen.
//
// WAS DIESER LAUF FESTNAGELT, und was ausdruecklich NICHT:
//
//  ER NAGELT DIE BAUFORM FEST, nicht die einzelnen Loecher. Der Sinn des Umbaus
//  ist nicht, dass 55 Zweige jetzt richtig fragen — es ist, dass ein 56. nicht
//  mehr aus Versehen gar nicht fragen kann (S12, A20). Abschnitt 1 zaehlt darum
//  JEDEN `msg.type`-Zweig des Listeners gegen die Tabelle, in beiden Richtungen:
//  ein Zweig ohne Eintrag wird rot, ein Eintrag ohne Zweig ebenfalls (eine
//  Erlaubnis ohne Treffer ist ein Nicht-Treffer, und ein Nicht-Treffer ist keine
//  Messung — 1375).
//
//  ER NAGELT NICHT FEST, dass ein bestimmter Zweig dicht ist. Die
//  Zweig-fuer-Zweig-Arbeit laeuft in 1301b bis 1301e und 1301i; bis dahin steht
//  der jeweilige Eintrag auf `open` und nennt seinen Schritt. Abschnitt 6 friert
//  diese Liste ein: sie darf SCHRUMPFEN, aber nicht wachsen. Ein neuer Zweig
//  kann sich damit nicht still als „noch offen" einreihen — wer das will, muss
//  den Namen hier eintragen, und das ist ein sichtbarer Akt.
//
//  DIE ZWEITE TUER IST ZU — aber nicht durch diesen Lauf.
//  `installDesktopRelayHandler` (`tauri-bridge.ts`) haengte einen ZWEITEN
//  `message`-Zuhoerer an denselben Socket und lief an `handleMessage` vorbei;
//  einziges Gate war `isTauri()` (Befund 1301h Position 2). Mit 1301o ist er
//  AUSGEBAUT, weil es gar keinen Sender mehr gab — nicht verriegelt.
//  WAS BLEIBT: dieser Lauf kann einen ZWEITEN Zuhoerer an derselben Leitung
//  nicht sehen. Er zaehlt die Zweige INNERHALB von `handleMessage`; wer
//  daneben ein weiteres `addEventListener('message', …)` haengt, baut die Tuer
//  wieder auf, und hier bleibt alles gruen.
//
// NACH DER FORM GEFRAGT, NICHT NACH DEM NAMEN. Abschnitt 2 liest den Namen des
// Riegel-Aufrufs aus der Import-Zeile des Listeners, statt ihn einzutippen: eine
// durchgehende Umbenennung von Modul und Funktion ist ein Umbau, der niemandem
// etwas kaputtmacht, und darf diesen Lauf nicht rot machen. Gemessen mit einem
// Mutanten, der genau das tut und GRUEN bleiben muss.
//
// GEMESSEN gegen 923673ad plus Umbau, je 5 Laeufe, jeder Mutant an SEINEM Halt
// (heil davor und danach je gruen, Dateien nach dem Rueckbau byteweise gleich):
//
//   M0a  Listener auf doppelte Anfuehrungszeichen umgestellt   -> 5/5 rot  @ 0a
//   M0b  Tabelle bis auf einen Eintrag geleert                 -> 5/5 rot  @ 0b
//   M1   neuer msg.type-Zweig OHNE Tabellen-Eintrag            -> 5/5 rot  @ 1a
//   M2   Tabellen-Eintrag ohne Zweig im Listener               -> 5/5 rot  @ 1b
//   M3   Riegel-Import und -Aufruf ganz ausgebaut              -> 5/5 rot  @ 2b
//   M4   Riegel-Aufruf HINTER den ersten Zweig geschoben       -> 5/5 rot  @ 2c
//   M15  gate line commented out with `// ` (2373)             -> red  @ 2c, 2e
//   M16  `void admitInboxMessage(…).pass;` instead of the check -> red  @ 2c, 2e
//   M17  gate wrapped in `if (false) { … }`                     -> red  @ 2c, 2e
//   M18  local stand-in `const admitInboxMessage = () => ({ pass: true })`
//        in front of the gate (wording and form stand)         -> red  @ 2e
//   M5   unbekannter Typ kommt durch                           -> 5/5 rot  @ 3a
//   M6   Nicht-Text als Typ kommt durch                        -> 5/5 rot  @ 3c
//   M7   `attested` ohne beglaubigten Absender kommt durch     -> 5/5 rot  @ 4a
//   M14  `attested` bleibt AUCH mit Absender zu (Gegenrichtung)-> 5/5 rot  @ 4b
//   M8   `never` kommt mit beglaubigtem Absender durch         -> 5/5 rot  @ 5a
//   M9   neuer Zweig reiht sich still als 'open' ein           -> 5/5 rot  @ 6a
//   M10  unbekannte Nachweis-Art                               -> 5/5 rot  @ 7a
//   M11  Begruendung auf ein Wort gekuerzt                     -> 5/5 rot  @ 7b
//   M12  offener Eintrag ohne Schritt-Nummer                   -> 5/5 rot  @ 7c
//   M13  Selbstpruefung ohne Angabe wo                         -> 5/5 rot  @ 7d
//   MG   DURCHGEHENDE UMBENENNUNG von Datei, beiden Exporten,
//        Listener-Import samt Aufruf und dieser Import-Zeile    -> 0/5 rot  (gruen,
//        wie es sein muss: ein Umbau, der niemandem etwas kaputtmacht, darf das
//        Gate nicht anhalten — sonst wird der Eintrag irgendwann weggeklickt)
//
// GRUEN GESEHEN, WO DAS GATE LAEUFT: auf der Gate-Maschine (Node v22.23.2) in
// einer eigenen Buehne unter /var/tmp, nicht im geteilten Checkout. Dort auch die
// Gegenprobe M1 gefahren — rot am Halt 1a, die Buehne hat also wirklich DIESEN
// Lauf gefahren und nicht irgendeinen. Hier laeuft Node v22.22.1.
//
// WAS DIE ZAHLEN NICHT DECKEN, offen gesagt: die Abschnitte 4c/4d und 5b laufen
// ueber die Tabelle und haben heute NULL Durchlaeufe — es steht noch kein Typ auf
// `attested` oder `never`. Sie messen erst etwas, wenn 1301b-e und 1301i Eintraege
// dorthin heben. Gemessen wird die Mechanik darum an mitgegebenen Eintraegen
// (4a/4b/5a), und genau die tragen die Zahlen oben.
//
// Lauf: npx tsx tests/inbox-sender-proof.smoke.mjs

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { ts, parse, code, cut, drive, spy, settle, findAll, guardsIn, isLive, lineOf } from './harness/source-reader.mjs';
import {
  inboxSenderProof,
  INBOX_PROOF_WHY,
  admitInboxMessage,
  admitByProof,
} from '../src/app/lib/inbox-sender-proof.ts';
import { warnPoint } from './gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const __dirname = dirname(fileURLToPath(import.meta.url));
const LISTENER = resolve(__dirname, '../src/app/hooks/use-inbox-listener.ts');
// Without comments: a commented-out branch is no branch (2373).
const quelle = code(LISTENER);

let rot = 0;
const gefallen = [];
function halt(name, ok, sagt) {
  if (ok) { console.log(`  ok   ${name}`); return; }
  rot++;
  gefallen.push(name);
  console.error(`  FEHLT ${name}: ${sagt}`);
}
// A halt on source text: same arguments, reported through warnPoint (2457f).
const warnHalt = (name, ok, sagt) => warnPoint(ok, `${name}: ${sagt}`);

// ── Abschnitt 0: Die Buehne steht ───────────────────────────────────────────
// Ohne diesen Anker sind alle Mengen-Vergleiche darunter trivial wahr, sobald
// das Einlesen ins Leere greift: leer ist Teilmenge von allem, und ein leer
// bestandener Lauf wird nie wieder angesehen. Die Untergrenzen sind hart
// eingetippt und zaehlen ausdruecklich NICHT gegen dieselbe Menge, ueber die sie
// laufen.
const zweige = new Set();
for (const m of quelle.matchAll(/msg\.type\s*(?:===|!==)\s*'([a-z0-9_]+)'/g)) zweige.add(m[1]);
// 4454bh: the kinds are the core's; the sentences stand beside them on the web — one row each, both ways.
const INBOX_SENDER_PROOF = inboxSenderProof();
{
  const core = Object.keys(INBOX_SENDER_PROOF).sort().join(',');
  const why = Object.keys(INBOX_PROOF_WHY).sort().join(',');
  halt('4454bh table', core === why, 'every row of the core table has its sentence on the web, and no sentence stands without a row');
  halt('4454bh prototype names', admitInboxMessage('toString').pass === false && admitInboxMessage('__proto__').pass === false, 'a name every object carries is no message type');
}
const eintraege = new Set(Object.keys(INBOX_SENDER_PROOF));

warnHalt('0a Zweige eingelesen', zweige.size >= 40,
  `nur ${zweige.size} msg.type-Zweige im Listener gefunden — das Einlesen greift nicht, hier wird nichts gemessen`);
halt('0b Tabelle geladen', eintraege.size >= 40,
  `nur ${eintraege.size} Eintraege in der Tabelle — das Modul ist leer oder falsch geladen`);

// ── Abschnitt 1: Vollstaendigkeit, beide Richtungen ─────────────────────────
const ohneEintrag = [...zweige].filter((t) => !eintraege.has(t));
const ohneZweig = [...eintraege].filter((t) => !zweige.has(t));

warnHalt('1a jeder Zweig hat einen Eintrag', ohneEintrag.length === 0,
  `kein Eintrag in INBOX_SENDER_PROOF fuer: ${ohneEintrag.join(', ')} — ein Zweig ohne Entscheidung ist genau das, was 1298 gemessen hat`);
warnHalt('1b kein Eintrag ohne Zweig', ohneZweig.length === 0,
  `Eintrag ohne Zweig im Listener: ${ohneZweig.join(', ')} — eine Erlaubnis ohne Treffer ist ein Nicht-Treffer`);

// ── Abschnitt 2: Der Riegel steht wirklich im Weg ───────────────────────────
// Eine Tabelle, die niemand liest, ist Deko. Gefragt wird nach der FORM, nicht
// nach dem Namen: WELCHES Modul der Riegel ist, liest dieser Lauf aus seiner
// EIGENEN Import-Zeile — und verlangt vom Listener nur, dass er aus demselben
// Modul importiert und es vor dem ersten Zweig aufruft. Eine durchgehende
// Umbenennung von Datei und Funktion zieht diesen Lauf damit mit, statt ihn
// falsch rot zu machen; ein Eintippen des Namens taete das nicht.
//
// 2373: until here the gate was held only as WORDING (`indexOf` over the raw
// file). A `// ` in front of it, or `void admitInboxMessage(…)` instead of the
// check, let every frame run unchecked through all branches while this run
// stayed green (1352h). Now `handleMessage` is CUT out of the listener and
// DRIVEN (2d-2g): with the real gate, and every other name the handler touches
// is recorded. A refused frame may touch NOTHING but the gate. And so that
// "touched nothing" means something, the same frame with proof must run into
// its branch (2f).
const selbst = readFileSync(fileURLToPath(import.meta.url), 'utf8');
const meinImport = selbst.match(/from\s*'\.\.\/src\/app\/lib\/([a-z0-9-]+)\.ts'/);
halt('2a dieser Lauf kennt sein eigenes Modul', !!meinImport,
  'die eigene Import-Zeile ist nicht lesbar — ohne sie misst Abschnitt 2 nichts, statt etwas Falsches zu messen');

const modulName = meinImport ? meinImport[1] : '\u0000kein-modul';
const riegelModul = meinImport ? await import(`../src/app/lib/${modulName}.ts`) : {};
const importDekl = parse(LISTENER).statements.find((s) => ts.isImportDeclaration(s)
  && new RegExp(`(^|/)${modulName}$`).test(s.moduleSpecifier.text));
halt('2b der Listener importiert dasselbe Modul', !!importDekl,
  `keine Import-Zeile aus \`${modulName}\` in use-inbox-listener.ts — ohne sie kann die Tabelle nichts halten`);

// Local name -> exported name (an `x as y` in the import counts).
const riegel = new Map(
  (importDekl?.importClause?.namedBindings?.elements ?? [])
    .filter((e) => !e.isTypeOnly)
    .map((e) => [e.name.text, (e.propertyName ?? e.name).text]),
);
const handler = cut(LISTENER, 'handleMessage');
halt('2c-0 handleMessage is cut out', !!handler.node && handler.node.parameters.length === 3,
  'the handler is not found in the listener (or no longer takes ws, e, auth) — without it 2c-2g measure nothing');

// The FORM: `if (!<gate>(…).pass) return;`, on a path that runs, and before
// the first `msg.type` branch. A comment, an `if (false)` around it, a `return`
// above it or a call without its check is not the form.
const ersterZweigKnoten = handler.node
  ? findAll(handler.node, (n) => ts.isIfStatement(n) && /\bmsg\.type\b/.test(n.expression.getText()))[0]
  : undefined;
const formRiegel = handler.node
  ? guardsIn(handler.node, (n) => riegel.has(n), { prop: 'pass' }).filter((g) => isLive(g, handler.node))
  : [];
warnHalt('2c the gate runs before the first branch',
  !!ersterZweigKnoten && formRiegel.some((g) => g.getStart() < ersterZweigKnoten.getStart()),
  `no live \`if (!<gate>(…).pass) return;\` before the first msg.type branch (line ${ersterZweigKnoten ? lineOf(ersterZweigKnoten) : '-'}) — a gate behind the first branch does not hold exactly the branches in front of it`);

// Driven. The gate is the REAL one, under its name in the listener; everything
// else the handler touches is a recording stub.
const log = [];
const scope = {};
for (const [lokal, export_] of riegel) {
  if (typeof riegelModul[export_] === 'function') scope[lokal] = spy(lokal, riegelModul[export_], log);
}
const lauf = handler.node ? drive(handler.text, scope, { log, name: LISTENER }) : null;
const fahre = async (typ, auth) => {
  lauf.reset();
  try { lauf.value({ send() {}, close() {} }, { data: JSON.stringify({ type: typ, payload: 'e30', profile: {}, child_id: 'AC-XX-XX-XX-02', from: 'AC-XX-XX-XX-01', requester_id: 'AC-XX-XX-XX-01', space_id: 'S1', user_id: 'AC-XX-XX-XX-03', user_name: '' }) }, auth); } catch { /* the handler catches itself */ }
  await settle();
  return lauf.touched().filter((n) => !riegel.has(n));
};
const abgewiesen = [...eintraege].filter((t) => admitInboxMessage(t).pass === false);
halt('2d there are refused types to drive', abgewiesen.length >= 3,
  `only ${abgewiesen.length} types are refused without proof — then 2e measures nothing`);
for (const t of abgewiesen) {
  const ohne = lauf ? await fahre(t, undefined) : ['kein Handler'];
  const mitAbsender = lauf ? await fahre(t, { senderDeviceId: 'AC-XX-XX-XX-01' }) : ['kein Handler'];
  const wieDerRiegel = admitInboxMessage(t, { senderDeviceId: 'AC-XX-XX-XX-01' }).pass;
  halt(`2e ${t} without proof touches nothing`, ohne.length === 0 && (wieDerRiegel || mitAbsender.length === 0),
    `the refused frame ran on and touched: ${[...new Set([...ohne, ...(wieDerRiegel ? [] : mitAbsender)])].join(', ')} — the gate is not in the way (S17)`);
  const mit = lauf ? await fahre(t, { serverFrame: true, senderDeviceId: 'AC-XX-XX-XX-01' }) : [];
  halt(`2f ${t} WITH proof runs into its branch`, mit.length > 0,
    'the same frame with proof touches nothing — then 2e only measures that the handler does not run at all');
}
{
  const unbekannt = lauf ? await fahre('irgendein_neuer_zweig_1301', { serverFrame: true, senderDeviceId: 'AC-XX-XX-XX-01' }) : ['kein Handler'];
  halt('2g a type without an entry touches nothing, even with proof', unbekannt.length === 0,
    `an unknown type touched: ${unbekannt.join(', ')}`);
}

// ── Abschnitt 3: Ein Typ ohne Eintrag laeuft nicht (S12) ────────────────────
// Das ist der Kern: nicht „verboten", sondern unmoeglich. Der Name unten ist
// absichtlich einer, den es nicht gibt — genau so sieht ein frisch
// dazugeschriebener Zweig aus, dessen Eintrag jemand vergessen hat.
halt('3a unbekannter Typ ist zu',
  admitInboxMessage('irgendein_neuer_zweig_1301').pass === false,
  'ein Typ ohne Tabellen-Eintrag kam durch — dann baut der naechste Zweig wieder ein stilles Tor');
halt('3b unbekannter Typ auch MIT beglaubigtem Absender zu',
  admitInboxMessage('irgendein_neuer_zweig_1301', { senderDeviceId: 'AC-XX-XX-XX-01' }).pass === false,
  'ein beglaubigter Absender oeffnet einen Typ, ueber den nichts entschieden ist');
halt('3c kein Typ ist zu',
  admitInboxMessage(undefined).pass === false && admitInboxMessage(42).pass === false,
  'ein Rahmen ohne Typ (oder mit einem Nicht-Text als Typ) kam durch');

// ── Abschnitt 4: `attested` haengt am Absender, nicht am Rumpf ──────────────
// Der Angriff aus 1298 ist eine ROHE Verbindung ohne jede Anmeldung: sie hat
// keinen beglaubigten Absender. Genau das heisst hier „zu", nicht „unbekannt"
// (1536).
//
// GEMESSEN WIRD AN EINEM MITGEGEBENEN EINTRAG, nicht an einer Schleife ueber die
// Tabelle. Solange kein Typ auf `attested` steht, laeuft so eine Schleife null
// Mal — und `0 === 0` geht durch: die Pruefung waere gruen und haette nichts
// gemessen. Die Schleife darunter kommt trotzdem dazu, sie ist die Zugabe.
const attestProbe = { kind: 'attested', why: 'Pruefstand: ein Eintrag, der einen beglaubigten Absender verlangt.' };
halt('4a attested ohne beglaubigten Absender ist zu',
  admitByProof(attestProbe).pass === false
  && admitByProof(attestProbe, {}).pass === false
  && admitByProof(attestProbe, { senderDeviceId: '' }).pass === false,
  'ein Eintrag, der einen beglaubigten Absender verlangt, kam ohne durch — das ist genau der gemessene Relay-Weg');
halt('4b attested mit beglaubigtem Absender offen',
  admitByProof(attestProbe, { senderDeviceId: 'AC-XX-XX-XX-01' }).pass === true,
  'ein beglaubigter Absender kommt nicht durch — ein Riegel, der die eigene App mit abriegelt, ist schlimmer als das Loch');

const attestiert = [...eintraege].filter((t) => INBOX_SENDER_PROOF[t].kind === 'attested');
for (const t of attestiert) {
  halt(`4c ${t} ohne beglaubigten Absender zu`,
    admitInboxMessage(t).pass === false,
    `${t} verlangt einen beglaubigten Absender und kam trotzdem ohne durch`);
  halt(`4d ${t} mit beglaubigtem Absender offen`,
    admitInboxMessage(t, { senderDeviceId: 'AC-XX-XX-XX-01' }).pass === true,
    `${t} bleibt auch mit beglaubigtem Absender zu`);
}

// ── Abschnitt 4s: `server-attested` haengt an der Leitung, nicht am Absender ──
// 1859: Ein Rahmen, den der SERVER baut, hat keinen beglaubigten Absender — er
// hat die Beglaubigung des Servers fuer genau diese Verbindung. Die setzt allein
// `ws.onmessage` nach gerechnetem MAC; eine beglaubigte Absender-Kennung aus
// einem inneren Umschlag ersetzt sie nicht, sonst liesse ein Hausmitglied sich
// als Server ausgeben. Wieder zuerst am mitgegebenen Eintrag gemessen.
const serverProbe = { kind: 'server-attested', why: 'Pruefstand: ein Eintrag, der die Beglaubigung des Servers verlangt.', where: 'Pruefstand' };
halt('4e server-attested ohne Beglaubigung ist zu',
  admitByProof(serverProbe).pass === false
  && admitByProof(serverProbe, {}).pass === false
  && admitByProof(serverProbe, { serverFrame: false }).pass === false
  && admitByProof(serverProbe, { serverFrame: 'true' }).pass === false,
  'ein Eintrag, der die Beglaubigung des Servers verlangt, kam ohne durch — das ist genau der hineinrelayte Rahmen');
halt('4f server-attested mit beglaubigtem ABSENDER bleibt zu',
  admitByProof(serverProbe, { senderDeviceId: 'AC-XX-XX-XX-01' }).pass === false,
  'eine Absender-Kennung aus einem inneren Umschlag oeffnete, was nur der Server sagen darf');
halt('4g server-attested mit Beglaubigung offen',
  admitByProof(serverProbe, { serverFrame: true }).pass === true,
  'ein beglaubigter Server-Rahmen kommt nicht durch — der Riegel riegelte die eigene App ab');

const serverAttestiert = [...eintraege].filter((t) => INBOX_SENDER_PROOF[t].kind === 'server-attested');
for (const t of serverAttestiert) {
  halt(`4h ${t} ohne Beglaubigung zu`,
    admitInboxMessage(t).pass === false && admitInboxMessage(t, { senderDeviceId: 'AC-XX-XX-XX-01' }).pass === false,
    `${t} verlangt die Beglaubigung des Servers und kam ohne durch`);
  halt(`4i ${t} mit Beglaubigung offen`,
    admitInboxMessage(t, { serverFrame: true }).pass === true,
    `${t} bleibt auch als beglaubigter Server-Rahmen zu`);
}

// ── Abschnitt 5: `never` ist zu, egal wer sendet ────────────────────────────
// Manche Zweige sind durch keinen Nachweis richtig zu machen: ein Geraet loescht
// sich nie auf Zuruf von aussen (Aras, 1131q). Dafuer gibt es `never`, und der
// beste Absender der Welt oeffnet es nicht. Auch hier zuerst der mitgegebene
// Eintrag, aus demselben Grund wie oben.
const nieProbe = { kind: 'never', why: 'Pruefstand: ein Eintrag, der von der Leitung aus nie anlaufen darf.' };
halt('5a never ist zu, auch mit beglaubigtem Absender',
  admitByProof(nieProbe).pass === false
  && admitByProof(nieProbe, { senderDeviceId: 'AC-XX-XX-XX-01' }).pass === false,
  "ein Eintrag auf 'never' kam durch — dann ist die Art nur ein Etikett");

const nie = [...eintraege].filter((t) => INBOX_SENDER_PROOF[t].kind === 'never');
for (const t of nie) {
  halt(`5b ${t} ist zu`,
    admitInboxMessage(t, { senderDeviceId: 'AC-XX-XX-XX-01' }).pass === false,
    `${t} steht auf 'never' und kam mit beglaubigtem Absender trotzdem durch`);
}

// ── Abschnitt 6: Die offene Liste darf schrumpfen, nicht wachsen ────────────
// Der Stand beim Bau des Riegels (1301a). Wer einen Eintrag auf einen echten
// Nachweis hebt, streicht ihn hier; wer einen NEUEN Zweig als „noch offen"
// einreihen will, muss ihn hier eintragen — und genau das soll auffallen.
const OFFEN_BEIM_BAU = new Set([
  'account_deleted', 'account_fsk_synced', 'al_id_changed', 'auth_error', 'auth_ok',
  'child_action_request', 'child_action_response', 'child_calendar_sub_approved',
  'child_contact_approved', 'child_contact_revoked', 'child_contact_revoked_ack',
  'child_detached', 'child_fsk_upgraded', 'child_guardian_relay', 'child_link_consent',
  'child_link_consent_declined', 'child_link_consent_request', 'child_link_declined',
  'child_link_request', 'child_linked', 'child_profile_self_edit', 'child_profile_sync',
  'child_profile_updated', 'child_pull_contact_revokes', 'child_pull_guardian_settings',
  'child_settings_update', 'child_space_join_approved', 'child_unlinked',
  'cloud_device_mode_changed', 'contact_removed', 'contact_request', 'contact_reverse',
  'contact_share', 'device_add_anchor', 'device_add_anchor_ack', 'device_revoked',
  'device_suspended', 'guardian_audit_note', 'guardian_audit_rebind',
  'guardian_delivery_ack', 'join_request', 'nest_pair_anchor_ack', 'presence_update',
  'space_founder_gone', 'space_founder_transfer', 'space_grace_expired',
  'space_node_registered', 'space_node_revoked', 'space_sender_key_share',
  'space_sync_request', 'sym_pairing',
]);
const offenJetzt = [...eintraege].filter((t) => INBOX_SENDER_PROOF[t].kind === 'open');
const neuOffen = offenJetzt.filter((t) => !OFFEN_BEIM_BAU.has(t));
halt('6a kein neuer offener Eintrag', neuOffen.length === 0,
  `neu auf 'open' und nicht in der eingefrorenen Liste: ${neuOffen.join(', ')} — ein Zweig, der sich still als „noch offen" einreiht, ist genau das Tor, das dieser Lauf verhindern soll`);
halt('6b die Liste schrumpft ehrlich', offenJetzt.length <= OFFEN_BEIM_BAU.size,
  `${offenJetzt.length} offene Eintraege, beim Bau waren es ${OFFEN_BEIM_BAU.size}`);

// ── Abschnitt 7: Jede Entscheidung traegt ihren Grund ───────────────────────
// Ein Eintrag ohne Begruendung ist eine Behauptung, keine Entscheidung — und der
// Naechste kann ihn weder pruefen noch abraeumen.
const ARTEN = new Set(['none', 'branch-verifies', 'local-anchor', 'attested', 'server-attested', 'never', 'open']);
// `local-anchor` ist die schwaechere Schwester von `branch-verifies`: eine
// Pruefung gegen eine LOKALE Liste (eigene Verwalter, eigene Kinder, eigene
// Kontakte, eigener Hausstand). Sie beweist den Absender NICHT — sie nimmt ihm
// den frei gewaehlten Betreff. Eigene Art, damit der Unterschied in der Tabelle
// steht statt in jemandes Kopf; `where` verlangt der Lauf bei beiden.
const ohneGrund = [], ohneSchritt = [], ohneStelle = [], falscheArt = [];
for (const [t, e] of Object.entries(INBOX_SENDER_PROOF)) {
  if (!ARTEN.has(e.kind)) falscheArt.push(t);
  if (typeof e.why !== 'string' || e.why.trim().length < 20) ohneGrund.push(t);
  // Ein offener Eintrag darf auch auf ein ANDERES Deckblatt zeigen — dorthin,
  // wo der Riegel gebaut wird (etwa 1859a fuer die server-gebauten Rahmen).
  // Verlangt ist eine Schritt-Nummer, kein bestimmtes Deckblatt.
  if (e.kind === 'open' && !/^[0-9]{3,5}[a-z]{1,2}$/.test(String(e.step ?? ''))) ohneSchritt.push(t);
  if ((e.kind === 'branch-verifies' || e.kind === 'local-anchor' || e.kind === 'server-attested') && (typeof e.where !== 'string' || !e.where.trim())) ohneStelle.push(t);
}
halt('7a jede Art ist eine bekannte', falscheArt.length === 0, `unbekannte Nachweis-Art bei: ${falscheArt.join(', ')}`);
warnHalt('7b jeder Eintrag traegt seinen Grund', ohneGrund.length === 0, `ohne brauchbare Begruendung: ${ohneGrund.join(', ')}`);
warnHalt('7c jeder offene Eintrag nennt seinen Schritt', ohneSchritt.length === 0,
  `'open' ohne Schritt-Nummer: ${ohneSchritt.join(', ')} — ein offener Riegel ohne Abholer bleibt liegen`);
warnHalt('7d jede Selbstpruefung nennt ihre Stelle', ohneStelle.length === 0,
  `'branch-verifies'/'local-anchor'/'server-attested' ohne Angabe wo: ${ohneStelle.join(', ')} — sonst ist die Selbstpruefung eine Behauptung`);

console.log();
if (rot) {
  console.error(`✗ inbox-sender-proof: ${rot} Halt(e) gerissen: ${gefallen.join(', ')}`);
  process.exit(1);
}
// Die Schritte werden aus den Eintraegen GELESEN, nicht eingetippt: eine
// Aufzaehlung hier wuerde von allein falsch, sobald ein Eintrag weiterwandert.
const offeneSchritte = [...new Set(offenJetzt.map((t) => INBOX_SENDER_PROOF[t].step))].sort();
console.log(`✓ inbox-sender-proof: ${zweige.size} Zweige, ${eintraege.size} Eintraege, davon ${offenJetzt.length} noch offen (${offeneSchritte.join(', ') || 'keine'}).`);
