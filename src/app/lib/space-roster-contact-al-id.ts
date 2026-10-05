/**
 * Die AL-ID eines Kontakts aus dem Haus-Roster nachtragen (1246).
 *
 * 2943 (E LOW 13): SEIT 2943 NUR NOCH ERSTER HAND — ein Roster-Eintrag füllt
 * eine Lücke nur, wenn er vom authentifizierten Absender über sich selbst kommt
 * (`opts.authenticatedSender`). Heartbeat-Roster und gespeicherte Häuser sind
 * zweiter Hand und füllen nichts mehr; die Entscheidungen unten beschreiben den
 * Stand von 1246.
 *
 * ANLASS: 1187f ([[4.98]]) hat der AL-ID eines Kontakts einen Nachzieh-Weg
 * gegeben — sie reist im geteilten Profil mit und füllt sich beim nächsten
 * (Wieder-)Verbinden nach. Der Weg hat aber eine Wartezeit: er hängt daran,
 * dass die GEGENSEITE ihre App aktualisiert und sich einmal verbindet, denn sie
 * ist der Absender.
 *
 * Für einen Kontakt, mit dem man ohnehin ein Haus teilt, ist diese Wartezeit
 * unnötig: seine AL-ID liegt dann längst auf dem Gerät. Sie reist seit [[6.88]]
 * im Haus-Roster mit (`SpaceMember.alId`), und der Roster kommt bei jedem
 * Voll-Sync herein — ohne Zutun der Gegenseite und ohne dass dort etwas neu sein
 * muss. Dieses Modul trägt sie von dort in den Kontakt-Eintrag nach.
 *
 * ÜBERTRAGEN wird hier NICHTS. Der Wert liegt schon da; es geht allein ums
 * Übernehmen. Kein neuer Kanal, kein neues Feld auf der Leitung, kein
 * Server-Nachschlag — „welche AL-ID hat diese Geräte-ID?" bleibt die Frage, die
 * es nicht gibt (S2, dieselbe Grenze wie in 4.98 und 6.88).
 *
 * NACHTRAGEN, NICHT SUCHEN: Der offensichtliche Weg wäre, die Anzeige-Kaskade
 * (`resolveKnownSenderName`) um „schau in allen Häusern nach" zu erweitern. Das
 * wäre ein Voll-Durchlauf über alle Häuser PRO GERENDERTER ZEILE — die Kaskade
 * läuft in Render-Schleifen (Nachrichtenlisten, Mitgliederlisten). Stattdessen
 * läuft die Übernahme einmal, wenn ein Roster ankommt; danach liegt die Kennung
 * im Kontakt und die Kaskade findet sie dort, wo sie ohnehin schon sucht.
 *
 * ── Entscheidung 1: Roster und Kontakt führen VERSCHIEDENE Kennungen ─────────
 *
 * Dann bleibt der Kontakt-Eintrag stehen. Die Roster-Kennung füllt nur eine
 * LÜCKE, sie löst nie eine bekannte ab.
 *
 * Grund ist die Herkunft, nicht das Alter. Was im Kontakt steht, kam
 * ERSTER HAND von der Person selbst: aus dem Koppel-Payload oder aus ihrem
 * geteilten Profil, beides über die authentifizierte 1:1-Leitung, deren Absender
 * seit 1187f geprüft wird (S17). Was im Roster steht, ist ZWEITER HAND: der
 * Gründer trägt die Kennungen aller Mitglieder in seinem Heartbeat-Roster
 * weiter, und der Eintrag ist nicht signiert — 6.88 sagt das ausdrücklich
 * („Vertrauen: Anzeige, kein Recht"). Eine schwächere Quelle darf eine stärkere
 * nicht verdrängen; sonst könnte der Gründer eines gemeinsamen Hauses einem
 * meiner Kontakte app-weit eine fremde Kennung anhängen — genau die Verwechslung
 * von Menschen, gegen die 4.98 den Absender-Riegel gebaut hat.
 *
 * Dazu kommt: es gäbe gar nichts, womit man schlichten könnte. `StoredContact`
 * hat für die AL-ID keinen eigenen Zeit-Anker, der `alIdAt` des Rosters steht
 * also allein da. Genau das drückt der Aufruf unten aus — `fresher: false` heißt
 * hier nicht „ist älter", sondern „lässt sich nicht als neuer zeigen".
 *
 * Eine GEÄNDERTE Kennung (Wunsch-ID, Zwangstausch [[2.1.19]]) bleibt damit Sache
 * des 1:1-Wegs, der seinen Frische-Anker hat. Verloren geht dadurch nichts, was
 * vorher da war: ohne dieses Modul bliebe der Kontakt-Eintrag ebenfalls stehen.
 *
 * Die Regel selbst ist bewusst KEINE zweite: sie ist derselbe
 * {@link acceptSharedAlId} aus 1187f, nur mit `fresher: false`. Zwei
 * Formulierungen derselben Sache laufen irgendwann auseinander.
 *
 * ── Entscheidung 2: der Bestand auf dem Gerät (S15) ──────────────────────────
 *
 * Er wird mit ausgewertet — {@link adoptStoredRosterAlIdsIntoContacts} läuft bei
 * jedem App-Start über die gespeicherten Häuser.
 *
 * Ohne das verfehlte die Änderung ihren Zweck. Wer heute Häuser hat, hat die
 * Kennungen seiner Mitglieder längst im Speicher liegen. Erst auf den nächsten
 * Roster zu warten hieße: bis zum nächsten Heartbeat des Gründers (6 h, bei
 * offline mehr) — also wieder eine Wartezeit, und genau die soll weg.
 *
 * Bewusst OHNE Erledigt-Marker, also bei jedem Start. Der Durchlauf ist
 * selbst-begrenzend: weil er nur Lücken füllt, findet er nach dem ersten Mal
 * nichts mehr zu tun und schreibt nichts. Dafür erwischt er auch einen Kontakt,
 * der SPÄTER ohne Kennung dazukommt, aus einem Roster, der schon dalag — ein
 * einmaliger Marker hätte den für immer verpasst.
 */

import { loadContacts, updateContactAlId } from "@/app/auth/contacts";
import { acceptSharedAlId } from "@/app/lib/profile-share-guard";
import type { SpaceMember } from "@/app/lib/spaces-domain";

/** So viel von einem Roster-Eintrag, wie hier gebraucht wird. */
export type RosterAlIdEntry = Pick<SpaceMember, "deviceId"> & { alId?: unknown };

/**
 * Trägt die Kennungen aus einem angekommenen Roster in die Kontakte nach.
 *
 * Berührt NUR Geräte-IDs, die schon ein Kontakt sind — es wird nie ein Kontakt
 * angelegt, und über Nicht-Kontakte wird nichts gemerkt. Ein Haus ist kein
 * Verzeichnis.
 *
 * Gibt die Geräte-IDs zurück, bei denen wirklich etwas geschrieben wurde
 * (für Tests und Diagnose; die Aufrufstellen ignorieren den Wert).
 */
export function adoptRosterAlIdsIntoContacts(
  members: ReadonlyArray<RosterAlIdEntry | null | undefined> | null | undefined,
  opts: { authenticatedSender?: string } = {},
): string[] {
  if (!members?.length) return [];
  // 2943 (E LOW 13): SECOND-HAND IS NO LONGER ENOUGH. Even as a gap-filler, an
  // unsigned roster entry let the founder of a shared house pin an AL-ID of
  // his choice onto one of my contacts app-wide (Entscheidung 1 only kept him
  // from REPLACING one). There is no attested per-member AL-ID in the roster
  // (6.88: "Anzeige, kein Recht"), so only an entry that comes from the
  // libsignal-authenticated sender ABOUT HIMSELF fills a gap — first hand, the
  // same standard as the 1:1 profile path (4.98). Calls without
  // `authenticatedSender` (heartbeat roster, stored houses) fill nothing; the
  // contact's own profile share (1187f) brings the id instead.
  const sender = opts.authenticatedSender;
  if (!sender) return [];
  members = members.filter((m) => m?.deviceId === sender);
  if (!members.length) return [];
  // Die Kontakte EINMAL lesen. `loadContacts()` parst den Speicher und heilt
  // Altnamen; pro Mitglied neu zu lesen wäre bei einem großen Haus der teure
  // Durchlauf, den dieses Modul gerade vermeiden soll.
  const known = new Map<string, string>();
  for (const c of loadContacts()) known.set(c.deviceId, c.alId?.trim() || "");
  if (!known.size) return [];

  const changed: string[] = [];
  for (const m of members) {
    const deviceId = m?.deviceId;
    if (!deviceId) continue;
    const current = known.get(deviceId);
    if (current === undefined) continue; // kein Kontakt — nichts zu tun
    // Form-Prüfung und Lücken-Regel in einem: siehe Entscheidung 1 oben.
    const take = acceptSharedAlId({ incoming: m?.alId, known: current, fresher: false });
    if (!take || !updateContactAlId(deviceId, take)) continue;
    // Innerhalb DIESES Durchlaufs mitführen: steht derselbe Mensch in zwei
    // Häusern mit verschiedenen Kennungen, gewinnt der erste Treffer — die
    // zweite trifft dann auf „schon bekannt" und prallt an derselben Regel ab
    // wie jede spätere.
    known.set(deviceId, take);
    changed.push(deviceId);
  }

  // `updateContactAlId` meldet die Änderung schon an die Kontakt-Listen
  // (`aregoland-contacts-changed`). Ein offenes Kontakt-Detail hängt aber am
  // Profil-Ereignis (es liest den Kontakt beim Öffnen einmal) — dieselbe Zeile
  // wie im 1:1-Weg, sonst zieht die offene Karte erst beim nächsten Öffnen nach.
  for (const deviceId of changed) {
    window.dispatchEvent(new CustomEvent("aregoland-shared-profile-updated", { detail: { deviceId } }));
  }
  return changed;
}

/**
 * Einmal über die schon gespeicherten Häuser (S15, Entscheidung 2 oben) — seit
 * 2943 ohne Wirkung, siehe unten.
 */
export function adoptStoredRosterAlIdsIntoContacts(): string[] {
  // 2943 (E LOW 13): the stored roster is second hand only — see
  // adoptRosterAlIdsIntoContacts. Kept as an export (App.tsx calls it at
  // start) but fills nothing any more.
  return [];
}
