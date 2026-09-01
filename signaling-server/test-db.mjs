// Test-Helfer: Ablage-Pfad fuer einen Smoke — EIGEN je Lauf, nicht fest.
//
// Anlass 1558b: Zwei Gate-Laeufe gleichzeitig auf einer Maschine zerstoeren sich
// gegenseitig. Jeder Smoke legte seine SQLite-Datenbank unter einem FESTEN
// absoluten Pfad ab (`/tmp/aregoland-<name>-smoke.db`, 131 Stueck). Innerhalb
// EINES Laufs war das eindeutig — jeder Smoke hatte seinen eigenen Namen. Ueber
// zwei Laeufe hinweg war es dieselbe Datei: derselbe Name, dieselbe Maschine,
// dasselbe /tmp. Und die Namen haengen am Testfile, nicht am Arbeitsordner, also
// half auch der eigene Worktree je Deckblatt nichts.
//
// Was dabei passiert, ist nicht "manchmal ein Fehler", sondern Zerstoerung:
// jeder Smoke loescht seine Datenbank beim START und noch einmal im `finally`.
// Der Nachbar-Lauf raeumt also mitten im Betrieb die Datei weg, unter der der
// erste noch schreibt — oder beide schreiben hinein und die Zeilen des einen
// stehen dem anderen im Weg.
//
// GEMESSEN (01.09.2026, nicht geschaetzt), je zwei gleichzeitige Laeufe
// desselben Smokes aus zwei Pfaden, gegen den Stand VOR dieser Datei:
//   antrag-kennung  10 von 10 Paaren rot (20 von 20 Einzellaeufen rot)
//   al-id-profile    5 von  5 Paaren rot
//   device-suspend   5 von  5 Paaren rot
//   directory-optin  0 von  5 Paaren rot  (haelt zufaellig, s.u.)
// Allein gefahren war jeder davon gruen. Die Fehlerbilder sind genau die aus dem
// Befund: `15l … (undefined)` (die Zeile war weg) und
// `SqliteError: UNIQUE constraint failed: al_id_registry.device_id` (die Zeile
// war doppelt). Beides zeigt auf den Code und meint den Nachbarn.
//
// Dass ein Smoke es UEBERSTEHT, ist kein Gegenbeweis, sondern Zufall: er haengt
// davon ab, ob die beiden Laeufe sich zeitlich ueberhaupt an derselben Zeile
// treffen. Darum wird hier nicht nach betroffenen Smokes sortiert — der
// gemeinsame Pfad faellt fuer alle weg.
//
// Also gilt ab hier dasselbe wie beim Horch-Port (test-port.mjs):
//
//     import { smokeDbPath } from './test-db.mjs';
//     const TEST_DB = smokeDbPath('antrag-kennung-smoke.db');
//
// Was diese Stelle zusichert:
//   * Der Pfad liegt in einem Ordner, den NUR dieser Prozess benutzt:
//     `/tmp/aregoland-smoke-p<pid>/`. Zwei gleichzeitige Laeufe koennen sich
//     nicht mehr treffen — nicht, weil sie es lassen, sondern weil sie
//     verschiedene Ordner haben (S12: Schutz wird unmoeglich gemacht).
//   * Kindprozesse desselben Laufs teilen ihn weiter: die Smokes reichen den
//     Pfad ueber `process.env.DB_PATH` an den gestarteten `server.js` durch, und
//     der erbt ihn. Der zweite Server aus `antrag-kennung` (Punkt 15k) sieht
//     also weiter DIESELBE Datenbank wie sein Smoke — genau das ist dort der
//     Zweck.
//   * Der Name innerhalb des Ordners ist der alte, nur ohne das `aregoland-`
//     davor. Die Namen waren schon vorher untereinander eindeutig; damit bleibt
//     die Eindeutigkeit ohne neue Regel erhalten.
//   * Reste toter Laeufe werden aufgeraeumt (s.u.) — /tmp ist auf dem Bau-Server
//     ein tmpfs, also Arbeitsspeicher (Anlass 1481).
//
// Der Ordner wird beim ersten Aufruf angelegt, nicht beim Import: ein Smoke, der
// die Datei nur wegen einer Konstanten liest, soll nichts anlegen.
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/** Elternverzeichnis. Bleibt /tmp — die Platz-Wache des Gates bewacht genau das. */
const SMOKE_TMP_PARENT = '/tmp';
/** Vorsilbe der Lauf-Ordner. Das Aufraeumen unten haengt daran. */
const SMOKE_RUN_PREFIX = 'aregoland-smoke-p';

const RUN_DIR = join(SMOKE_TMP_PARENT, `${SMOKE_RUN_PREFIX}${process.pid}`);

/**
 * Reste von Laeufen wegraeumen, die es nicht mehr gibt.
 *
 * WARUM UEBERHAUPT: Mit festen Namen war der Muell von selbst begrenzt — der
 * naechste Lauf ueberschrieb dieselbe Datei. Eigene Ordner je Lauf haben diese
 * Bremse nicht: wird ein Lauf hart abgeschossen (Gate-Zeitgrenze, SIGKILL,
 * `pkill -f smoke.mjs`), laeuft sein `finally` nicht und der Ordner bleibt in
 * einem tmpfs liegen. Ohne Aufraeumen tauschte diese Datei einen Flackerfehler
 * gegen ein volles /tmp — also gegen genau den Ausfall aus 1461/1481.
 *
 * WORAN "es gibt ihn nicht mehr" ERKANNT WIRD: an der Prozess-Nummer im Namen,
 * nicht am Alter. `process.kill(pid, 0)` sendet kein Signal, es fragt nur nach.
 * Damit kann dieses Aufraeumen einen LEBENDEN Nachbarn nicht treffen — und das
 * ist der Punkt, an dem es gefaehrlich waere: ein Aufraeumen nach Alter wuerde
 * genau den langen Lauf abraeumen, der noch arbeitet, und der Nachbar saehe
 * wieder eine Meldung ueber seinen Code (Fehlerbild wie oben).
 *
 * Ein EPERM heisst: den Prozess gibt es, er gehoert nur jemand anderem — dann
 * bleibt der Ordner stehen. Wird eine Prozess-Nummer nach einem Neustart neu
 * vergeben, bleibt hoechstens ein toter Ordner laenger liegen; der naechste
 * Durchgang holt ihn. Der Fehler geht also immer in die harmlose Richtung.
 *
 * Bleibt ein Fenster von Mikrosekunden: zwischen "ist tot" und dem Loeschen
 * koennte die Nummer neu vergeben werden. Dafuer muesste sie ueberrollen —
 * `/proc/sys/kernel/pid_max` steht hier auf 4194304, und die laufenden Nummern
 * liegen bei ~460000 (nachgesehen 01.09.2026). Also erst nach Millionen weiterer
 * Prozesse, nicht innerhalb eines Gate-Laufs. Steht hier, damit der naechste
 * Leser es nicht neu herleiten muss: auf einer Maschine mit kleinem pid_max
 * waere das anders zu bewerten.
 *
 * Fehler beim Lesen oder Loeschen werden verschluckt: das hier ist Hausputz und
 * darf keinen Smoke rot machen, der sonst gruen waere.
 */
function sweepDeadRuns() {
  let eintraege;
  try {
    eintraege = readdirSync(SMOKE_TMP_PARENT);
  } catch {
    return;
  }
  for (const eintrag of eintraege) {
    if (!eintrag.startsWith(SMOKE_RUN_PREFIX)) continue;
    const rest = eintrag.slice(SMOKE_RUN_PREFIX.length);
    if (!/^[0-9]+$/.test(rest)) continue;
    const pid = Number(rest);
    if (pid === process.pid) continue;
    let lebt = true;
    try {
      process.kill(pid, 0);
    } catch (err) {
      lebt = err?.code === 'EPERM';
    }
    if (lebt) continue;
    try {
      rmSync(join(SMOKE_TMP_PARENT, eintrag), { recursive: true, force: true });
    } catch { /* Hausputz darf nichts umbringen */ }
  }
}

let vorbereitet = false;
function ensureRunDir() {
  if (vorbereitet) return RUN_DIR;
  sweepDeadRuns();
  mkdirSync(RUN_DIR, { recursive: true });
  vorbereitet = true;
  return RUN_DIR;
}

/**
 * Ablage-Pfad fuer diesen Lauf. `name` ist der Datei- oder Ordnername, den der
 * Smoke haben will (`'antrag-kennung-smoke.db'`, `'daemon-smoke-data'`) — ohne
 * Verzeichnis. Die Nebendateien von SQLite (`-wal`, `-shm`) entstehen daneben
 * und werden vom Lauf-Ordner miterfasst.
 *
 * Das ist die EINZIGE Ausgabe hier, und das mit Absicht: wer ein ganzes
 * Verzeichnis braucht, holt sich damit einen Pfad und legt es selbst an (so
 * machen es die drei Daemon-Smokes, die ohnehin `rmSync`+`mkdirSync` rufen).
 * Eine zweite Funktion "gib mir den Lauf-Ordner" waere nur eine zweite Art,
 * dasselbe zu sagen.
 */
export function smokeDbPath(name) {
  if (typeof name !== 'string' || !name || name.includes('/')) {
    throw new Error(`smokeDbPath: '${name}' ist kein einfacher Name ohne Verzeichnis.`);
  }
  return join(ensureRunDir(), name);
}
