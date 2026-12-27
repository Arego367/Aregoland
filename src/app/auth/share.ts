/**
 * Kontakt-Teilen: Payload-Encoding, Kurzcode-API, Room-ID-Ableitung
 *
 * QR-Code / Kurzcode:  EIN 6-Zeichen-Einmal-Code, auf dem Signaling-Server
 *                hinterlegt — gültig 5 Min, einmalig. Der QR ist nur die
 *                scannbare Darstellung desselben Codes (winzige Datenmenge →
 *                groß + zuverlässig scannbar, 554a). Der Code dient NUR dem
 *                Verbinden zweier Geräte.
 * Room-ID:       sort([deviceIdA, deviceIdB]).join(':')  — deterministisch für beide Seiten
 *
 * Schlüsseltausch (Aras-Entscheidung 554): Der öffentliche Schlüssel ist NICHT
 * geheim — er reist im server-sichtbaren Code-Payload im Klartext mit und wird
 * beim Verbinden über den (transport-verschlüsselten) P2P-Handshake bestätigt
 * (4.18). Kein MITM-Anker bewusst — bei der WebView-Architektur kommt der
 * Client-Code ohnehin vom Server; ein Anker (Schlüssel-Verschließen / Prüfsumme /
 * Fingerabdruck / PAKE / Verifikations-Schloss) brächte keinen realen
 * Zusatznutzen, verkomplizierte den Kontaktaufbau aber. NUR der Anzeige-Name
 * liegt verschlüsselt beim Server (366x, `sealed`-Blob, short-code-crypto.ts) —
 * reine Server-Datensparsamkeit, unabhängig vom Schlüsseltausch. 2943: Vor dem
 * Server selbst verbirgt das den Namen NICHT — er bekommt den Code im Klartext
 * mit (siehe Kopf von short-code-crypto.ts).
 */

import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { getIdentity } from '@/app/lib/identities/registry';
import { UserIdentity, loadAlId, loadIdentity, normalizeAlId } from '@/app/auth/identity';
import { isDeviceId } from '@/app/auth/crypto';
import { encryptStringWithCode, decryptStringWithCode } from '@/app/lib/short-code-crypto';
import { loadLocalSignalBundle } from '@/app/lib/signal/local-bundle-mirror';
import type { LocalSignalBundle } from '@/app/lib/signal/key-manager';
import type { SealCert } from '@/app/lib/device-seal-key';
import { getAccountPublicKeyJwk } from '@/app/lib/account-key';
import { getAccountKeyCertSig, getAccountDeviceBindingSig } from '@/app/lib/account-key-cert';
// 1057c: Der Kurzcode trägt eine Altersstufe (zeigen ab 12, einlösen ab 16). Der
// Server entscheidet sie am Konto-Anker und braucht dafür den Ausweis aus dem
// signierten WS-Login. Der Nest-Code läuft über denselben Endpunkt, ist aber
// ungegated — er kommt ohne Token durch.
import { getSessionToken } from '@/app/auth/session-token';
import { isFieldVisibleTo, NEW_CONTACT_CATEGORIES } from '@/app/lib/privacy-visibility';
import { peopleAsk } from '@/app/lib/core/people-core';
import { readLocal } from '@/app/lib/local-store';
// 1859: `pairing-offers` is loaded at the call, not here — it reads the outbox
// lifetime, and the outbox chain leads back to this file (a static import made
// `contact-outbox` evaluate before `delivery-pipeline` had its constants).
const loadPairingOffers = () => import('@/app/lib/pairing-offers');

/**
 * 3202ab: the seal-key certificate of the device a code is made for, or null.
 * A device whose identity key lives in the Android keystore cannot open a blob
 * sealed to that key — only one sealed to its seal key. The redeemer learns that
 * key from nowhere else before its pairing goes out, so the code carries it.
 * Only for the device's own identity (a profile's code has no seal key here).
 */
async function ownSealCertFor(deviceId: string): Promise<SealCert | null> {
  if (loadIdentity()?.deviceId !== deviceId) return null;
  try {
    const { ensureSealCert } = await import('@/app/lib/device-seal-key');
    return await ensureSealCert();
  } catch {
    return null;
  }
}

// Zeichenvorrat des 6-Zeichen-Kurzcodes — identisch zum CHARSET des Servers
// (server.js: ohne verwechselbare Zeichen I/O/0/1). 366x: der Client erzeugt den
// Code SELBST, damit er den Anzeige-Namen vor dem Registrieren mit dem aus dem
// Code abgeleiteten Schlüssel verschlüsseln kann (der Server vergab den Code
// früher erst NACH dem Empfang des Klartext-Namens — zu spät zum Verschlüsseln).
const CODE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateClientCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => CODE_CHARSET[b % CODE_CHARSET.length]).join('');
}

/**
 * 554/554a: Erkennt einen reinen 6-Zeichen-Kurzcode (auch aus einem gescannten
 * QR-Code). Der QR trägt seit 554a nur diesen kurzen Einmal-Code statt des vollen
 * Payloads — winzige Datenmenge, dadurch groß und zuverlässig scannbar. Form-Test
 * gegen das Server-CHARSET (`[A-Z2-9]{6}`, ohne verwechselbare Zeichen);
 * kollidiert nicht mit Base64-Payloads (länger, andere Zeichen) oder
 * Verwalter-Codes (Bindestrich).
 */
export function isShortCode(raw: string): boolean {
  return /^[A-Z2-9]{6}$/.test(raw.trim().toUpperCase());
}

/**
 * 1349e — Der Anwesenheits-Nachweis, den der QR neben dem Kurzcode trägt.
 *
 * Er kommt vom Server (`POST /code` → `presence`) und steht danach NUR im
 * QR-Bild. Sechs Zeichen kann man vorlesen; 28 nicht. Genau daran unterscheidet
 * der Server „vor Ort gescannt" von „durchgesagt bekommen" — und erst dadurch
 * kann der Scan die Stufe 0 tragen, die ihm der Katalog zusagt, während der
 * getippte Code bei 16 bleibt.
 *
 * Der Kurzcode bleibt dabei drin (1356b: „Derselbe Code zum Vorlesen am
 * Telefon"). Der Nachweis ersetzt ihn nicht, er kommt daneben.
 */
const PRESENCE_PROOF_RE = /^[A-Z2-9]{28}$/;

/** Das, was im QR steht: `<code>` allein oder `<code>.<nachweis>`. */
export function contactQrBody(code: string, presence?: string | null): string {
  return presence && PRESENCE_PROOF_RE.test(presence) ? `${code}.${presence}` : code;
}

/**
 * Gegenstück zu {@link contactQrBody}. Ein QR aus der Zeit vor 1349e trägt nur
 * den Code — dann ist `presence` null und der Scan läuft wie das Tippen (16).
 * Das ist der gewollte Rückfall: fehlt der Nachweis, ist keine Anwesenheit
 * bewiesen (S10).
 */
export function splitContactQrBody(body: string): { code: string; presence: string | null } {
  const trimmed = body.trim().toUpperCase();
  const dot = trimmed.indexOf('.');
  if (dot < 0) return { code: trimmed, presence: null };
  const code = trimmed.slice(0, dot);
  const presence = trimmed.slice(dot + 1);
  return { code, presence: PRESENCE_PROOF_RE.test(presence) ? presence : null };
}

export interface ContactSharePayload {
  v: 1;
  deviceId: string;
  displayName: string;
  publicKeyJwk: JsonWebKey;
  exp: number;  // Unix ms — Ablaufzeitpunkt
  n: string;    // Nonce — für einmalige Nutzungskontrolle
  /**
   * Aufgabe 359: öffentliche AL-ID des Teilenden (Format „AL-…"). Zusätzlich
   * zur kryptografischen deviceId, damit der neue Kontakt die hübsche,
   * anzeigbare Kennung gespeichert bekommt. Optional — fehlt bei Konten ohne
   * Server-Kontakt; der Empfänger fällt dann auf den Fingerabdruck zurück.
   */
  al_id?: string;
  /**
   * 454k: das eigene signierte Bundle (`LocalSignalBundle`, 379e; seit 3534g v2
   * mit den Olm-Schlüsseln). Es reist beim Kontakt-Herstellen (QR / Kurzcode /
   * Sym-Pairing / Kontakt-Anfrage) mit, damit die Gegenseite die geprüfte
   * Olm-Linie SOFORT lernen kann —
   * `verifyPeerBundle` bindet es self-zertifizierend an die Arego-ID, eine rein
   * lokale Rechnung (Gegenseite muss nicht online sein). Danach läuft jeder
   * spätere Chat UND Anruf ab Sekunde 1 über die geprüfte Linie, der schwache
   * ECDH-Pfad wird nie gebraucht. Reines öffentliches Schlüssel-Material — der
   * Server (der den Payload nur durchreicht) kann es nicht fälschen. Optional:
   * fehlt es (Alt-Client / Konto konnte gerade nicht signieren), bleibt die
   * Linie die sichtbare Ausnahme (454g), kein stiller Rückfall.
   */
  signalBundle?: LocalSignalBundle;
  /**
   * 6660bn: the sharer's own seal certificate, only in the share link
   * (`OwnQrCodeCard`) and only from a device whose identity key
   * opens no seal. Whoever opens the link seals the request to it; checked by
   * `learnSealCert`. Never in a QR code (density) nor in what the server reads.
   * 6805: a request and a pairing carry it in their sealed part (`seal_cert`);
   * the receiver puts it here once opened.
   */
  sealCert?: SealCert;
  /**
   * Aufgabe 635 (Schicht 2): öffentlicher KONTO-Schlüssel des Teilenden (ECDSA-P-256
   * JWK) — der stabile, gerätübergreifende Identitäts-Anker. Er reist beim
   * Erst-Koppeln (QR / Kurzcode / Sym-Pairing / Kontakt-Anfrage) authentisch mit;
   * der Empfänger bindet den neuen Kontakt per Trust-on-first-use daran
   * ({@link bindContactAccountKey}). Ab dann prüft jede vom Kontakt geteilte
   * Geräte-Liste ihre Signatur gegen diesen Schlüssel — der Kontakt friert nie
   * wieder ein. Reines öffentliches Schlüssel-Material (nicht geheim, wie der
   * Geräte-Public-Key) — gleicher Vertrauens-Pfad wie 554 (keine zusätzliche
   * Anker-Mechanik). Optional: fehlt es (Alt-Client / Konto-Schlüssel noch nicht
   * erzeugt), läuft der Kontakt wie bisher und lernt den Schlüssel später nach.
   */
  accountKeyJwk?: JsonWebKey;
  /**
   * 1559: die Beglaubigung zu {@link accountKeyJwk} — die Unterschrift des
   * GERÄTE-Schlüssels über genau diesen Konto-Schlüssel (834,
   * `account-key-cert.ts`). Ohne sie ist der Konto-Schlüssel ein Feld, das die
   * Gegenseite frei setzt: der Geräte-Schlüssel wird gegen die Kennung geprüft
   * (`isKeySelfCertifying`), der Konto-Schlüssel hing an nichts. Wer einen
   * fremden Konto-Schlüssel in seinen eigenen Code schrieb, wurde beim
   * Empfänger über den Personen-Hebel 693 mit dessen Eigentümerin zu EINER
   * Person vereinigt (gemessen 1500o).
   *
   * Der Empfänger rechnet die Kette Kennung → Geräte-Schlüssel →
   * Konto-Schlüssel nach ({@link provenAccountAnchor}) und bindet nur, was
   * aufgeht. Optional: fehlt sie (Alt-Client, oder ein Fingerabdruck-Konto vor
   * seinem Einrichtungs-Moment), koppelt der Kontakt normal — nur ohne Anker.
   */
  accountKeyCert?: string;
  /**
   * 1559: die GEGENRICHTUNG zu {@link accountKeyCert} — die Unterschrift des
   * KONTO-Schlüssels über die Kennung des teilenden Geräts
   * (`getAccountDeviceBindingSig`).
   *
   * Sie ist die Hälfte, ohne die die andere nichts hält: eine Beglaubigung ist
   * eine Unterschrift über einen ÖFFENTLICHEN Wert, und die kann jeder leisten —
   * wer einen fremden Konto-Schlüssel mit dem EIGENEN echten Geräte-Schlüssel
   * beglaubigt, käme sonst durch. Erst diese verlangt den privaten
   * Konto-Schlüssel, und weil die Kennung in der unterschriebenen Aussage steht,
   * gilt eine weitergereichte Unterschrift nur für das Gerät, das darin steht.
   *
   * Optional wie die Beglaubigung: fehlt eine der beiden, bindet der Empfänger
   * keinen Anker und koppelt trotzdem.
   */
  accountKeySignature?: string;
}

function randomHex(bytes: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * 6958: the name I introduce myself with where nobody knows me yet: `name` (the
 * identity's first and last name), else my profile's nickname. The core's
 * (`pairing` `askedName`), the same order as the shared profile's.
 */
export function ownAskedName(name: string, profile: string | null = readLocal('aregoland_profile')): string {
  let nickname: unknown;
  try { nickname = (JSON.parse(profile ?? '{}') as { nickname?: unknown } | null)?.nickname; } catch { /* no profile */ }
  return peopleAsk<string>('pairing', { q: 'askedName', name: name ?? '', ...(typeof nickname === 'string' ? { nickname } : {}) });
}

/** Erstellt ein frisches Share-Payload für den eigenen Kontakt */
export function createSharePayload(
  identity: UserIdentity,
  ttlMs = 5 * 60 * 1000
): ContactSharePayload {
  // A first name set in the profile after start-up stands only in the STORED
  // identity; the caller's object can still be the one from start-up, whose
  // name was the device ID (nameless sign-up). Read the stored one, so a request
  // or a code carries the name the person sees in their own profile.
  const stored = loadIdentity();
  if (stored?.deviceId === identity.deviceId) identity = stored;
  // 3301 (H4d): a further own identity (a profile in a Haus) introduces ITSELF —
  // its AL-ID, its nickname, its bundle, its account key with its own proofs;
  // nothing of the page.
  const further = furtherIdentityOfDevice(identity.deviceId);
  if (further) return identitySharePayload(identity, further, ttlMs);
  const alId = loadAlId();
  // 454k: eigenes signiertes Signal-Bundle beilegen (synchroner localStorage-
  // Spiegel des Key-Managers), damit die geprüfte Linie schon beim Pairing steht.
  const signalBundle = loadLocalSignalBundle();
  // 635 (Schicht 2): den eigenen öffentlichen Konto-Schlüssel beilegen (synchron aus
  // dem localStorage), damit der neue Kontakt den stabilen Identitäts-Anker per
  // Trust-on-first-use bindet. Fehlt er (noch nicht erzeugt), bleibt das Feld weg.
  const accountKeyJwk = getAccountPublicKeyJwk();
  // 1559: die ZWEI Nachweise dazulegen, die den Konto-Schlüssel an diese Kennung
  // binden — ohne sie bindet der Empfänger den Anker nicht mehr. Beide synchron
  // aus dem localStorage; erzeugt werden sie beim Start (`ensureAccountKeyCert`
  // + `ensureAccountDeviceBinding`) bzw. am Einrichtungs-Moment eines
  // Fingerabdruck-Kontos (nur die Beglaubigung braucht dort einen Touch, die
  // Geräte-Bindung nie). Fehlt einer, bleiben beide Felder weg und der Kontakt
  // koppelt ohne Anker (benannte Restfläche, P14).
  const accountKeyCert = accountKeyJwk ? getAccountKeyCertSig() : null;
  const accountKeySignature = accountKeyJwk ? getAccountDeviceBindingSig() : null;
  // 711 (Forgejo #59): Bei namenloser Konto-Erstellung fällt `identity.displayName`
  // auf die rohe deviceId zurück. Diese darf NICHT als Kontakt-Name in den QR-/
  // Kurzcode-Payload — sonst speichert der neue Kontakt die Geräte-ID als Namen und
  // sieht sie ganz oben statt Spitzname/AL-ID. Leer lassen → Empfänger löst über
  // AL-ID bzw. das später geteilte Profil (nickname) auf.
  //
  // 2943 (Audit K MED 2): Wer diesen Code einlöst, ist noch kein Kontakt — er
  // bekommt, was ein Kontakt ohne Zuordnung sieht (`NEW_CONTACT_CATEGORIES`,
  // „Freunde"). Ist „Persönliche Daten" dafür nicht frei, reisen Name und AL-ID
  // nicht mit; der Empfänger löst über das spätere geteilte Profil auf, das je
  // Empfänger gefiltert ist (`buildMyProfileShare`).
  const personalOpen = isFieldVisibleTo('personal', NEW_CONTACT_CATEGORIES);
  const shareName = personalOpen ? ownAskedName(identity.displayName) : '';
  return {
    v: 1,
    deviceId: identity.deviceId,
    displayName: shareName,
    publicKeyJwk: identity.publicKeyJwk,
    exp: Date.now() + ttlMs,
    n: randomHex(8),
    ...(alId && personalOpen ? { al_id: alId } : {}),
    ...(signalBundle ? { signalBundle } : {}),
    ...(accountKeyJwk ? { accountKeyJwk } : {}),
    ...(accountKeyCert ? { accountKeyCert } : {}),
    ...(accountKeySignature ? { accountKeySignature } : {}),
  };
}

/**
 * 3301 (H4d): the share payload of a further own identity. Its name is its
 * outward nickname — the page's „Persönliches" rule is the page's, and the
 * nickname is exactly what the identity shows (it is how the Haus knows it).
 */
function identitySharePayload(identity: UserIdentity, identityId: string, ttlMs: number): ContactSharePayload {
  const record = getIdentity(identityId);
  const signalBundle = loadLocalSignalBundle(identity.deviceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity.deviceId);
  const accountKeyCert = accountKeyJwk ? getAccountKeyCertSig(identity.deviceId) : null;
  const accountKeySignature = accountKeyJwk ? getAccountDeviceBindingSig(identity.deviceId) : null;
  const name = record?.nickname || identity.displayName;
  return {
    v: 1,
    deviceId: identity.deviceId,
    displayName: !name || isDeviceId(name) ? '' : name,
    publicKeyJwk: identity.publicKeyJwk,
    exp: Date.now() + ttlMs,
    n: randomHex(8),
    ...(record?.alId ? { al_id: record.alId } : {}),
    ...(signalBundle ? { signalBundle } : {}),
    ...(accountKeyJwk ? { accountKeyJwk } : {}),
    ...(accountKeyCert ? { accountKeyCert } : {}),
    ...(accountKeySignature ? { accountKeySignature } : {}),
  };
}

/**
 * 4458y: the payload the server reads — the name emptied in its place, no
 * AL-ID (366x/366d; the core's people part `pairing`, question `strip`).
 */
export function serverVisiblePayload(full: ContactSharePayload): ContactSharePayload {
  return JSON.parse(peopleAsk<string>('pairing', { q: 'strip', payload: JSON.stringify(full) })) as ContactSharePayload;
}

/** 4458y: how long a payload sent to a person (a request, a pairing, a family card) is valid — 24 h, the core's. */
export function sentPayloadTtl(): number {
  return peopleAsk<{ payloadTtl: number }>('pairing', { q: 'tables' }).payloadTtl;
}

export function encodePayload(p: ContactSharePayload): string {
  const json = JSON.stringify(p);
  // btoa kann kein Unicode → erst UTF-8 kodieren
  return btoa(
    new TextEncoder().encode(json).reduce((s, b) => s + String.fromCharCode(b), '')
  );
}

export function decodePayload(encoded: string): ContactSharePayload | null {
  try {
    // atob → UTF-8 dekodieren (Unicode-safe)
    const binary = atob(encoded.trim());
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const p = JSON.parse(new TextDecoder().decode(bytes)) as ContactSharePayload;
    if (
      p.v !== 1 ||
      typeof p.deviceId !== 'string' ||
      typeof p.displayName !== 'string' ||
      !p.publicKeyJwk ||
      typeof p.exp !== 'number' ||
      typeof p.n !== 'string'
    )
      return null;
    // Aufgabe 359: optionale AL-ID nur übernehmen, wenn sie ein nicht-leerer
    // String ist — sonst verwerfen (alte Payloads ohne Feld bleiben gültig).
    //
    // 2943 (H MED 4): normalised here, at the one decode door, so no entry path
    // can carry an un-normalised id further. AND: the AL-ID is a CLAIM of the
    // code's author — nothing in the payload binds it to `publicKeyJwk`, and a
    // server lookup "which AL-ID has this device?" is ruled out (S2: it would
    // tell the server who looks at whom; the directory only answers opted-in
    // entries). Displays mark it as unchecked (`qrScreen.alIdClaimed`); the
    // contact's own profile share over the authenticated 1:1 channel (1187f)
    // is what later confirms or corrects it.
    const alIdNorm = normalizeAlId(p.al_id);
    if (alIdNorm) p.al_id = alIdNorm;
    else delete p.al_id;
    // 454k: optionales Bundle nur durchlassen, wenn es grob die richtige
    // Form hat (Objekt, v===2 seit 3534g). Die echte kryptografische Prüfung macht
    // verifyPeerBundle beim Lernen; hier nur Form-Hygiene, damit kein Müll im
    // Payload hängenbleibt. Alte Payloads ohne Feld bleiben gültig.
    if (
      !p.signalBundle ||
      typeof p.signalBundle !== 'object' ||
      (p.signalBundle as { v?: unknown }).v !== 2
    )
      delete p.signalBundle;
    // 635 (Schicht 2): optionalen Konto-Schlüssel nur durchlassen, wenn er grob die
    // Form eines ECDSA-P-256-JWK hat (Objekt mit Kurven-Feldern). Die echte
    // Bindung macht der Empfänger per TOFU; hier nur Form-Hygiene. Alte Payloads
    // ohne Feld bleiben gültig.
    const ak = p.accountKeyJwk as { kty?: unknown; crv?: unknown; x?: unknown; y?: unknown } | undefined;
    if (!ak || typeof ak !== 'object' || ak.kty !== 'EC' || ak.crv !== 'P-256' || typeof ak.x !== 'string' || typeof ak.y !== 'string')
      delete p.accountKeyJwk;
    // 1559: die Beglaubigung ist ein String oder sie ist nicht da. Ohne
    // Konto-Schlüssel trägt sie nichts (sie beglaubigt ja genau ihn) und fliegt
    // mit raus — die echte Prüfung macht `provenAccountAnchor` beim Binden,
    // hier steht nur Form-Hygiene. Alte Payloads ohne Feld bleiben gültig.
    if (typeof p.accountKeyCert !== 'string' || !p.accountKeyCert || !p.accountKeyJwk)
      delete p.accountKeyCert;
    if (typeof p.accountKeySignature !== 'string' || !p.accountKeySignature || !p.accountKeyJwk)
      delete p.accountKeySignature;
    return p;
  } catch {
    return null;
  }
}

/**
 * Registriert einen Kurzcode auf dem Signaling-Server (TTL 5 Min).
 *
 * 366x (Grundsatz „Server nur Ciphertext"): Der Anzeige-Name (und die kurze
 * AL-ID) des Anzeigers liegen NICHT im Klartext beim Server. Der Client erzeugt
 * den Code selbst, leitet daraus einen symmetrischen Schlüssel ab und sealt die
 * Namensfelder (`enc:sc1:`-Blob, short-code-crypto.ts — 2943: der Code geht im
 * selben Aufruf im Klartext mit, der Server KÖNNTE also entsiegeln; es hält den
 * Namen nur aus der Code-Tabelle heraus). Der server-sichtbare
 * `payload` trägt nur Arego-ID + Public-Key (+ Signal-Bundle, für Signatur-/
 * Eigentümer-Prüfung beim späteren Sym-Pairing und 454k), KEINEN Namen.
 *
 * Schlüsseltausch (Aras-Entscheidung 554): Der Public-Key reist im server-
 * sichtbaren Payload im KLARTEXT — er ist nicht geheim und wird beim Verbinden
 * über den P2P-Handshake bestätigt (4.18). Kein MITM-Anker bewusst (kein
 * Schlüssel-Verschließen, keine Prüfsumme, kein Fingerabdruck, kein PAKE): bei der
 * WebView-Architektur kommt der Client-Code ohnehin vom Server; ein Anker brächte
 * keinen realen Zusatznutzen, verkomplizierte den Kontaktaufbau aber.
 *
 * Die kurze AL-ID wandert immer in den Blob — sie ist öffentlich (eine
 * Empfehlung trägt sie ebenso); die frühere Feld-Freigabe ging mit dem
 * öffentlichen Verzeichnis. Der Anzeige-Name reist immer mit (er ist das, als was der Kontakt erscheint),
 * aber eben nur noch verschlüsselt für den Einlöser.
 *
 * Code-Kollision: der Client wählt den Code zufällig (32^6 Raum); der Server
 * weist eine seltene Kollision mit 409 ab, dann probieren wir einen neuen Code.
 */
export interface RegisteredShortCode {
  /** Die sechs Zeichen — zum Vorlesen und im QR. */
  code: string;
  /**
   * 1349e: Der Anwesenheits-Nachweis für den QR, oder null bei einem Server aus
   * der Zeit davor. Null heißt: der QR trägt nur den Code, und ein Scan wird
   * dann wie ein getippter Code behandelt.
   */
  presence: string | null;
}

/**
 * 2941i — Warum das Registrieren scheiterte. Vorher hieß jede Absage
 * „Server nicht erreichbar", auch wenn er sehr wohl antwortete: ohne Sitzung
 * (401, das Gerät ist noch nicht angemeldet), gebremst (429) oder gestört (5xx).
 *  - `offline`     keine Antwort — Netz oder Server weg.
 *  - `retry-later` der Server hat geantwortet, aber gerade nicht angenommen.
 */
export class ShortCodeRegisterError extends Error {
  /** 6324: for `offline`, what the network said on the last ask (e.g. iOS „Load failed"). */
  constructor(readonly reason: 'offline' | 'retry-later', readonly detail = '') {
    super(reason === 'offline' ? 'Signaling-Server nicht erreichbar' : 'Kurzcode gerade nicht angenommen');
  }
}

/**
 * 6324: the pauses before a code POST that got no HTTP answer at all is sent
 * again. The iPhone's own code went red once on a bare network error (12.12,
 * the scenarios before and after green) — a short gap is no reason to show
 * „Server nicht erreichbar" on the QR card. The same code goes again: had the
 * first one arrived after all, the 409 draws a fresh one (as 3632 does for
 * the node code). An answer of any status counts at once.
 */
const SHORT_CODE_RESEND_PAUSES_MS: readonly number[] = [1500, 4000];

export async function registerShortCode(payload: ContactSharePayload): Promise<RegisteredShortCode> {
  const { mintIssuedPairingKey } = await loadPairingOffers();
  // 3202ab: on a keystore device, the key the redeemer seals my pairing to.
  const sealCert = await ownSealCertFor(payload.deviceId);
  const sealedContent = {
    displayName: payload.displayName,
    // The short AL-ID always travels (it is public; a recommendation carries it too).
    ...(payload.al_id ? { al_id: payload.al_id } : {}),
    // 1859: the pairing secret of this code. Whoever redeems the code proves it
    // in his pairing, and only then does this device connect (`pairing-offers.ts`).
    // Sealed with the code like the name — the server never sees it.
    pairing_key: mintIssuedPairingKey(),
    ...(sealCert ? { seal_cert: sealCert } : {}),
  };
  // Server-sichtbarer Payload OHNE Namen: nur Arego-ID + Pubkey (+ Signal-Bundle).
  const encodedPublic = encodePayload(serverVisiblePayload(payload));

  // Bis zu 5 Versuche bei (sehr seltener) Code-Kollision.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateClientCode();
    const sealed = await encryptStringWithCode(code, JSON.stringify(sealedContent));
    let res: Response | null = null;
    let lastNetError = '';
    for (let ask = 0; res === null; ask++) {
      const token = getSessionToken();
      try {
        res = await fetch('/code', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'x-session-token': token } : {}),
          },
          body: JSON.stringify({ code, payload: encodedPublic, sealed }),
        });
      } catch (err) {
        lastNetError = err instanceof Error ? err.message : String(err);
        if (ask >= SHORT_CODE_RESEND_PAUSES_MS.length) {
          throw new ShortCodeRegisterError('offline', `${ask + 1}× ${lastNetError}`);
        }
        await new Promise((resolve) => setTimeout(resolve, SHORT_CODE_RESEND_PAUSES_MS[ask]));
      }
    }
    if (res.status === 409) continue; // Kollision → neuer Code
    if (!res.ok) throw new ShortCodeRegisterError('retry-later');
    const { code: returned, presence } = await res.json();
    return {
      code: (returned as string) ?? code,
      presence: typeof presence === 'string' && PRESENCE_PROOF_RE.test(presence) ? presence : null,
    };
  }
  throw new ShortCodeRegisterError('retry-later');
}

/**
 * 1349e — Warum ein Einlösen nicht geklappt hat. Vorher gab es dafür genau zwei
 * Antworten: `null` und eine geworfene Ausnahme — und der Scanner machte aus
 * beidem „unbekannter Code" samt Roh-Text, als hätte man etwas Fremdes
 * gescannt. Das ist ein „geht nicht" ohne Grund (**P14**), und es war der
 * sichtbare Teil des Befunds aus 1349d.
 *
 * Die vier Gründe sind danach geschnitten, was der Mensch damit anfangen kann:
 *  - `not-found`      abgelaufen, schon benutzt, oder für den Tipp-Weg nie da
 *                     gewesen (QR-gebundener Code) → neuen Code zeigen lassen.
 *  - `in-person-only` der getippte Weg steht diesem Konto nicht offen, der
 *                     gescannte schon → zusammen hinsetzen und scannen.
 *  - `blocked`        eine Absage, die der Mensch nicht selbst auflösen kann.
 *  - `offline`        Server nicht erreichbar → später noch einmal.
 *  - `retry-later`    2941i: der Server antwortete, nahm aber gerade nicht an —
 *                     ohne Sitzung (401), gebremst (429) oder gestört (5xx).
 *                     Vorher hieß das `offline` („Prüfe deine Verbindung"),
 *                     obwohl die Verbindung stand.
 */
export type ShortCodeRedeemResult =
  | { ok: true; payload: ContactSharePayload; inPerson: boolean }
  | { ok: false; reason: 'not-found' | 'in-person-only' | 'blocked' | 'offline' | 'retry-later' };

/**
 * Löst einen Kurzcode ein — gibt das Payload zurück und löscht den Code
 * serverseitig (single-use).
 *
 * Schlüsseltausch (Aras-Entscheidung 554): Der Public-Key kommt aus dem
 * server-sichtbaren Klartext-Payload (er ist nicht geheim). Kein MITM-Anker — die
 * ID↔Schlüssel-Bindung prüft der Aufrufer lokal (454r, `isKeySelfCertifying`),
 * die geprüfte Linie steht beim Verbinden über den P2P-Handshake (4.18). 366x:
 * nur die Namensfelder werden aus dem mit dem Code abgeleiteten Schlüssel
 * entsiegelt (Server sieht den Namen nie im Klartext).
 */
export async function redeemShortCode(
  code: string,
  presence?: string | null,
): Promise<ShortCodeRedeemResult> {
  const normalized = code.toUpperCase().replace(/\s/g, '');
  if (normalized.length !== 6) return { ok: false, reason: 'not-found' };

  const redeemToken = getSessionToken();
  let res: Response;
  try {
    res = await fetch(`/code/${normalized}`, {
      headers: {
        ...(redeemToken ? { 'x-session-token': redeemToken } : {}),
        // 1349e: Der Nachweis reist als Kopfzeile, nicht in der Adresse — eine
        // Adresse landet in jedem Zugriffs-Protokoll auf dem Weg, und der
        // Nachweis ist fünf Minuten lang der Schlüssel zu diesem Code.
        ...(presence && PRESENCE_PROOF_RE.test(presence) ? { 'x-arego-presence': presence } : {}),
      },
    });
  } catch {
    return { ok: false, reason: 'offline' };
  }
  if (res.status === 404) return { ok: false, reason: 'not-found' };
  if (res.status === 403) {
    // Nur EIN 403 ist für den Menschen auflösbar: der getippte Weg steht ihm
    // nicht offen, der gescannte schon. Alles andere kann er nicht selbst
    // beheben und heißt darum auch nicht so (P14).
    let feature = '';
    try { feature = (await res.json())?.feature ?? ''; } catch { /* kein JSON — dann generisch */ }
    return { ok: false, reason: feature === 'contact:code-redeem' ? 'in-person-only' : 'blocked' };
  }
  if (!res.ok) return { ok: false, reason: 'retry-later' };

  const { payload, sealed } = await res.json();
  const p = decodePayload(payload);
  if (!p) return { ok: false, reason: 'not-found' };
  // 366x: Namensfelder aus dem mit dem Code abgeleiteten Schlüssel entsiegeln.
  // Alt-Codes ohne `sealed` tragen den Namen weiter im Payload-Klartext.
  if (typeof sealed === 'string' && sealed) {
    try {
      const json = await decryptStringWithCode(normalized, sealed);
      const parsed = JSON.parse(json) as { displayName?: unknown; al_id?: unknown; pairing_key?: unknown; seal_cert?: unknown };
      if (typeof parsed.displayName === 'string' && parsed.displayName) p.displayName = parsed.displayName;
      // 2943 (H MED 4): same normalisation as the decode door (a claim, see there).
      const sealedAlId = normalizeAlId(parsed.al_id);
      if (sealedAlId) p.al_id = sealedAlId;
      // 1859: kept for the issuer — the pairing sent to him proves it. A code of
      // an older app has none; the pairing then arrives there without proof.
      (await loadPairingOffers()).rememberRedeemedPairingKey(p.deviceId, parsed.pairing_key);
      // 3202ab: learned (checked against the issuer's own key) BEFORE the pairing
      // goes out — sealed to the identity key, a keystore issuer could not open
      // the proof, and dropped the pairing as one without evidence.
      if (parsed.seal_cert) {
        const { learnSealCert } = await import('@/app/lib/learned-identity-keys');
        await learnSealCert(p.deviceId, p.publicKeyJwk, parsed.seal_cert).catch(() => false);
      }
    } catch {
      /* Blob unlesbar (falscher/abweichender Code) → Payload-Werte behalten. */
    }
  }
  // 1349e: `inPerson` sagt dem Aufrufer, ob dieser Kontakt aus einem Scan VOR
  // ORT kam. Daran hängt mehr als eine Beschriftung: nur ein bewiesener Scan
  // darf durch die Mauer für Konten ohne Stufe (2.5.1a) — ein getippter Code
  // nicht. Der Server hat den Nachweis geprüft; hier steht nur, ob wir einen
  // mitgeschickt haben, und ohne gültigen Nachweis hätte er bei einem
  // QR-gebundenen Code gar nicht geantwortet.
  return { ok: true, payload: p, inPerson: !!presence && PRESENCE_PROOF_RE.test(presence) };
}

/**
 * Leitet eine deterministische P2P Room-ID aus zwei Arego-IDs ab.
 * Beide Seiten berechnen dieselbe ID unabhängig voneinander.
 */
export function deriveRoomId(deviceIdA: string, deviceIdB: string): string {
  return [deviceIdA, deviceIdB].sort().join(':');
}
