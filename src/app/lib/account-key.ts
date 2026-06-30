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
import { getDeviceSync, type DeviceSyncEvent, type AccountKeyRecord } from "@/app/lib/device-sync";
import { ACCOUNT_DEVICES_UPDATED_EVENT } from "@/app/lib/account-devices";

export type { AccountKeyRecord };

const ACCOUNT_KEY_STORE = "aregoland_account_key";

/**
 * Marker des Geräte-Sync: „dieses Gerät wurde gerade frisch verknüpft und hat noch
 * KEINEN Erst-Schnappschuss bekommen" (gesetzt vom Pairing-Flow, gelöscht beim ersten
 * empfangenen Schnappschuss — device-sync.ts `NEEDS_INITIAL_SNAPSHOT_KEY`). Solange er
 * steht, erzeugen wir KEINEN eigenen Konto-Schlüssel: der echte, schon vorhandene
 * Konto-Schlüssel kommt gleich per `account_key_snapshot` vom Geschwistergerät. Würde
 * das frische Gerät vorher einen eigenen (Wegwerf-)Schlüssel erzeugen, könnte ein in
 * genau diesem Fenster gekoppelter Kontakt an den später konvergenz-verdrängten
 * Schlüssel gebunden werden.
 */
const FRESHLY_PAIRED_MARKER = "aregoland_device_sync_needs_initial";

function isAwaitingInitialSync(): boolean {
  try { return localStorage.getItem(FRESHLY_PAIRED_MARKER) === "1"; }
  catch { return false; }
}

function nowIso(): string {
  return new Date().toISOString();
}

function loadStored(): AccountKeyRecord | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(ACCOUNT_KEY_STORE) ?? "null");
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

function saveStored(rec: AccountKeyRecord): void {
  try { localStorage.setItem(ACCOUNT_KEY_STORE, JSON.stringify(rec)); } catch { /* Quota */ }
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
  saveStored(rec);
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

/** Kündigt den eigenen Konto-Schlüssel an alle verknüpften Geräte an (E2E, server-blind). */
function announceAccountKey(rec: AccountKeyRecord): void {
  getDeviceSync()
    .broadcast({ type: "account_key", key: rec, ts: nowIso() })
    .catch(() => {});
}

/**
 * Übernimmt einen über den Geräte-Sync empfangenen Konto-Schlüssel per Konvergenz
 * (ältester gewinnt). Wechselt der lokale Schlüssel dadurch, werden die geteilten
 * Geräte-Listen neu signiert/geteilt (Event {@link ACCOUNT_DEVICES_UPDATED_EVENT}).
 */
function mergeAccountKey(incoming: AccountKeyRecord | null | undefined): void {
  if (
    !incoming ||
    !incoming.publicKeyJwk ||
    !incoming.privateKeyJwk ||
    typeof incoming.createdAt !== "string"
  ) {
    return;
  }
  const local = loadStored();
  if (local && accountPublicKeyMatches(local.publicKeyJwk, incoming.publicKeyJwk)) return; // gleich → nichts
  if (!incomingWins(incoming, local)) {
    // Unser Schlüssel ist der stabilere → das andere Gerät übernimmt UNSEREN beim
    // nächsten Treffen. Hier nichts ändern, aber unseren Stand erneut ankündigen,
    // damit die Konvergenz auch ohne weiteren Auslöser greift.
    if (local) announceAccountKey(local);
    return;
  }
  const rec: AccountKeyRecord = {
    publicKeyJwk: incoming.publicKeyJwk,
    privateKeyJwk: incoming.privateKeyJwk,
    createdAt: incoming.createdAt,
  };
  saveStored(rec);
  // Geteilte Geräte-Listen mit dem (neuen) Konto-Schlüssel neu signieren + teilen.
  try { window.dispatchEvent(new Event(ACCOUNT_DEVICES_UPDATED_EVENT)); } catch { /* SSR/Tests */ }
}

/** Löscht den lokalen Konto-Schlüssel — beim vollständigen Account-Reset. */
export function deleteAccountKey(): void {
  localStorage.removeItem(ACCOUNT_KEY_STORE);
}

// ── Init: Geräte-Sync-Listener registrieren (idempotent) ──────────────────────

let accountKeyWired = false;

export function initAccountKeySync(): void {
  if (accountKeyWired) return;
  accountKeyWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event: DeviceSyncEvent) => {
    switch (event.type) {
      case "account_key": {
        mergeAccountKey(event.key);
        break;
      }
      case "account_key_snapshot": {
        mergeAccountKey(event.key);
        break;
      }
      case "request_snapshot": {
        const rec = loadStored();
        sync.broadcast({ type: "account_key_snapshot", key: rec, ts: nowIso() }).catch(() => {});
        break;
      }
    }
  });

  // Eigenen Schlüssel sicherstellen (erzeugt + kündigt an, falls noch keiner da ist).
  void ensureAccountKey().catch(() => {});
}
