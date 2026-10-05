// Die Freigabe einer Gründer-Übertragung — von UNS unterschrieben (1617s).
//
// DER BEFUND, der das nötig macht (Prüfer, 1617p): Die P2P-Übergabe-Urkunde
// trägt nur die Unterschrift des ABGEBENDEN Gründers. Der Empfänger prüft seine
// Konto-Kette und übernimmt. Unsere Freigabe kommt in dieser Kette nicht vor —
// der Gründer kann den Wechsel also auf den Geräten aller Mitglieder
// durchsetzen, auch nachdem wir seinen Antrag ABGELEHNT haben. Was den Weg
// heute zuhält, ist die fehlende Schaltfläche, und ein Schalter ist kein Schutz
// (**S12**).
//
// Aras (1617c): „Wenn ein Gründer weg will, soll er dann das bei uns beantragen,
// nicht einfach selber machen. … Es geht um die Sicherheit z.b. eines Gemeindes,
// wir sollten es bestätigen und nicht bestätigung von App kommen."
//
// DIE BEDINGUNG (CEO, 1617s): Eine Übergabe, die auf einem FREMDEN Gerät wirkt,
// muss prüfbar tragen, dass wir freigegeben haben. Prüfbar heißt: das
// empfangende Gerät entscheidet es allein, ohne uns zu fragen — es kann offline
// sein, und der Antrags-Endpunkt antwortet ohnehin nur den zwei Beteiligten.
//
// WARUM DAS KEINE SONDERROLLE IST (**S11**, vom CEO geprüft): Heute urteilen wir
// über eine Übertragung, und niemand kann es nachprüfen. Danach urteilen wir,
// und jedes Gerät sieht es. Das ist das Gegenteil einer Hintertür — es ist
// Zugang, kein Inhalt, dieselbe Form wie die gesperrte AL-ID und die öffentliche
// Adresse eines Hauses, die S11 selbst aufzählt.
//
// ── Was hier NEU ist und was nicht ──────────────────────────────────────────
//
// NEU ist, dass der Server mit einem EIGENEN Schlüssel etwas beglaubigt.
// Gemessen an `9d6466cc`: `server.js` signiert genau einmal, und zwar den
// FCM-JWT für Google — mit einem fremden Schlüssel (Dienstkonto), gegenüber
// Google, nicht gegenüber unseren Nutzern. Der CEO hat es als „signiert
// nirgends" gemessen; im Kern stimmt das (kein eigener Schlüssel), im Wortlaut
// nicht. Die Bauform von dort ist trotzdem die Vorlage: PKCS8 importieren,
// `subtle.sign`, Schlüssel aus der Umgebung.
//
// NICHT NEU ist die Krypto: ECDSA P-256 über WebCrypto, dieselbe Kurve wie bei
// jeder Geräte-Unterschrift im Baum (**A13**, kein neues Fremd-Paket **P2**).
//
// ── Der Schlüssel ───────────────────────────────────────────────────────────
//
// Der PRIVATE Teil steht als `FOUNDER_TRANSFER_SIGNING_KEY` in der Umgebung
// (PKCS8, base64) — derselbe Weg wie `AREGOLAND_ADMIN_TOKEN` und `CREDENTIAL_KEY`
// (`--env-file` an `aregoland-signaling.service`). Er wird AUF DER MASCHINE
// erzeugt und verlässt sie nicht.
//
// Der ÖFFENTLICHE Teil liegt in der App als Konstante, NICHT am Netz. Holte ihn
// das Gerät beim Prüfen von uns, könnte derselbe Server, der die Freigabe
// erteilt, auch den Schlüssel tauschen — dann prüfte das Gerät uns gegen uns.
// Mit der App ausgeliefert ist er über Open Source (**R9**) und den nachbaubaren
// Bau (**S8**) für jeden nachprüfbar.
//
// FEHLT DER SCHLÜSSEL, wird nicht freigegeben — 503 mit Grund, statt einer
// Freigabe ohne Beleg. Eine unbelegte Freigabe wäre eine Zusage, die kein Gerät
// einlöst: der Antrag stünde auf `approved`, die Annahme liefe durch, und die
// Mitglieder verwürfen den Wechsel. Das ist genau die stille Sorte (**P16**).

import { webcrypto } from 'node:crypto';

/** Kanonische Zeichenkette der Freigabe. Reihenfolge ist Teil der Zusicherung. */
export function freigabeCanonical({ request_id, space_id, old_founder_id, new_founder_id, approved_at }) {
  return [
    'space-founder-transfer-approval',
    request_id, space_id, old_founder_id, new_founder_id, approved_at,
  ].join('|');
}

// The load is remembered as ONE promise, not as a flag set before the await:
// a second caller arriving while the first import still ran used to see the
// flag already set and got `null` (the cache was not filled yet) — a refused
// approval although the key is fine.
let schluesselLaden = null;

/**
 * Lädt den privaten Signier-Schlüssel aus der Umgebung. `null`, wenn keiner
 * gesetzt oder er unbrauchbar ist — der Aufrufer entscheidet dann, und zwar
 * fail-closed.
 *
 * Ein kaputter Schlüssel wird EINMAL gemeldet und danach wie „keiner" behandelt:
 * bei jedem Aufruf zu lärmen macht das Protokoll unlesbar, und die Wirkung ist
 * dieselbe.
 */
export function ladeFreigabeSchluessel() {
  if (!schluesselLaden) schluesselLaden = importiereFreigabeSchluessel();
  return schluesselLaden;
}

async function importiereFreigabeSchluessel() {
  const roh = process.env.FOUNDER_TRANSFER_SIGNING_KEY;
  if (!roh || !roh.trim()) return null;
  try {
    const pkcs8 = Uint8Array.from(Buffer.from(roh.trim(), 'base64'));
    return await webcrypto.subtle.importKey(
      'pkcs8', pkcs8, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'],
    );
  } catch (e) {
    console.error('[Übertragung] FOUNDER_TRANSFER_SIGNING_KEY unbrauchbar:', String(e?.message || e).slice(0, 120));
    return null;
  }
}

/** Nur für Prüfläufe: den gemerkten Schlüssel vergessen, damit die Umgebung neu greift. */
export function schluesselVergessen() {
  schluesselLaden = null;
}

/**
 * Unterschreibt eine Freigabe. `null`, wenn kein Schlüssel da ist — dann darf
 * NICHT freigegeben werden.
 */
export async function signiereFreigabe(daten) {
  const key = await ladeFreigabeSchluessel();
  if (!key) return null;
  const sig = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' }, key,
    new TextEncoder().encode(freigabeCanonical(daten)),
  );
  return Buffer.from(sig).toString('base64');
}
