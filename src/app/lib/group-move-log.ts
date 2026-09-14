/**
 * Das Umzugs-Buch einer Gruppe (Aufgabe 1414).
 *
 * Eine Bestandsgruppe (`group-…`, `fg-…`) trägt keinen Gründer-Anker und kann
 * keinen nachrüsten — ihre Kennung MUSS sich dafür ändern (`room-id.ts`,
 * `group-founder-binding.ts`). An dieser Kennung hängt aber alles: Verlauf,
 * Momente, Pinnwand, Kosten, Budget, Stundenplan, Bereiche. Der Umzug ist
 * darum kein einzelner Schreibvorgang, sondern eine Kette — und eine Kette,
 * die mittendrin abbricht (App weg, Reload, Speicher voll), hinterlässt genau
 * den einen Zustand, den es nicht geben darf: halb umgezogen.
 *
 * Hier liegt darum ZUERST die Absicht, und erst danach wird geschoben:
 *
 *   {"group-abc…": { "to": "group-g…", "startedAt": …, "doneAt": … }}
 *
 * Solange `doneAt` fehlt, ist der Umzug offen — der nächste App-Start nimmt ihn
 * an derselben Stelle wieder auf (jeder Schritt ist „alles mit der alten
 * Kennung auf die neue", also wiederholbar). Mit `doneAt` bleibt der Eintrag
 * als **Wegweiser** stehen: die alte Kennung ist verbraucht und darf nie wieder
 * eine Gruppe werden. Ohne diesen Wegweiser käme sie zurück — ein spätes Paket
 * eines Mitglieds, das den Umzug noch nicht kennt, legt beim Empfänger sonst
 * genau die ungebundene Gruppe neu an, die wir gerade abgeschafft haben.
 *
 * ZWEI STUFEN, NICHT EINE (Befund des Testers, 1414s). `doneAt` sagt nur, dass
 * der Bestand HIER umgezogen ist. Die Mitglieder erfahren davon aber erst durch
 * die Einladung, und die geht danach über die Leitung — mit einem Fenster
 * dazwischen, in dem die App weg sein kann und der Speicher voll. Ohne eine
 * zweite Stufe wäre dieses Fenster endgültig: der nächste Start sieht einen
 * abgehakten Umzug und schweigt, die Gründerin schreibt in der neuen Gruppe und
 * alle anderen sitzen in der alten (**P5**). Darum steht `announcedAt` daneben —
 * gesetzt erst, wenn die Ankündigung wirklich draußen ist (zugestellt oder
 * verlässlich in der Outbox). Fehlt es, holt der nächste Start sie nach
 * (**P16**: was nicht abgelegt wurde, gilt als nicht geschehen).
 *
 * Bewusst OHNE Importe: sowohl die unterste Speicher-Schicht
 * (`menschen-group-members.ts`) als auch der Umzug selbst (`group-move.ts`)
 * fragen hier nach. Ein Import in die eine Richtung wäre ein Ring, und der
 * schlägt nicht als Fehler auf, sondern als leerer Wert zur Ladezeit.
 *
 * Rein lokal, pro Gerät. Der Wegweiser reist NICHT über den Draht: was ein
 * anderes Gerät über meine Kennungen behauptet, entscheidet hier nichts
 * (**S13**, **S17**). Jedes Gerät zieht seinen eigenen Bestand um und schreibt
 * sich seinen eigenen Wegweiser (der Auslöser dafür steht in `group-move.ts`).
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
const MOVE_KEY = localKey("aregoland_group_moves", {
  stays: "device",
  why: "Umzugs-Buch: jedes Gerät zieht seinen eigenen Bestand um und schreibt seinen eigenen Wegweiser.",
});

export interface GroupMoveRecord {
  /** Die neue, an die Gründerin gebundene Kennung. */
  to: string;
  /** Beginn des Umzugs (ms) — nur zum Lesen im Fehlerfall. */
  startedAt: number;
  /** Gesetzt, sobald die Kette durch ist. Fehlt = offener Umzug. */
  doneAt?: number;
  /**
   * Gesetzt, sobald die Mitglieder von dem Umzug erfahren HABEN. Fehlt bei einem
   * abgehakten Umzug (`doneAt`), ist die Ankündigung noch nachzuholen.
   *
   * Wer nachholt, entscheidet nicht dieses Buch: hier steht nur, dass es noch
   * offen ist. Ob ICH derjenige bin, der ankündigen darf, hängt an meiner Rolle
   * in der neuen Gruppe und wird dort nachgeschlagen
   * (`pendingGroupMoveAnnouncements` in `group-move.ts`) — ein Mitglied, das
   * einem fremden Umzug nur gefolgt ist, kündigt nichts an.
   */
  announcedAt?: number;
}

/**
 * Das rohe Buch, oder `null`, wenn es leer ist. Der billige Ausgang ist wichtig:
 * die drei Riegel gegen die Wiederkehr hängen an jeder Chat-Karte und jeder
 * Mitglieder-Änderung, und bei den allermeisten Menschen ist hier nie ein Umzug
 * passiert — dann darf die Frage nicht jedes Mal eine JSON-Analyse kosten.
 */
function rawLog(): string | null {
  try {
    const raw = localStorage.getItem(MOVE_KEY);
    return !raw || raw === "{}" ? null : raw;
  } catch {
    return null;
  }
}

function readAll(): Record<string, GroupMoveRecord> {
  const rawText = rawLog();
  if (!rawText) return {};
  try {
    const raw = JSON.parse(rawText) as Record<string, GroupMoveRecord>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Record<string, GroupMoveRecord> = {};
    for (const [from, rec] of Object.entries(raw)) {
      // Schrott zählt als „kein Eintrag": ein halb gelesener Wegweiser, der auf
      // eine leere Kennung zeigt, würde sonst eine Gruppe ins Nichts umleiten.
      if (!from || !rec || typeof rec.to !== "string" || !rec.to || rec.to === from) continue;
      out[from] = {
        to: rec.to,
        startedAt: typeof rec.startedAt === "number" && Number.isFinite(rec.startedAt) ? rec.startedAt : 0,
        doneAt: typeof rec.doneAt === "number" && Number.isFinite(rec.doneAt) ? rec.doneAt : undefined,
        // Schrott zählt hier als „noch nicht angekündigt": einmal zu viel
        // ankündigen ist beim Empfänger folgenlos (dieselbe Einladung, dieselbe
        // Kennung), einmal zu wenig ist der gespaltene Zustand.
        announcedAt: typeof rec.announcedAt === "number" && Number.isFinite(rec.announcedAt) ? rec.announcedAt : undefined,
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, GroupMoveRecord>): void {
  writeLocal(MOVE_KEY, JSON.stringify(map));
}

/**
 * Die Absicht festhalten, BEVOR irgendetwas geschoben wird. Ein schon
 * vorhandener Eintrag bleibt stehen — sonst bekäme ein zweiter Anlauf ein
 * anderes Ziel als der erste, und der halb umgezogene Bestand läge danach auf
 * zwei Kennungen. Liefert das gültige Ziel (also ggf. das des ersten Anlaufs).
 */
export function beginGroupMove(from: string, to: string): string {
  if (!from || !to || from === to) return "";
  const all = readAll();
  const known = all[from];
  if (known) return known.to;
  all[from] = { to, startedAt: Date.now() };
  writeAll(all);
  return to;
}

/** Die Kette ist durch — der Eintrag bleibt als Wegweiser stehen. */
export function finishGroupMove(from: string): void {
  const all = readAll();
  const rec = all[from];
  if (!rec || rec.doneAt) return;
  all[from] = { ...rec, doneAt: Date.now() };
  writeAll(all);
}

/**
 * Die Ankündigung ist wirklich raus — der Umzug ist damit auch nach außen
 * abgeschlossen. NUR aufrufen, wenn jeder Empfänger sie entweder bekommen hat
 * oder sie verlässlich in seiner Outbox liegt; ein „abgeschickt, glaube ich"
 * ist hier dasselbe wie ein stiller Verlust (**P16**).
 */
export function finishGroupMoveAnnounce(from: string): void {
  const all = readAll();
  const rec = all[from];
  if (!rec || rec.announcedAt) return;
  all[from] = { ...rec, announcedAt: Date.now() };
  writeAll(all);
}

/**
 * Umzüge, die HIER durch sind, von denen die Mitglieder aber noch nichts wissen
 * — die Nachhol-Liste für den nächsten Start. Ein noch offener Umzug (`doneAt`
 * fehlt) steht bewusst NICHT darin: erst muss der Bestand am Ziel liegen, dann
 * wird eingeladen. Um den kümmert sich {@link openGroupMoves}.
 */
export function unannouncedGroupMoves(): Array<{ from: string; to: string }> {
  if (!rawLog()) return [];
  return Object.entries(readAll())
    .filter(([, rec]) => rec.doneAt && !rec.announcedAt)
    .map(([from, rec]) => ({ from, to: rec.to }));
}

/** Wohin ist diese Kennung umgezogen? Leer, wenn sie nie umgezogen ist. */
export function groupMovedTo(from: string): string {
  if (!rawLog()) return "";
  return readAll()[from]?.to ?? "";
}

/** Ist diese Kennung verbraucht (umgezogen oder gerade dabei)? */
export function isMovedAwayGroupId(id: string): boolean {
  if (!id || !rawLog()) return false;
  return !!readAll()[id];
}

/** Umzüge, die begonnen und nicht fertig geworden sind (Wiederaufnahme). */
export function openGroupMoves(): Array<{ from: string; to: string }> {
  return Object.entries(readAll())
    .filter(([, rec]) => !rec.doneAt)
    .map(([from, rec]) => ({ from, to: rec.to }));
}

/** Alle Wegweiser (auch die fertigen) — für Prüfläufe und die Oberfläche. */
export function allGroupMoves(): Array<{ from: string; to: string; done: boolean; announced: boolean }> {
  return Object.entries(readAll()).map(([from, rec]) => ({
    from, to: rec.to, done: !!rec.doneAt, announced: !!rec.announcedAt,
  }));
}
