/**
 * Anmeldung für die Haus-Leitungen (Deckblatt 1273 Schritt A).
 *
 * DER BEFUND: Die WebSocket-Verbindungen für `space-chat:` und `space-meta:`
 * schickten NIE einen `auth`-Rahmen — sie öffneten die Leitung und traten
 * sofort dem Raum bei. Der Server hängt aber beide Riegel dieser Räume hinter
 * die Sitzung: den dauerhaften Haus-Bann (1208) und die Kanal-Erlaubnisliste
 * (182k). Eine Verbindung ohne Sitzung hat keine — und lief an beiden vorbei.
 *
 * Gemessen (Tester, 1273): anonym in `space-chat:<Haus>:<Kanal>` und
 * `space-meta:<Haus>` beigetreten, obwohl die Erlaubnisliste nur den Gründer
 * nannte und ein Dauer-Bann stand. Der Lauscher bekam jedes Paket live und
 * konnte selbst senden. Der Inhalt bleibt verschlüsselt — was abfällt, ist wer
 * wann mit wem spricht, in welchem Kanal, wer gerade da ist. Und der Bann war
 * damit ein Verbot, das man umgeht, indem man nichts über sich sagt: genau das,
 * was **S12** (Schutz wird unmöglich gemacht, nicht verboten) und **S17** (was
 * ein Aufrufer über sich behauptet, gilt nicht) ausschließen.
 *
 * DIE BAUART ist die des Haus-ANRUFS, der es seit 202g richtig macht
 * (`space-call-manager.ts`): erst `auth` mit Eigentums-Nachweis, dann `join` —
 * und zwar ERST nach `auth_ok`. Die Reihenfolge ist nicht Geschmack: der Server
 * prüft den Nachweis asynchron, ein sofort hinterhergeschicktes `join` könnte
 * die Sitzung überholen und am eigenen Riegel scheitern.
 *
 * OHNE NACHWEIS GEHT NICHTS MEHR, und das ist der Punkt. Eine bloß behauptete
 * Kennung würde beide Riegel weiter aushebeln: der Bann fragt nach
 * `session.device_id`, die Erlaubnisliste auch — wer sich unsigniert unter einer
 * fremden oder erfundenen Kennung anmeldet, hätte nichts gewonnen und nichts
 * verloren. Schlägt das Signieren fehl (Fingerabdruck abgebrochen), kommt die
 * Leitung darum nicht zustande (**S10**: keine Antwort ist ein Nein). Anders als
 * bei der Inbox-Verbindung, die sich in dem Fall bewusst unsigniert anmeldet:
 * dort geht es darum, überhaupt erreichbar zu bleiben, hier um Zutritt.
 */

import type { UserIdentity } from '@/app/auth/identity';
import { getLineProof, resetOwnershipProof } from '@/app/auth/ownership-proof';
import { keepSessionTokenOf } from '@/app/lib/identities/haus-identity';
import { houseLine, houseText, houseValue } from '@/app/lib/core/house-core';

// Der zwischengespeicherte Eigentums-Nachweis liegt seit 1378 in
// `@/app/auth/ownership-proof` — einmal für die ganze App statt einmal je
// Leitungs-Sorte (Inbox, Haus, gemeinsame Signaling-Leitung hatten je einen
// eigenen; bei einem Schlüssel mit Antippen hieß das drei Abfragen im selben
// Wimpernschlag). Die Begründung steht dort; hier bleibt nur, was diese Leitung
// daraus BAUT: den `auth`-Rahmen und die Reihenfolge auth → auth_ok → join.

/**
 * Wie lange auf die Antwort des Servers gewartet wird. Ohne Frist bliebe eine
 * Leitung, deren `auth_ok` nie kommt, für immer offen und unbeigetreten stehen:
 * alles, was jemand hindurchschickt, verschwindet dann wortlos (der Server wirft
 * es weg, weil die Leitung keinem Raum angehört). Eine tote Leitung ist besser
 * als eine, die so tut, als lebte sie (**S6**).
 */
const AUTH_TIMEOUT_MS = 20_000;

// 2955bq: the proof is bound to THIS line (its nonce, `getLineProof`).
// 4008a: the frame is the core's (`core/src/cards/house/line/socket.rs`).
// Die Haus-Leitung beobachtet niemanden und meldet keine Anwesenheit — sie
// will nur in ihren Raum. `hideOnlineStatus` bleibt darum aus dem Rahmen: es
// ist eine Einstellung des Menschen, die die Inbox-Verbindung trägt, und zwei
// Leitungen dürfen sie nicht gegeneinander umlegen (1659: getragen wird das
// vom Server, `nenntVersteckZustand` in `signaling-server/server.js`).
async function buildAuthFrame(ws: WebSocket, identity: UserIdentity): Promise<Record<string, unknown> | null> {
  const proof = await getLineProof(ws, identity, 'auth');
  if (!proof) return null;
  return houseValue<Record<string, unknown> | undefined>(houseLine<string | null>('spaceLineAuthFrame', { proof: houseText(proof) })) ?? null;
}

/** What one frame of the server means for the login (the core's answer). */
interface AuthReply {
  kind: 'none' | 'challenge' | 'refused' | 'ready' | 'error';
  /** With `ready`: the session token and its lifetime as sent (JSON text, `null` = absent). */
  token?: string;
  ttl?: string | null;
}

/** Only the members the login reads cross into the core, not a whole chat frame. */
function loginView(data: unknown): unknown {
  if (!data || typeof data !== 'object') return data;
  const m = data as Record<string, unknown>;
  return { type: m.type, proven: m.proven, session_token: m.session_token, session_token_ttl_ms: m.session_token_ttl_ms };
}

/**
 * Meldet die Leitung an und ruft `onReady` genau einmal, sobald die Sitzung
 * NACHGEWIESEN steht. Kommt kein Nachweis zustande, weist der Server ihn ab
 * oder bleibt die Antwort aus, wird die Leitung geschlossen und `onReady` NIE
 * gerufen — der Raum wird dann gar nicht erst betreten.
 *
 * Der Rahmen geht im `open`-Ereignis raus, nicht sofort: beim Aufruf ist die
 * Leitung noch im Aufbau (`CONNECTING`), ein Senden davor ginge ins Leere.
 * Unterschrieben wird trotzdem schon jetzt — das Signieren läuft parallel zum
 * Verbindungsaufbau, statt ihn zu verlängern.
 *
 * Rückgabe: ein Prüfer für den `onmessage`-Zweig des Aufrufers. Er gibt `true`
 * zurück, wenn er den Rahmen selbst verarbeitet hat (`auth_ok`/`auth_error`) —
 * dann ist der Aufrufer damit fertig.
 */
export function attachSpaceSocketAuth(
  ws: WebSocket,
  identity: UserIdentity | null,
  onReady: () => void,
): (data: unknown) => boolean {
  let ready = false;

  const zumachen = () => { try { ws.close(); } catch { /* schon zu */ } };

  if (!identity) {
    // Ohne Identität gibt es nichts nachzuweisen. Die Leitung bliebe ohne
    // Sitzung und käme am Server ohnehin nicht in den Raum.
    zumachen();
    return () => false;
  }

  const frist = setTimeout(() => { if (!ready) zumachen(); }, AUTH_TIMEOUT_MS);

  const sendAuth = () => {
    void buildAuthFrame(ws, identity).then((frame) => {
      if (!frame) { clearTimeout(frist); zumachen(); return; }
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify(frame));
    });
  };
  if (ws.readyState === WebSocket.OPEN) sendAuth();
  else ws.addEventListener('open', sendAuth, { once: true });

  return (data: unknown): boolean => {
    const reply = houseLine<AuthReply>('spaceLineAuthReply', { data: houseText(loginView(data)) });
    // 2955bq: the line's nonce — read by `getLineProof`, nothing for the caller.
    if (reply.kind === 'challenge') return true;
    if (reply.kind === 'refused') {
      clearTimeout(frist);
      // `auth_ok` heißt NICHT „Nachweis angenommen": der Server antwortet auch
      // einer Sitzung mit `auth_ok`, deren Kennung nur BEHAUPTET ist (1247,
      // Feld `proven`). Ein Gerät, dessen Uhr mehr als fünf Minuten falsch
      // geht, träte sonst bei und die Leitung ginge wortlos mit 4001 zu. Ein
      // abgelehnter Nachweis kann ein abgelaufener sein — den gemerkten
      // wegwerfen, damit der nächste Anlauf frisch unterschreibt.
      resetOwnershipProof();
      console.warn('[space-socket-auth] Der Server hat den Eigentums-Nachweis nicht anerkannt (proven=false) — Haus-Leitung wird geschlossen. Häufigste Ursache: die Uhr des Geräts geht mehr als fünf Minuten falsch.');
      zumachen();
      return true;
    }
    if (reply.kind === 'ready') {
      clearTimeout(frist);
      // Den mitgelieferten Sitzungs-Nachweis ablegen (1171e): ein Gerät hält
      // mehrere Leitungen, und der Server gibt allen denselben Token.
      // 3301 (H2): the line is logged in as the identity this device is in the
      // Haus — a profile's token goes to its own slot, never the page's.
      if (typeof reply.token === 'string') keepSessionTokenOf(identity.deviceId, houseValue<string>(reply.token), houseValue<unknown>(reply.ttl ?? null));
      if (!ready) { ready = true; onReady(); }
      return true;
    }
    if (reply.kind === 'error') {
      clearTimeout(frist);
      resetOwnershipProof();
      zumachen();
      return true;
    }
    return false;
  };
}
