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
 * DIE ÜBERGANGSZEIT, und warum sie hier so und nicht anders steht (1301u):
 * ein Anker mit `ack_nonce` erreicht auch Geräte, die das Feld noch nicht kennen
 * (sie lesen nur, was sie kennen, und bestätigen ohne Beweis). Meldete der Warter
 * dann „gescheitert", bräche der Mensch eine GELUNGENE Kopplung ab — schlechter
 * als das Loch. Darum gilt bis zum Festnageln (1301v):
 *
 *   Beweis fehlt                      → annehmen (wie bisher)
 *   Beweis da, Zahl hier nicht bekannt → annehmen (die Seite wurde neu geladen;
 *                                        prüfen lässt sich nichts, und „gescheitert"
 *                                        wäre unwahr)
 *   Beweis da, Zahl bekannt, stimmt    → annehmen
 *   Beweis da, Zahl bekannt, FALSCH    → verwerfen — so eine Bestätigung kann kein
 *                                        echtes Gerät schicken, alte wie neue nicht
 *
 * Die letzte Zeile ist heute schon ein Riegel: wer einen Beweis FÄLSCHT, wird
 * abgewiesen. Wer gar keinen schickt, kommt bis 1301v noch durch.
 *
 * Gespiegelt für den Nest-Knoten in `daemon/nest/account-crypto.js`
 * (`nestAckProof`) — dieselbe Domäne, dieselbe Eingabe, dieselbe Kodierung.
 */

export const DEVICE_ADD_ACK_DOMAIN = 'aregoland/device-add-ack/v1';
export const NEST_PAIR_ACK_DOMAIN = 'aregoland/nest-pair-ack/v1';

export type PairingKind = 'device' | 'nest';

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlToBytes(s: string): Uint8Array {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Kennungen in einer Form, die App (Hex) und Nest (`AC-…`) gleich schreiben. */
export function normalizedId(id: string): string {
  return String(id).replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

/** Frische Zufallszahl für einen Anker: 32 Byte, base64url. */
export function newAckNonce(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return b64url(b);
}

export async function ackProof(domain: string, nonce: string, scannerId: string, targetId: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', b64urlToBytes(nonce) as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const msg = new TextEncoder().encode(`${domain}|${normalizedId(scannerId)}|${normalizedId(targetId)}`);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, msg)));
}

// Die Zahl lebt nur im Speicher dieser Seite — sie ist ein Geheimnis zwischen
// diesem Gerät und dem Ziel und hat auf der Platte nichts verloren.
const offen = new Map<string, string>();
const schluessel = (kind: PairingKind, targetId: string) => `${kind}:${normalizedId(targetId)}`;

export function rememberAckNonce(kind: PairingKind, targetId: string, nonce: string): void {
  offen.set(schluessel(kind, targetId), nonce);
}
export function forgetAckNonce(kind: PairingKind, targetId: string): void {
  offen.delete(schluessel(kind, targetId));
}

export type AckVerdict = 'accept' | 'reject';

/**
 * Das Urteil über eine eingehende Bestätigung, deren `from` schon als erwartete
 * Kennung erkannt ist. Siehe die Tabelle im Modul-Kopf.
 */
export async function judgeAck(
  kind: PairingKind,
  scannerId: string,
  targetId: string,
  proof: unknown,
): Promise<AckVerdict> {
  if (typeof proof !== 'string' || !proof) return 'accept';
  const nonce = offen.get(schluessel(kind, targetId));
  if (!nonce || !scannerId) return 'accept';
  const domain = kind === 'device' ? DEVICE_ADD_ACK_DOMAIN : NEST_PAIR_ACK_DOMAIN;
  let erwartet: string;
  try { erwartet = await ackProof(domain, nonce, scannerId, targetId); } catch { return 'reject'; }
  if (erwartet.length !== proof.length) return 'reject';
  let diff = 0;
  for (let i = 0; i < erwartet.length; i++) diff |= erwartet.charCodeAt(i) ^ proof.charCodeAt(i);
  return diff === 0 ? 'accept' : 'reject';
}
