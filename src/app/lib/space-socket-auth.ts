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
import { getSigningKey } from '@/app/auth/identity';
import { signData } from '@/app/auth/crypto';
import { setSessionToken } from '@/app/auth/session-token';

/**
 * Zwischengespeicherter Eigentums-Nachweis, modulweit.
 *
 * Ohne ihn fragte jeder geöffnete Kanal und jedes geöffnete Haus neu nach einer
 * Signatur — bei einem Schlüssel, der zum Signieren ein Antippen verlangt
 * (WebAuthn/Android-Keystore), also jedes Mal einen Fingerabdruck-Dialog. Der
 * Server nimmt einen Zeitstempel bis ±5 Minuten an; wir frischen bei 4 Minuten
 * auf und haben damit eine Minute Luft für Laufzeit und Uhr-Drift.
 *
 * Das Alter wird als BETRAG gerechnet, nicht als Differenz. Springt die Uhr des
 * Geräts zurück, wäre die Differenz negativ und der Stempel gälte für immer als
 * frisch — der Server rechnet aber ebenfalls mit dem Betrag und wiese ihn ab.
 * Das Ergebnis wäre ein Konto, das sich bis zum nächsten App-Start nicht mehr
 * an einen Haus-Raum anmelden kann.
 *
 * Der Nachweis hängt an der Kennung: wechselt die Identität, wird er verworfen,
 * statt eine fremde Unterschrift weiterzureichen.
 */
let cachedProof: { deviceId: string; signature: string; timestamp: string } | null = null;
/**
 * Läuft gerade eine Unterschrift? Zwei Leitungen (Kanal und Haus-Meta) gehen im
 * selben Wimpernschlag auf; ohne diese Klammer sähen beide den leeren Speicher
 * und signierten gleichzeitig. Bei einem Schlüssel mit Antippen heißt das ZWEI
 * überlappende Abfragen — die zweite bricht ab, und die Leitung, die auf sie
 * gewartet hat, macht still zu.
 */
let inFlight: Promise<Record<string, unknown> | null> | null = null;
const PROOF_MAX_AGE_MS = 4 * 60 * 1000;
/**
 * Wie lange auf die Antwort des Servers gewartet wird. Ohne Frist bliebe eine
 * Leitung, deren `auth_ok` nie kommt, für immer offen und unbeigetreten stehen:
 * alles, was jemand hindurchschickt, verschwindet dann wortlos (der Server wirft
 * es weg, weil die Leitung keinem Raum angehört). Eine tote Leitung ist besser
 * als eine, die so tut, als lebte sie (**S6**).
 */
const AUTH_TIMEOUT_MS = 20_000;

function proofIsFresh(proof: { deviceId: string; timestamp: string } | null, deviceId: string): boolean {
  if (!proof || proof.deviceId !== deviceId) return false;
  return Math.abs(Date.now() - Number(proof.timestamp)) <= PROOF_MAX_AGE_MS;
}

async function buildAuthFrame(identity: UserIdentity): Promise<Record<string, unknown> | null> {
  const frameFromProof = (proof: { signature: string; timestamp: string }) => ({
    type: 'auth',
    deviceId: identity.deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    signature: proof.signature,
    timestamp: proof.timestamp,
    // Die Haus-Leitung beobachtet niemanden und meldet keine Anwesenheit —
    // sie will nur in ihren Raum. `hideOnlineStatus` bleibt darum aus dem
    // Rahmen: es ist eine Einstellung des Menschen, die die Inbox-Verbindung
    // trägt, und zwei Leitungen dürfen sie nicht gegeneinander umlegen.
    watchIds: [],
  });

  if (proofIsFresh(cachedProof, identity.deviceId)) return frameFromProof(cachedProof!);
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const timestamp = Date.now().toString();
      const signature = await signData(getSigningKey(identity), identity.deviceId + 'auth' + timestamp);
      cachedProof = { deviceId: identity.deviceId, signature, timestamp };
      return frameFromProof(cachedProof);
    } catch (err) {
      // Nicht stumm: schlägt das Unterschreiben fehl, kommt KEINE Haus-Leitung
      // mehr zustande — der Chat bleibt einfach leer. Ohne diese Zeile stünde
      // dazu nirgends etwas, weder in der App noch im Protokoll.
      console.warn('[space-socket-auth] Eigentums-Nachweis konnte nicht unterschrieben werden — Haus-Leitung kommt nicht zustande', err);
      return null;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Nur für Tests/Abmeldung: den zwischengespeicherten Nachweis wegwerfen. */
export function resetSpaceSocketAuthCache(): void {
  cachedProof = null;
  inFlight = null;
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

  const framePromise = buildAuthFrame(identity);
  const sendAuth = () => {
    void framePromise.then((frame) => {
      if (!frame) { clearTimeout(frist); zumachen(); return; }
      if (ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify(frame));
    });
  };
  if (ws.readyState === WebSocket.OPEN) sendAuth();
  else ws.addEventListener('open', sendAuth, { once: true });

  return (data: unknown): boolean => {
    const msg = data as { type?: string; proven?: unknown; session_token?: unknown } | null;
    if (!msg || typeof msg.type !== 'string') return false;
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
        cachedProof = null;
        console.warn('[space-socket-auth] Der Server hat den Eigentums-Nachweis nicht anerkannt (proven=false) — Haus-Leitung wird geschlossen. Häufigste Ursache: die Uhr des Geräts geht mehr als fünf Minuten falsch.');
        zumachen();
        return true;
      }
      // Den mitgelieferten Sitzungs-Nachweis ablegen (gleiche Begründung wie im
      // Anruf-Weg, 1171e): ein Gerät hält mehrere Leitungen, und der Server gibt
      // allen denselben Token. Wer als Erster nach dem Ablauf des alten anmeldet,
      // bringt den neuen mit.
      if (typeof msg.session_token === 'string' && msg.session_token) setSessionToken(msg.session_token);
      if (!ready) { ready = true; onReady(); }
      return true;
    }
    if (msg.type === 'auth_error') {
      clearTimeout(frist);
      cachedProof = null;
      zumachen();
      return true;
    }
    return false;
  };
}
