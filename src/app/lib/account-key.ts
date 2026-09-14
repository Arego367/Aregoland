/**
 * Konto-Schlüssel — der stabile Identitäts-Anker einer PERSON, gerätübergreifend
 * (Schicht 2 von Aufgabe 635, der Dauerfix).
 *
 * Problem (Wurzel hinter #24/#25/#26/611): Ein Kontakt fror bisher GENAU EINE
 * Geräte-Kennung ein. Wanderte die lebende Identität der Person auf ein anderes
 * Gerät (oder wurde das alte zum toten Husk), war die Person still unerreichbar.
 * Die stabile Identität MUSS das Konto sein, nicht ein einzelnes Gerät.
 *
 * Lösung: Jedes Konto hat EIN eigenes ECDSA-P-256-Schlüsselpaar (Eigenbau über die
 * Plattform-WebCrypto, KEINE Fremd-Abhängigkeit — dieselben Primitive wie die
 * Geräte-Identität, {@link crypto}). Der Kontakt wird an den ÖFFENTLICHEN
 * Konto-Schlüssel gebunden (Trust-on-first-use beim Erst-Koppeln, im QR/Koppel-Code);
 * ab dann legt die Gegenseite bei JEDEM P2P-Treffen ihre aktuelle, mit dem
 * Konto-Schlüssel signierte Geräte-Liste vor ({@link device-roster-share}). Der
 * Empfänger prüft die Signatur gegen den gespeicherten Konto-Schlüssel und
 * aktualisiert die Geräte lokal → der Kontakt friert nie wieder ein.
 *
 * EISERNE REGEL: Der Server bleibt BLIND. Der Konto-Schlüssel (privat + öffentlich)
 * reist NUR P2P E2E über den aus dem EUDI-Hash abgeleiteten, server-blinden
 * Geräte-Sync-Kanal zu den EIGENEN weiteren Geräten ({@link device-sync}) — wie die
 * Cloud-Zugangsdaten (486k). Der öffentliche Schlüssel reist zusätzlich authentisch
 * im Koppel-Payload zur Gegenseite. Nichts davon liegt auf dem Server.
 *
 * Konvergenz: Erzeugen mehrere eigene Geräte je einen Schlüssel, bevor sie sich das
 * erste Mal treffen, gewinnt der ÄLTESTE (`createdAt`, bei Gleichstand der
 * lexikografisch kleinere öffentliche Schlüssel) — alle Geräte konvergieren
 * deterministisch auf EINEN stabilen Konto-Schlüssel.
 */

import { generateIdentityKeyPair, exportKeyPairAsJWK, signData } from "@/app/auth/crypto";
import { registerSyncPot, syncUpsert, definePot } from "@/app/lib/sync-engine";
import { ACCOUNT_DEVICES_UPDATED_EVENT } from "@/app/lib/account-devices";
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

/**
 * Konto-Schlüssel (Aufgabe 635, Schicht 2) — der stabile, gerätübergreifende
 * Identitäts-Anker einer Person. ECDSA-P-256-Schlüsselpaar (privat + öffentlich als
 * JWK); der private Teil reist NUR über den E2E-Geräte-Sync zu den eigenen
 * weiteren Geräten. `createdAt` (ISO) trägt die Konvergenz (ältester gewinnt).
 */
export interface AccountKeyRecord {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
}

const ACCOUNT_KEY_STORE = localKey("aregoland_account_key", { travels: "pot", pot: "account_key" });
/** Topf-Name am gemeinsamen Daten-Verteiler (Singleton mit fester ID). */
const POT_ACCOUNT_KEY = definePot<AccountKeyRecord>("account_key");
const ACCOUNT_KEY_ID = "v";

/**
 * Marker des Geräte-Sync: „dieses Gerät wurde gerade frisch verknüpft und hat noch
 * KEINEN Erst-Schnappschuss bekommen" (gesetzt vom Pairing-Flow, gelöscht beim ersten
 * empfangenen Voll-Stand — device-sync.ts `NEEDS_INITIAL_SNAPSHOT_KEY`). Solange er
 * steht, erzeugen wir KEINEN eigenen Konto-Schlüssel: der echte, schon vorhandene
 * Konto-Schlüssel kommt gleich mit dem Voll-Stand vom Geschwistergerät. Würde
 * das frische Gerät vorher einen eigenen (Wegwerf-)Schlüssel erzeugen, könnte ein in
 * genau diesem Fenster gekoppelter Kontakt an den später konvergenz-verdrängten
 * Schlüssel gebunden werden.
 */
const FRESHLY_PAIRED_MARKER = "aregoland_device_sync_needs_initial";

function isAwaitingInitialSync(): boolean {
  try { return readLocal(FRESHLY_PAIRED_MARKER) === "1"; }
  catch { return false; }
}

function nowIso(): string {
  return new Date().toISOString();
}

function loadStored(): AccountKeyRecord | null {
  try {
    const parsed = JSON.parse(readLocal(ACCOUNT_KEY_STORE) ?? "null");
    if (
      parsed &&
      typeof parsed === "object" &&
      parsed.publicKeyJwk &&
      parsed.privateKeyJwk &&
      typeof parsed.createdAt === "string"
    ) {
      return parsed as AccountKeyRecord;
    }
  } catch {
    /* defekt → null */
  }
  return null;
}

/**
 * Ablegen — und ehrlich zurueckgeben, ob es geklappt hat (1409m).
 *
 * Hier haengt mehr dran als ein verlorener Eintrag: Der Konto-Schluessel hat
 * eine PRIVATE Haelfte. Was nicht abgelegt wurde, lebt nur im Arbeitsspeicher
 * und ist beim naechsten Start weg — angekuendigt haben wir ihn dann trotzdem,
 * ein Geschwistergeraet uebernimmt ihn per Konvergenz, und dieses Geraet
 * erzeugt beim Neustart einen ZWEITEN. Darum liest jeder Aufrufer das Ergebnis.
 */
function saveStored(rec: AccountKeyRecord): boolean {
  return writeLocal(ACCOUNT_KEY_STORE, JSON.stringify(rec));
}

/**
 * Kanonischer Vergleichs-String eines öffentlichen ECDSA-Schlüssels (nur die
 * fachlichen Kurven-Felder, feste Reihenfolge). Grundlage für Gleichheits-Test
 * (TOFU-Abgleich) und Konvergenz-Tiebreak.
 */
function canonicalPublicJwk(jwk: JsonWebKey | null | undefined): string {
  if (!jwk) return "";
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

/** Ob zwei öffentliche Konto-Schlüssel dieselbe Identität sind (TOFU-Abgleich). */
export function accountPublicKeyMatches(
  a: JsonWebKey | null | undefined,
  b: JsonWebKey | null | undefined,
): boolean {
  const ca = canonicalPublicJwk(a);
  return ca !== "" && ca === canonicalPublicJwk(b);
}

/** Konvergenz: ist `incoming` der „stabilere" Schlüssel als `local`? (ältester gewinnt) */
function incomingWins(incoming: AccountKeyRecord, local: AccountKeyRecord | null): boolean {
  if (!local) return true;
  const ti = Date.parse(incoming.createdAt);
  const tl = Date.parse(local.createdAt);
  if (Number.isFinite(ti) && Number.isFinite(tl) && ti !== tl) return ti < tl; // älter gewinnt
  // Gleichstand (oder unparsbar): deterministischer Tiebreak über den Public-Key.
  return canonicalPublicJwk(incoming.publicKeyJwk) < canonicalPublicJwk(local.publicKeyJwk);
}

/**
 * Stellt sicher, dass ein Konto-Schlüssel existiert. Fehlt er, wird einer erzeugt,
 * lokal abgelegt UND an die eigenen weiteren Geräte angekündigt. Idempotent — ein
 * bereits vorhandener Schlüssel bleibt unangetastet. Wird einmal beim App-Start
 * gerufen ({@link initAccountKeySync}), damit der synchrone Lese-Pfad
 * ({@link getAccountPublicKeyJwk}, genutzt im sync `createSharePayload`) gefüllt ist.
 */
export async function ensureAccountKey(): Promise<AccountKeyRecord | null> {
  const existing = loadStored();
  if (existing) return existing;
  // Frisch verknüpftes Gerät: NICHT erzeugen — der echte Konto-Schlüssel kommt per
  // Erst-Schnappschuss vom Geschwistergerät (kein Wegwerf-Schlüssel, kein falsch
  // gebundener Kontakt im Sync-Fenster). Bis dahin reisen Koppel-Payload + Geräte-
  // Liste ohne Konto-Bindung (graceful: TOFU lernt den Schlüssel später nach).
  if (isAwaitingInitialSync()) return null;
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const rec: AccountKeyRecord = { publicKeyJwk, privateKeyJwk, createdAt: nowIso() };
  // Erneut prüfen — ein paralleler Sync könnte zwischenzeitlich einen (älteren)
  // Schlüssel eingespielt haben; dann den behalten.
  const raceWinner = loadStored();
  if (raceWinner) return raceWinner;
  // Nichts abgelegt ⇒ nichts angekuendigt (1409m). Der Rueckgabewert `null` ist
  // ein Zustand, den die Aufrufer schon kennen — genau derselbe wie beim frisch
  // gekoppelten Geraet oben: Koppel-Payload und Geraete-Liste reisen bis auf
  // Weiteres ohne Konto-Bindung, TOFU lernt den Schluessel spaeter nach. Das
  // Erzeugte liegt auf dem Nachhol-Brett; geht spaeter wieder etwas hinein,
  // landet es dort und reist beim naechsten Zustands-Austausch von selbst mit
  // (`readState`).
  if (!saveStored(rec)) return null;
  announceAccountKey(rec);
  return rec;
}

/** Der ÖFFENTLICHE Konto-Schlüssel (synchron). Null, solange keiner existiert. */
export function getAccountPublicKeyJwk(): JsonWebKey | null {
  return loadStored()?.publicKeyJwk ?? null;
}

/**
 * Signiert Daten mit dem PRIVATEN Konto-Schlüssel (rohe ECDSA-Signatur, Base64).
 * Null, wenn kein Schlüssel existiert oder das Signieren scheitert (graceful: der
 * Aufrufer sendet dann ohne Konto-Bindung, der bereits authentifizierte 1:1-Kanal
 * trägt wie bisher).
 */
export async function signWithAccountKey(data: string): Promise<string | null> {
  const rec = loadStored();
  if (!rec) return null;
  try {
    return await signData({ keyType: "jwk", privateKeyJwk: rec.privateKeyJwk }, data);
  } catch {
    return null;
  }
}

/**
 * Salz der Ableitung unten. Fest und eigen — es trennt diese Familie von jeder
 * anderen HKDF-Kette in der App (`eudi-recovery.ts`, `short-code-crypto.ts`).
 */
const DERIVE_SALT = "aregoland/account-key/derive/v1";

/**
 * Ein STABILER, GEHEIMER Wert, abgeleitet aus dem Konto-Schlüssel — HKDF-SHA-256,
 * je `info` eine eigene Domäne. Null, wenn dieses Gerät (noch) keinen
 * Konto-Schlüssel hat.
 *
 * WOFÜR ES DAS GIBT (1450, Card 11.36). Der Gruppen-Umzug brauchte eine
 * Ziel-Kennung, auf die ALLE Geräte eines Kontos unabhängig voneinander kommen —
 * sonst zöge jedes Gerät dieselbe Gruppe auf eine eigene neue Kennung. Gewürfelt
 * geht das nicht, und aus etwas Öffentlichem abgeleitet auch nicht: die alte
 * Gruppen-Kennung kennt jedes Mitglied, ein Hash darüber wäre vorhersagbar. Der
 * Konto-Schlüssel ist genau das Richtige dafür — auf jedem eigenen Gerät
 * derselbe (E2E-Geräte-Sync), und außerhalb des Kontos hat ihn niemand.
 *
 * WARUM ES HIER STEHT UND NICHT BEIM AUFRUFER. Der private Teil verlässt dieses
 * Modul nicht (**S3**): der Aufrufer bekommt Bytes, nie den Schlüssel. Eine
 * Ableitung, für die man erst den privaten Teil herausreichen muss, wäre eine
 * Tür, die beim nächsten Aufrufer offen stehen bleibt.
 *
 * WARUM DAS DEN SCHLÜSSEL NICHT SCHWÄCHT. HKDF-Extract ist eine
 * Pseudozufalls-Funktion: aus dem Ergebnis lässt sich der Eingang nicht
 * zurückrechnen, und ein Ergebnis sagt nichts über ein anderes (getrennte
 * `info`). Der abgeleitete Wert darf darum öffentlich werden — er steht im
 * Gruppen-Umzug sogar in einer Kennung, die jedes Mitglied sieht.
 *
 * ALS EINGANG DIENT DIE BASE64URL-FORM des privaten Skalars, nicht der dekodierte
 * Wert. Für HKDF ist beides gleich gut (es zählt der Zufall im Eingang, nicht
 * seine Kodierung), und es spart eine weitere Base64url-Dekodierung in einem
 * Modul, das heute nichts dergleichen importiert — die vierte Kopie derselben
 * sechs Zeilen wäre teurer als der Verzicht.
 */
export async function deriveFromAccountKey(
  info: string,
  byteLength: number,
): Promise<Uint8Array | null> {
  const d = loadStored()?.privateKeyJwk?.d;
  if (typeof d !== "string" || !d) return null;
  if (!info || !Number.isInteger(byteLength) || byteLength <= 0 || byteLength > 64) return null;
  try {
    const enc = new TextEncoder();
    const ikm = await crypto.subtle.importKey("raw", enc.encode(d), "HKDF", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: enc.encode(DERIVE_SALT), info: enc.encode(info) },
      ikm,
      byteLength * 8,
    );
    return new Uint8Array(bits);
  } catch {
    return null;
  }
}

/** Kündigt den eigenen Konto-Schlüssel an alle verknüpften Geräte an (E2E, server-blind). */
function announceAccountKey(rec: AccountKeyRecord): void {
  syncUpsert(POT_ACCOUNT_KEY, rec);
}

/**
 * Übernimmt einen über den Geräte-Sync empfangenen Konto-Schlüssel per Konvergenz
 * (ältester gewinnt — bewusst NICHT Last-Write-Wins). Wechselt der lokale
 * Schlüssel dadurch, werden die geteilten Geräte-Listen neu signiert/geteilt
 * (Event {@link ACCOUNT_DEVICES_UPDATED_EVENT}). True = übernommen.
 */
function mergeAccountKey(incoming: AccountKeyRecord | null | undefined): boolean {
  if (
    !incoming ||
    !incoming.publicKeyJwk ||
    !incoming.privateKeyJwk ||
    typeof incoming.createdAt !== "string"
  ) {
    return false;
  }
  const local = loadStored();
  if (local && accountPublicKeyMatches(local.publicKeyJwk, incoming.publicKeyJwk)) return false; // gleich → nichts
  if (!incomingWins(incoming, local)) {
    // Unser Schlüssel ist der stabilere → das andere Gerät übernimmt UNSEREN beim
    // nächsten Treffen. Hier nichts ändern, aber unseren Stand erneut ankündigen,
    // damit die Konvergenz auch ohne weiteren Auslöser greift.
    if (local) announceAccountKey(local);
    return false;
  }
  const rec: AccountKeyRecord = {
    publicKeyJwk: incoming.publicKeyJwk,
    privateKeyJwk: incoming.privateKeyJwk,
    createdAt: incoming.createdAt,
  };
  // Nicht abgelegt heisst NICHT uebernommen: sonst signierte dieses Geraet seine
  // Geraete-Listen mit einem Schluessel, der nach dem naechsten Start weg ist.
  // `false` ist hier die harmlose Richtung — der Schluessel kommt beim naechsten
  // Abgleich wieder (1409m).
  if (!saveStored(rec)) return false;
  // Geteilte Geräte-Listen mit dem (neuen) Konto-Schlüssel neu signieren + teilen.
  try { window.dispatchEvent(new Event(ACCOUNT_DEVICES_UPDATED_EVENT)); } catch { /* SSR/Tests */ }
  // 1559: Die alten Nachweise sind mit dem Wechsel wertlos — sie gelten für den
  // Schlüssel, der eben verloren hat ({@link getAccountKeyCertSig} und
  // {@link getAccountDeviceBindingSig} melden sie darum als fehlend). Ohne neue
  // reist der Koppel-Payload ab jetzt ohne Anker, und niemand sähe das.
  ensureAccountAnchorProofsSoon();
  return true;
}

/**
 * 1559: Die zwei Nachweise touch-frei sicherstellen, mit denen der eigene
 * Konto-Schlüssel im Koppel-Payload reist — die Beglaubigung durch den
 * Geräte-Schlüssel (834) und die Geräte-Bindung durch den Konto-Schlüssel
 * selbst. Nur die erste braucht auf einem Fingerabdruck-Konto einen Touch und
 * bleibt hier darum ggf. aus; die zweite geht immer.
 *
 * Dynamisch geladen, weil `account-key-cert.ts` seinerseits von hier den
 * öffentlichen Konto-Schlüssel holt — statisch wäre das ein Ring. Fehler werden
 * geschluckt: ohne Nachweise koppelt alles weiter, es fehlt nur der Anker
 * (benannte Restfläche, siehe `provenAccountAnchor`).
 */
function ensureAccountAnchorProofsSoon(): void {
  void import("@/app/lib/account-key-cert")
    .then(async ({ ensureAccountKeyCert, ensureAccountDeviceBinding }) => {
      await ensureAccountKeyCert({ allowTouch: false });
      await ensureAccountDeviceBinding();
    })
    .catch(() => {});
}

/** Löscht den lokalen Konto-Schlüssel — beim vollständigen Account-Reset. */
export function deleteAccountKey(): void {
  localStorage.removeItem(ACCOUNT_KEY_STORE);
}

// ── Registrierung am Verteiler (idempotent) ───────────────────────────────────
//
// Singleton-Topf mit EIGENER Konvergenz-Regel (ältester gewinnt statt LWW) —
// darum ein voller Topf-Eintrag mit eigenem applyUpsert statt registerSyncedValue.

let accountKeyWired = false;

export function initAccountKeySync(): void {
  if (accountKeyWired) return;
  accountKeyWired = true;

  registerSyncPot<AccountKeyRecord>({
    pot: POT_ACCOUNT_KEY,
    idOf: () => ACCOUNT_KEY_ID,
    updatedAtOf: (rec) => rec.createdAt ?? "",
    applyUpsert: (rec) => mergeAccountKey(rec),
    applyRemove: () => false, // der Anker wird nie per Sync gelöscht
    /**
     * Hier reist auch ein Schluessel mit, der nur auf dem Nachhol-Brett liegt —
     * `loadStored` liest ueber `readLocal`. Das ist Absicht (gepruefte
     * Beobachtung des Testers in 1409z), und es ist NICHT derselbe Fall wie
     * beim Anker-Satz oder der Geraete-Liste:
     *
     * Der Konto-Schluessel ist keine ERLAUBNIS, die jemandem etwas zugesteht,
     * sondern ein Anker, der ueber die Konvergenz „aeltester gewinnt" ohnehin
     * auf allen Geraeten derselbe wird. Und das Brett ueberlebt seit 1445t den
     * Neustart. Geht es doch verloren (kein IndexedDB), erzeugt dieses Geraet
     * einen zweiten — der ist JUENGER und verliert gegen den, den das
     * Geschwistergeraet noch hat; der Erste kommt also zurueck. In beide
     * Richtungen laeuft nichts auseinander.
     *
     * Die LIVE-Ankuendigung geht trotzdem nicht hinaus, wenn nichts liegt
     * ({@link ensureAccountKey} meldet dann `null`) — das war der gemessene
     * Schaden aus 1409l, und der ist zu.
     */
    readState: () => {
      const rec = loadStored();
      return rec ? [rec] : [];
    },
  });

  // Eigenen Schlüssel sicherstellen (erzeugt + kündigt an, falls noch keiner da ist).
  //
  // 1559: und ihn im selben Zug belegen. `createSharePayload` ist synchron und
  // liest die zwei Nachweise aus dem localStorage — sie müssen also schon
  // daliegen, wenn jemand seinen QR öffnet oder ein Sym-Pairing hinausgeht.
  // Genau dieselbe Vorsorge wie beim Signal-Bundle-Spiegel (454k). Ohne sie
  // trüge der erste Koppel-Payload nach jeder Neu-Einrichtung keinen Anker, und
  // die Gegenseite bände ihn nicht mehr — der ehrliche Weg verlöre still, was
  // 693 an Anzeige beiträgt.
  void ensureAccountKey().then((rec) => { if (rec) ensureAccountAnchorProofsSoon(); }).catch(() => {});
}
