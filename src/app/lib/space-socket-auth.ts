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
async function buildAuthFrame(ws: WebSocket, identity: UserIdentity): Promise<Record<string, unknown> | null> {
  const proof = await getLineProof(ws, identity, 'auth');
  if (!proof) return null;
  return {
    type: 'auth',
    ...proof,
    // Die Haus-Leitung beobachtet niemanden und meldet keine Anwesenheit —
    // sie will nur in ihren Raum. `hideOnlineStatus` bleibt darum aus dem
    // Rahmen: es ist eine Einstellung des Menschen, die die Inbox-Verbindung
    // trägt, und zwei Leitungen dürfen sie nicht gegeneinander umlegen.
    //
    // 1659: Bis dahin war das eine Annahme, und der Server hielt sie nicht.
    // Sein `auth`-Zweig las das fehlende Feld als `false` und LÖSCHTE den
    // Menschen damit aus `hiddenPresenceUsers` — wer ein Haus öffnete, war für
    // Beobachter sichtbar, bis die nächste Inbox-Anmeldung ihn wieder versteckte
    // (gemessen, 1659 Schritt A). Getragen wird die Annahme jetzt vom Server:
    // nur eine ausdrückliche Aussage legt den Zustand um, Schweigen ändert
    // nichts (`nenntVersteckZustand` in `signaling-server/server.js`,
    // nachgehalten von `signaling-server/versteck-zweite-leitung.smoke.mjs`).
    // Diese Leitung schweigt darum weiterhin bewusst — und darf es auch.
    watchIds: [],
  };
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
    const msg = data as { type?: string; proven?: unknown; session_token?: unknown; session_token_ttl_ms?: unknown } | null;
    if (!msg || typeof msg.type !== 'string') return false;
    // 2955bq: the line's nonce — read by `getLineProof`, nothing for the caller.
    if (msg.type === 'auth_challenge') return true;
    if (msg.type === 'auth_ok') {
      clearTimeout(frist);
      // `auth_ok` heißt NICHT „Nachweis angenommen".
      //
      // Der Server antwortet auch einer Sitzung mit `auth_ok`, deren Kennung nur
      // BEHAUPTET ist — er sagt das dann im Feld `proven` (1247, „der Zustand
      // dieser Sitzung, ausgesprochen statt erraten"). Ein abgelehnter Nachweis
      // schickt also keinen Fehler: ein Gerät, dessen Uhr um mehr als fünf
      // Minuten falsch geht, bekäme ein fröhliches `auth_ok`, träte bei, und der
      // Server machte die Leitung mit 4001 zu — ohne dass irgendwo etwas stünde
      // und ohne dass jemand es erneut versucht (diese Leitungen verbinden sich
      // nicht von selbst neu). Darum wird hier das Feld gelesen und nicht der
      // Rahmen-Typ.
      if (msg.proven !== true) {
        // Ein abgelehnter Nachweis kann ein abgelaufener sein — den gemerkten
        // wegwerfen, damit der nächste Anlauf frisch unterschreibt statt
        // denselben alten Stempel erneut vorzulegen.
        resetOwnershipProof();
        console.warn('[space-socket-auth] Der Server hat den Eigentums-Nachweis nicht anerkannt (proven=false) — Haus-Leitung wird geschlossen. Häufigste Ursache: die Uhr des Geräts geht mehr als fünf Minuten falsch.');
        zumachen();
        return true;
      }
      // Den mitgelieferten Sitzungs-Nachweis ablegen (gleiche Begründung wie im
      // Anruf-Weg, 1171e): ein Gerät hält mehrere Leitungen, und der Server gibt
      // allen denselben Token. Wer als Erster nach dem Ablauf des alten anmeldet,
      // bringt den neuen mit.
      // 3301 (H2): the line is logged in as the identity this device is in the
      // Haus — a profile's token goes to its own slot, never the page's.
      if (typeof msg.session_token === 'string' && msg.session_token) keepSessionTokenOf(identity.deviceId, msg.session_token, msg.session_token_ttl_ms);
      if (!ready) { ready = true; onReady(); }
      return true;
    }
    if (msg.type === 'auth_error') {
      clearTimeout(frist);
      resetOwnershipProof();
      zumachen();
      return true;
    }
    return false;
  };
}
