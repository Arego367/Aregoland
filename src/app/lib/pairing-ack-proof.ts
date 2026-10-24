/**
 * 1301u — DIE KOPPLUNGS-BESTÄTIGUNG TRÄGT EINEN BEWEIS, DEN NUR DAS ECHTE
 * ZIELGERÄT FÜHREN KANN.
 *
 * DER BEFUND (1301r). `device_add_anchor_ack` und `nest_pair_anchor_ack` melden
 * dem koppelnden Gerät „es hat geklappt". Beide kommen über den offenen
 * Inbox-Relay, und bis hierher reichte es, die ERWARTETE Ziel-Kennung in `from`
 * zu schreiben — innerhalb von 20 s (Gerät) bzw. 120 s (Nest). Ein Fremder, der
 * die Kennung des gerade gekoppelten Geräts trifft, meldete dem Menschen damit
 * Erfolg, obwohl nichts angekommen war (**P16**). Eng war das Loch schon: Kennung
 * UND Fenster.
 *
 * DER BEWEIS. Das koppelnde Gerät legt eine frische Zufallszahl (`ack_nonce`)
 * IN den versiegelten Anker. Den Anker kann nur das Zielgerät öffnen (PWCv1 an
 * seinen Schlüssel) — also kennt nur es die Zahl. Seine Bestätigung trägt
 * `proof = HMAC-SHA-256(nonce, domain | koppler | ziel)`. Der Koppler rechnet
 * dasselbe nach. Ein Fremder hat die Zahl nicht und kann den Wert nicht bilden.
 *
 * WARUM HMAC UND NICHT DIE ZAHL SELBST: die Bestätigung reist als Klartext-Rahmen
 * über den Server. Die Zahl zurückzuschicken hieße, sie ihm zu zeigen; der HMAC
 * sagt nichts über sie und bindet zusätzlich beide Kennungen — eine Bestätigung
 * für A gilt nicht für B.
 *
 * FESTGENAGELT (1301aq). In der Übergangszeit (1301u) wurde eine Bestätigung
 * OHNE Beweis noch angenommen — ein Gerät auf altem Stand hätte sonst eine
 * gelungene Kopplung als gescheitert gemeldet. Seit der Beweis im eingebauten
 * Bündel der zuletzt veröffentlichten Releases steckt (android-v0.0.55,
 * windows/linux-v0.0.51), im Web, im OTA-Bündel und im Nest-Knoten — gemessen im
 * Inhalt, nicht an der Abstammung —, gilt nur noch:
 *
 *   Beweis da, eine hier gemerkte Zahl passt → annehmen
 *   alles andere                              → verwerfen
 *
 * „Alles andere" schließt die zwei Zeilen ein, die vorher durchließen: Beweis
 * fehlt, und Zahl hier nicht bekannt. Die zweite ist kein echter Verlust — wird
 * die Seite neu geladen, ist mit der Zahl auch der Warter weg, der Erfolg melden
 * könnte. Im Zweifel bleibt der sichere Zustand stehen (**P16**): „noch nicht
 * bestätigt" statt eines Erfolgs, den niemand belegt hat.
 *
 * MEHRERE ZAHLEN JE ZIEL. Koppelt der Mensch ein zweites Mal an dasselbe Gerät
 * (Erneut scannen), liegen am Ziel zwei Anker mit zwei Kurzcodes (1301ab). Tippt
 * er den Code des ersten, beweist die Bestätigung die ERSTE Zahl. Mit nur einer
 * gemerkten Zahl stünde eine gelungene Kopplung als unbestätigt da — darum merkt
 * sich die Seite die letzten `MAX_NONCES_PER_TARGET` je Ziel.
 *
 * SEIT 3642o laufen das Gedächtnis der Zahlen, der Beweis und beide Urteile im
 * Kern (`core/src/cards/account/pairing.rs`, Kartenmodul) — diese Datei ist der
 * Adapter; die Zahl selbst zieht weiter die Plattform (`newAckNonce`).
 *
 * Gespiegelt für den Nest-Knoten in `daemon/nest/account-crypto.js`
 * (`nestAckProof`) — dieselbe Domäne, dieselbe Eingabe, dieselbe Kodierung.
 */

import { actCard, CoreCard, CoreRefused, queryCard, whenCards } from '@/app/lib/core/app-core';

export const DEVICE_ADD_ACK_DOMAIN = 'aregoland/device-add-ack/v1';
export const NEST_PAIR_ACK_DOMAIN = 'aregoland/nest-pair-ack/v1';
/**
 * 1989s — die zweite Aussage derselben Bestätigung: unter WELCHER Kennung das
 * neue Gerät dem Konto wirklich beigetreten ist.
 *
 * Warum sie eine eigene Domäne und einen eigenen Beweis braucht: Der Beweis oben
 * bindet die Kennung aus dem QR — die ONBOARDING-Identität, die das Gerät beim
 * Beitreten wegwirft (`addThisDeviceToEudi` legt eine neue an). Die neue Kennung
 * stünde also unbeglaubigt im Rahmen, und der Vermittler könnte sie tauschen:
 * das koppelnde Gerät schriebe ein Gerät in seine Konto-Liste, das es nie gibt,
 * und die Kind→Verwalter-Warteschlange würde nie wieder leer (Deckblatt 1989).
 * Mit derselben Zahl aus dem Anker gerechnet, die nur das echte Ziel lesen
 * konnte — also kein neues Geheimnis und kein neuer Weg.
 *
 * Der SCHLÜSSEL braucht keinen eigenen Schutz: die Kennung ist sein
 * Fingerabdruck, und `mergeDevice` rechnet das nach. Ein getauschter Schlüssel
 * passt nicht mehr zur beglaubigten Kennung und fällt dort durch.
 */
export const DEVICE_ADD_JOINED_DOMAIN = 'aregoland/device-add-joined/v1';

/**
 * 1989y — und was die genannte Kennung an das Gerät bindet, das sie hält.
 *
 * Der Beweis oben sagt: „das Gerät, dessen QR gescannt wurde, NENNT diese
 * Kennung". Er sagt nicht, dass die genannte Kennung dem Gerät gehört, das
 * gerade beitritt — und Kennung wie Schlüssel eines Fremden sind öffentlich.
 * Gemessen (1989y): mit einer gültigen Zahl kam ein ganz unbeteiligtes,
 * selbst-zertifizierendes Paar in die Konto-Liste des Kopplers. Von dort teilt
 * ein Verwalter es an sein Kind, das Kind verschließt seine
 * Kinderschutz-Meldungen dafür — und wer diesen privaten Schlüssel hält, kann
 * sie öffnen.
 *
 * Darum unterschreibt das beitretende Gerät diesen Satz mit SEINEM neuen
 * Schlüssel. Wer eine fremde Kennung nennen will, bräuchte deren privaten
 * Schlüssel — dann ist er dieses Gerät. Das QR-Gerät kann weiterhin ein Paar
 * nennen, das es SELBST hält; das gewinnt ihm nichts, es bekommt seine Umschläge
 * ohnehin.
 *
 * Kein HMAC, sondern eine Unterschrift: die Zahl aus dem Anker kennt das QR-Gerät,
 * und genau von ihm soll die Aussage NICHT allein abhängen.
 */
export function joinedKeyProofData(scannerId: string, qrTargetId: string, joinedId: string): string {
  return queryCard<string>(CoreCard.Account, { pairing: { q: 'joinedKeyData', scanner: scannerId, qrTarget: qrTargetId, joined: joinedId } });
}

export type PairingKind = 'device' | 'nest';

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Kennungen in einer Form, die App (Hex) und Nest (`AC-…`) gleich schreiben. */
export function normalizedId(id: string): string {
  return queryCard<string>(CoreCard.Account, { pairing: { q: 'normalizedId', id: String(id) } });
}

/** Frische Zufallszahl für einen Anker: 32 Byte, base64url (die Zufallsquelle der Plattform). */
export function newAckNonce(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return b64url(b);
}

/**
 * Der Beweis über eine Zahl. Gerechnet im Kern (3642o, `core/src/cards/account/pairing.rs`,
 * `ack_proof`); eine Zahl, die `atob` nicht liest, oder eine leere wirft — wie zuvor WebCrypto.
 */
export async function ackProof(domain: string, nonce: string, scannerId: string, targetId: string): Promise<string> {
  await whenCards();
  try {
    return queryCard<string>(CoreCard.Account, { pairing: { q: 'ackProof', domain, nonce, scanner: scannerId, target: targetId } });
  } catch (err) {
    if (err instanceof CoreRefused) throw new Error('pairing_ack_nonce');
    throw err;
  }
}

// Die Zahl lebt nur im Speicher dieser Seite — sie ist ein Geheimnis zwischen
// diesem Gerät und dem Ziel und hat auf der Platte nichts verloren. Seit 3642o
// im Speicher des Kerns (Kartenmodul), nie im Speicher-Tor.
/** So viele Kopplungs-Versuche an dasselbe Ziel bleiben prüfbar (siehe Kopf). */
export const MAX_NONCES_PER_TARGET = 4;

/** Nach `whenCards()` — die Sende-Wege warten darauf, bevor sie eine Zahl ziehen. */
export function rememberAckNonce(kind: PairingKind, targetId: string, nonce: string): void {
  actCard(CoreCard.Account, { pairing: { op: 'remember', kind, target: targetId, nonce } });
}
export function forgetAckNonce(kind: PairingKind, targetId: string): void {
  actCard(CoreCard.Account, { pairing: { op: 'forget', kind, target: targetId } });
}

export type AckVerdict = 'accept' | 'reject';

/**
 * Das Urteil über eine eingehende Bestätigung, deren `from` schon als erwartete
 * Kennung erkannt ist. Siehe die Tabelle im Modul-Kopf; die Regel steht im Kern.
 */
export async function judgeAck(
  kind: PairingKind,
  scannerId: string,
  targetId: string,
  proof: unknown,
): Promise<AckVerdict> {
  await whenCards();
  return queryCard<AckVerdict>(CoreCard.Account, { pairing: { q: 'judgeAck', kind, scanner: scannerId, target: targetId, proof } });
}

/**
 * 1989s — Urteil über die BEIGETRETENE Kennung in derselben Bestätigung.
 *
 * Geprüft wird gegen die Zahlen, die für das QR-Ziel gemerkt sind (eine andere
 * gibt es nicht), aber über die eigene Domäne und über die NEUE Kennung. Fehlt
 * der Beweis, ist das kein Eingriff, sondern ein Gerät mit älterer App: der
 * Aufrufer schreibt dann nichts auf, und alles bleibt, wie es vorher war
 * (**S15**, **P18**).
 */
export async function judgeJoinedId(
  scannerId: string,
  qrTargetId: string,
  joinedId: string,
  proof: unknown,
): Promise<AckVerdict> {
  await whenCards();
  return queryCard<AckVerdict>(CoreCard.Account, { pairing: { q: 'judgeJoined', scanner: scannerId, qrTarget: qrTargetId, joined: joinedId, proof } });
}
