/**
 * 1301b — DIE WAHRHEIT ÜBER DAS EIGENE KONTO HOLT MAN, MAN LÄSST SIE SICH NICHT
 * SAGEN.
 *
 * DER BEFUND (gemessen, 1298 Schritt C). Vier Inbox-Zweige nahmen eine Aussage
 * über das eigene Konto aus dem Rumpf einer Nachricht, die jeder in den offenen
 * Relay-Raum `inbox:<Geräte-ID>` legen kann: „dein Konto ist gelöscht"
 * (`account_deleted`, `auth_error`), „deine Stufe ist jetzt N"
 * (`account_fsk_synced`), „du bist von deinen Verwaltern gelöst"
 * (`child_detached`). Eine rohe Verbindung ohne jede Anmeldung löschte damit ein
 * Konto unwiederbringlich (**S4**), hob die Stufe eines Kindes auf 18 (**R1**)
 * und löste es von seinen Verwaltern (**R2**).
 *
 * WARUM DIE NACHRICHT SELBST NICHT ZU RETTEN IST. Alle vier sind
 * SERVER-Nachrichten — der Server sagt seinem eigenen Gerät, was er über dessen
 * Konto weiß. Auf der Leitung ist das aber nicht zu belegen: die
 * Inbox-Verbindung trägt Server-Rahmen und relayte Fremd-Rahmen ununterscheidbar
 * nebeneinander, und eine beglaubigte Absender-Kennung gibt es für einen
 * Server-Rahmen gar nicht. „Kam über die Leitung" ist damit kein Nachweis,
 * sondern eine Behauptung (**S17**).
 *
 * DER WEG, DER DEN SERVER BEWEIST, liegt schon da und ist der zweite Kanal:
 * `GET /whoami/<Geräte-ID>` über HTTPS, mit Eigentümer-Nachweis in der Adresse
 * (`buildWhoamiUrl` — Signatur über `<id>whoami<ts>`, frisch innerhalb ±5 min).
 * TLS belegt, dass die Antwort vom Server kommt; die Signatur belegt dem Server,
 * dass wir fragen dürfen. Beides zusammen ist genau das, was der Rahmen auf der
 * Leitung nicht kann. Kein neuer Endpunkt, kein neues Paket (**P2**) — App.tsx
 * fragt beim Start ohnehin dieselbe Adresse.
 *
 * DIE BAUFORM IST NICHT NEU, SIE WIRD NUR AUSGEWEITET. `device_revoked` und
 * `device_suspended` machen das seit 685/1159 genau so: der Rahmen ist ein
 * REINER WECKRUF OHNE INHALT, und die Wahrheit holt und prüft das Gerät selbst
 * (`maybeCheckRevocation`, `maybeCheckSuspension`). Ein Angreifer kann damit
 * nichts erzwingen — er kann bestenfalls einen Abgleich auslösen, den das Gerät
 * ohnehin regelmäßig macht.
 *
 * ABWESENHEIT UND UNSICHERHEIT ÄNDERN NIE ETWAS (**S10**). Netz weg, Server
 * schweigt, Antwort unlesbar, 404 → `unbekannt`, und jeder Aufrufer lässt es
 * dann beim bestehenden Zustand. Das ist dieselbe harte Bedingung wie in
 * `device-revocation.ts`: ein ausgefallener, leerer oder übernommener Server darf
 * nichts erzwingen — und ein Angreifer, der den zweiten Kanal stört, erreicht
 * damit nur, dass gar nichts passiert.
 *
 * WAS DAS NICHT IST: ein Schutz gegen einen übernommenen Server (**S9**). Wer
 * den Server hat, kann `/whoami` beantworten, wie er will. Dagegen schützen wir
 * woanders — hier geht es allein darum, dass ein FREMDER ohne jede Anmeldung
 * nicht mehr für den Server sprechen kann.
 */

import { buildWhoamiUrl, type UserIdentity } from "@/app/auth/identity";

export type AccountTruth =
  /** Der Server führt dieses Konto als gelöscht (410, Grabstein). */
  | { status: 'deleted' }
  /**
   * Der Server antwortet: Konto lebt, kontoweite Stufe ist `fsk`.
   *
   * `alId` steht nur dabei, wenn der Eigentümer-Nachweis in der Adresse
   * aufgegangen ist — der Server gibt die eigene AL-ID seit 1245 nur noch gegen
   * Signatur heraus. Fehlt sie (Signieren fehlgeschlagen, etwa ein abgebrochener
   * Touch), bleibt sie `undefined`, und der Aufrufer lässt den bestehenden Wert
   * stehen, statt einen unbelegten zu schreiben.
   */
  | { status: 'ok'; fsk: number; alId?: string }
  /** Nichts Verlässliches erfahren — der Aufrufer lässt alles, wie es ist. */
  | { status: 'unknown' };

/**
 * Fragt den Server nach dem eigenen Konto — mit Eigentümer-Nachweis.
 *
 * Wirft nie. Jeder Fehlschlag ist `unknown`, nie `deleted`: eine Löschung auf
 * ein Netz-Problem hin wäre genau die Waffe, die es hier nicht geben soll.
 */
export async function askAccountTruth(identity: UserIdentity): Promise<AccountTruth> {
  try {
    const url = await buildWhoamiUrl(identity);
    const r = await fetch(url);
    if (r.status === 410) return { status: 'deleted' };
    if (!r.ok) return { status: 'unknown' };
    const data = await r.json();
    const fsk = (data as { fsk_stufe?: unknown })?.fsk_stufe;
    if (typeof fsk !== 'number' || ![0, 6, 12, 16, 18].includes(fsk)) return { status: 'unknown' };
    const alId = (data as { al_id?: unknown })?.al_id;
    return { status: 'ok', fsk, ...(typeof alId === 'string' && alId ? { alId } : {}) };
  } catch {
    return { status: 'unknown' };
  }
}

/**
 * 1276: Steht dieses Kind beim Server noch unter mir? — für den Verwalter, dem
 * `child_detached` gemeldet wird.
 *
 * Gefragt wird nach dem EIGENEN Konto, mit Eigentümer-Nachweis
 * (`buildWhoamiUrl`), und gelesen wird `linked_children`. Bis 1276 fragte der
 * Verwalter nach der Stufe des KINDES, ohne Nachweis — die Stufe hinter einer
 * öffentlichen Kennung ist aber genau die Auskunft, die einem Fremden sagt, ob
 * dort ein Kind steht (**R4**), und sie kommt darum nur noch an den Eigentümer.
 * Für ein fremdes Konto kann der Verwalter keinen Nachweis führen, und im
 * Moment der Meldung ist er auch gar nicht mehr Verwalter: der Server hat die
 * Verwalter-Plätze schon geräumt.
 *
 * Was das belegt: dass die Verknüpfung beim Server weg ist — nicht, warum.
 * Mehr braucht der Verwalter nicht: das Profil vom Gerät zu nehmen ist nach
 * jedem Ende der Verknüpfung richtig. Darum sagt der Hinweis danach auch nur
 * das (**P16**).
 *
 * `true`  → steht noch in der Liste (die Meldung stimmt nicht),
 * `false` → steht nicht mehr darin (die Verknüpfung ist beendet),
 * `null`  → nichts Verlässliches erfahren: Netz, Server-Fehler, oder die
 *           Antwort kam ohne Nachweis zurück (dann fehlt die Liste ganz). Der
 *           Aufrufer lässt alles, wie es ist (**S10**).
 */
export async function askChildStillLinked(identity: UserIdentity, childId: string): Promise<boolean | null> {
  try {
    if (!childId) return null;
    const r = await fetch(await buildWhoamiUrl(identity));
    if (!r.ok) return null;
    const list = ((await r.json()) as { linked_children?: unknown })?.linked_children;
    if (!Array.isArray(list)) return null;
    return list.some(c => (c as { child_id?: unknown })?.child_id === childId);
  } catch {
    return null;
  }
}
