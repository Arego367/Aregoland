/**
 * 1301d — DER STAND EINES HAUSES KOMMT VOM SERVER, NICHT AUS DEM RAHMEN.
 *
 * Die Schwester von `account-truth.ts` (1301b), für dieselbe Frage eine Ebene
 * weiter: Drei Inbox-Zweige nahmen eine Aussage über ein HAUS aus dem Rumpf
 * einer Nachricht, die jeder in den offenen Relay-Raum `inbox:<Geräte-ID>`
 * legen kann — „die Frist dieses Hauses ist abgelaufen", „der Gründer ist weg,
 * die Standzeit endet am …".
 *
 * DER SCHWERSTE davon ist `space_grace_expired`: er löscht das Haus lokal UND
 * schreibt es in `aregoland_deleted_spaces`. An diesem Grabstein prallt jeder
 * künftige `space_sync` ab — der Mensch ist damit dauerhaft aus einem Haus
 * draußen, bis er von Hand neu beitritt. Auf einen Rahmen hin, den ein Fremder
 * schickt.
 *
 * DER WEG, DER DEN SERVER BEWEIST, liegt schon da: `GET
 * /spaces/<id>/subscription` über HTTPS, mit dem Sitzungs-Token im Kopf. TLS
 * belegt, dass die Antwort vom Server kommt; das Token belegt dem Server, wer
 * fragt. Kein neuer Endpunkt (**P2**) — der Haus-Bildschirm holt dieselbe Zeile
 * bei jedem Öffnen (`fetchSpaceSubscription`).
 *
 * WARUM EINE EIGENE FUNKTION UND NICHT `fetchSpaceSubscription`: die wirft alles
 * in denselben Topf — sie gibt `null` für „gibt es nicht", für „kein Token" und
 * für „Netz weg". Für eine ANZEIGE ist das richtig; für eine LÖSCHUNG wäre es
 * die Waffe, die es hier nicht geben soll. Hier werden die Fälle getrennt.
 *
 * DIE 404 IST ABSICHTLICH ZWEIDEUTIG, und das ist der Grund für die Vorsicht
 * unten. Der Server antwortet seit 1273 auf „gehört nicht dazu" und „gibt es
 * nicht" mit demselben 404 — wer probiert, lernt aus der Antwort nichts über das
 * Haus. Für uns heißt ein 404 darum nur: **beim Server habe ich in diesem Haus
 * keinen Stand mehr.** Das deckt die echte Löschung ab (`deleteSpaceCompletely`
 * räumt die Abo-Zeile mit weg, und danach erst geht der Rahmen raus) und
 * ebenso das Entfernt-worden-sein — in beiden Fällen kommt über diesen Weg
 * nichts mehr, ein lokaler Grabstein nimmt also nichts weg, was noch da wäre.
 *
 * OHNE SITZUNG WIRD NICHTS GELÖSCHT. Ein fehlendes oder abgelaufenes Token
 * beantwortet der Server mit 401, und das ist hier `unbekannt` — sonst hieße
 * „mein Token ist alt" dasselbe wie „mein Haus ist weg", und ein Angreifer, der
 * die Sitzung stört, bekäme die Löschung geschenkt. Netz weg, Müll, 5xx:
 * ebenfalls `unbekannt`. Genau wie in `device-revocation.ts`:
 * ABWESENHEIT UND UNSICHERHEIT ÄNDERN NIE ETWAS (**S10**).
 *
 * WAS DAS NICHT IST: ein Schutz gegen einen übernommenen Server (**S9**).
 */

import { hausSessionToken } from '@/app/lib/identities/haus-identity';

import { signalingBaseUrl } from "@/app/lib/signal/base-url";

/**
 * The signaling server's HTTP origin — the same one the other house reads use
 * (`spaces-api.ts` `BASE` = `VITE_SIGNALING_HTTP_URL`), else `signalingBaseUrl()`
 * (`VITE_SIGNALING_URL_HTTP`, then the app origin). A relative URL went to the
 * APP origin: on a build whose app is not served by the signaling server
 * (desktop/native shell, dev server without proxy) a static host's 404 read as
 * `gone` and deleted the house.
 */
function serverBase(): string {
  const configured = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_SIGNALING_HTTP_URL;
  return configured || signalingBaseUrl();
}

export type SpaceStanding =
  /** Sitzung gilt, und der Server führt für mich in diesem Haus nichts mehr. */
  | { status: 'gone' }
  /** Das Haus steht, mit dem Stand, den der Server nennt. */
  | { status: 'alive'; founderGoneAt: string | null; graceEndsAt: string | null }
  /** Nichts Verlässliches erfahren — der Aufrufer lässt alles, wie es ist. */
  | { status: 'unknown' };

/**
 * Fragt den Server nach dem Stand eines Hauses. Wirft nie; jeder Fehlschlag ist
 * `unknown`, nie `gone`.
 */
export async function askSpaceStanding(spaceId: string): Promise<SpaceStanding> {
  try {
    if (!spaceId) return { status: 'unknown' };
    // Ohne Sitzung gar nicht erst fragen: die Antwort wäre 401, und die ist
    // `unknown` — aber so steht der Grund im Code statt in einer Statuszahl.
    const token = hausSessionToken(spaceId) /* 3301 (H1) */;
    if (!token) return { status: 'unknown' };
    const r = await fetch(`${serverBase()}/spaces/${encodeURIComponent(spaceId)}/subscription`, {
      headers: { 'x-session-token': token },
    });
    if (r.status === 404) {
      // `gone` only on the server's own JSON answer (`{error:'not_found'}`).
      // Any other 404 (a static host, a proxy page) is no statement.
      const body: unknown = await r.json().catch(() => null);
      const err = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
      return err === 'not_found' ? { status: 'gone' } : { status: 'unknown' };
    }
    if (!r.ok) return { status: 'unknown' };
    const data = await r.json();
    if (!data || typeof data !== 'object') return { status: 'unknown' };
    const fg = (data as { founder_gone_at?: unknown }).founder_gone_at;
    const ge = (data as { grace_ends_at?: unknown }).grace_ends_at;
    return {
      status: 'alive',
      founderGoneAt: typeof fg === 'string' && fg ? fg : null,
      graceEndsAt: typeof ge === 'string' && ge ? ge : null,
    };
  } catch {
    return { status: 'unknown' };
  }
}
