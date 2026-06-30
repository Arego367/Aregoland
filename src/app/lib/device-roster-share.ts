/**
 * Geräte-Liste teilen — Bau & Prüfung (Multi-Device Phase 2, Aufgabe 506).
 *
 * Verbindet die eigene Konto-Geräte-Liste ({@link account-devices}) mit dem
 * P2P-`device_roster`-Kanal ({@link p2p-manager}): baut die signierte Sende-
 * Nachricht und prüft eingehende Listen, bevor sie pro Kontakt gespeichert werden
 * ({@link contact-device-rosters}).
 *
 * Signatur: über die KANONISCHE Liste (nach deviceId sortiert, nur die fachlichen
 * Felder) + den Versions-Zeitstempel. So errechnen Sender und Empfänger denselben
 * String, unabhängig von Reihenfolge und Pro-Gerät-Zeitstempeln. Die Signatur wird
 * pro Versions-Zeitstempel zwischengespeichert — ein erneutes Teilen beim Verbinden
 * signiert NICHT neu (wichtig für Hardware-Schlüssel, die sonst pro Signatur einen
 * Fingerabdruck-Touch verlangten). Konten, die nur mit Touch signieren könnten,
 * senden bewusst OHNE Signatur: dort tragen der bereits Ende-zu-Ende
 * authentifizierte 1:1-Kanal und die Selbst-Zertifizierung jedes Eintrags die
 * Echtheit (wie beim ungesignten `profile_share`).
 */

import { loadIdentity, getSigningKey, requiresTouchToSign, getVerwalter } from "@/app/auth/identity";
import { signData, verifyAnyIdentitySignature } from "@/app/auth/crypto";
import { getAccountRoster, getShareUpdatedAt, type AccountDevice } from "@/app/lib/account-devices";
import { saveContactRoster } from "@/app/lib/contact-device-rosters";
import { loadContacts, bindContactAccountKey } from "@/app/auth/contacts";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { isMyChild } from "@/app/lib/guardian-children";
import type { DeviceRosterMessage } from "@/app/lib/p2p-manager";

const SIG_CACHE_KEY = "aregoland_account_devices_share_sig";

/**
 * 506: An wen die eigene Konto-Geräte-Liste geteilt werden darf. Nicht nur
 * normale Kontakte (`aregoland_contacts`), sondern AUCH die Verwalter↔Kind-Linie:
 * ein Verwalter teilt seine Geräte-Liste mit seinem verknüpften Kind (das Kind
 * steht in `linked_children`, NICHT in den Kontakten) und ein Kind mit seinen
 * Verwaltern. Ohne das lernt das Kind die Zweitgeräte des Verwalters (z.B. PC)
 * nie kennen und verwirft ihre Nachrichten als „Unbekannt" (4.9-Hardlock) —
 * genau Aras' Symptom „schreibe vom PC ans Kind, kommt nicht an". Die Geräte des
 * Verwalters sind für das Kind ohnehin vertrauenswürdig.
 */
export function isRosterPeer(peerId: string): boolean {
  if (!peerId) return false;
  if (loadContacts().some((c) => c.deviceId === peerId)) return true;
  if (isMyChild(peerId)) return true;               // Verwalter → Kind
  if (getVerwalter().includes(peerId)) return true; // Kind → Verwalter
  return false;
}

/** Deterministische Serialisierung der Liste fürs Signieren/Prüfen. */
function canonicalRoster(devices: AccountDevice[], updatedAt: string): string {
  const sorted = [...devices]
    .map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: d.isMain === true }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  return JSON.stringify({ devices: sorted, updatedAt });
}

interface SigCache { updatedAt: string; signature: string; }

function readSigCache(): SigCache | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(SIG_CACHE_KEY) ?? "null");
    if (parsed && typeof parsed.updatedAt === "string" && typeof parsed.signature === "string") return parsed;
  } catch { /* ignore */ }
  return null;
}

function writeSigCache(cache: SigCache): void {
  try { localStorage.setItem(SIG_CACHE_KEY, JSON.stringify(cache)); } catch { /* Quota */ }
}

/**
 * Baut die eigene `device_roster`-Nachricht für den Versand an einen Kontakt.
 * Liefert null ohne Identität/Geräte. Die Signatur kommt aus dem Cache, solange
 * sich der Versions-Zeitstempel nicht geändert hat; sonst wird einmalig neu
 * signiert (Touch-Konten senden ohne Signatur).
 */
export async function buildMyDeviceRosterMessage(): Promise<DeviceRosterMessage | null> {
  const identity = loadIdentity();
  if (!identity) return null;
  const devices = getAccountRoster();
  if (!devices.length) return null;
  const updatedAt = getShareUpdatedAt();

  const canonical = canonicalRoster(devices, updatedAt);

  let signature = "";
  const cached = readSigCache();
  if (cached && cached.updatedAt === updatedAt) {
    signature = cached.signature;
  } else if (!requiresTouchToSign(identity)) {
    try {
      signature = await signData(getSigningKey(identity), canonical);
      writeSigCache({ updatedAt, signature });
    } catch {
      signature = ""; // Signieren fehlgeschlagen → Kanal-Vertrauen trägt
    }
  }

  // 635 (Schicht 2): die Liste ZUSÄTZLICH mit dem Konto-Schlüssel signieren und den
  // öffentlichen Konto-Schlüssel beilegen. Der Empfänger prüft ihn gegen den beim
  // Kontakt gebundenen Anker (TOFU) — so bleibt die Geräte-Liste vertrauenswürdig,
  // auch wenn das ursprünglich bekannte Gerät tot ist. Software-Schlüssel → kein
  // Touch, frisch je Versand (kein Cache nötig). Fehlt der Konto-Schlüssel (noch
  // nicht erzeugt), bleiben beide Felder weg und der 1:1-Kanal trägt wie bisher.
  const accountKeyJwk = getAccountPublicKeyJwk();
  let accountSignature: string | null = null;
  if (accountKeyJwk) accountSignature = await signWithAccountKey(canonical);

  return {
    _t: "device_roster",
    senderDeviceId: identity.deviceId,
    devices,
    updatedAt,
    signature,
    ...(accountKeyJwk && accountSignature ? { accountKeyJwk, accountSignature } : {}),
  };
}

/**
 * Prüft eine eingehende `device_roster`-Nachricht und gibt die übernehmbaren Geräte
 * zurück (oder null bei Ablehnung). Trägt die Nachricht eine Signatur, MUSS sie
 * gegen den Public-Key des sendenden Geräts (selbst-zertifiziert in der Liste)
 * aufgehen. Ohne Signatur wird der bereits authentifizierte 1:1-Kanal vertraut; die
 * Echtheit jedes Eintrags prüft danach {@link saveContactRoster} per Selbst-Zert.
 */
async function verifyIncoming(msg: DeviceRosterMessage): Promise<boolean> {
  if (!msg.signature) return true; // Kanal-Vertrauen (wie ungesigntes profile_share)
  const senderEntry = msg.devices.find((d) => d.deviceId === msg.senderDeviceId);
  if (!senderEntry || !senderEntry.publicKeyJwk) return false;
  try {
    return await verifyAnyIdentitySignature(
      senderEntry.publicKeyJwk,
      msg.signature,
      canonicalRoster(msg.devices, msg.updatedAt),
    );
  } catch {
    return false;
  }
}

/**
 * 635 (Schicht 2): Lernt den Konto-Schlüssel eines Kontakts per Trust-on-first-use
 * aus einer eingehenden, mit dem Konto-Schlüssel signierten Geräte-Liste.
 *
 * Bewusst NICHT-ablehnend: die Echtheit der GERÄTE-LISTE selbst trägt schon der
 * bereits Ende-zu-Ende authentifizierte 1:1-Kanal (die Pair-Room ist kryptografisch
 * an das bekannte Gerät des Kontakts gebunden) plus die Selbst-Zertifizierung jedes
 * Eintrags ({@link saveContactRoster}). Der Konto-Schlüssel ist der zusätzliche,
 * dauerhafte Identitäts-Anker — er wird nur GELERNT, nie erzwungen:
 *  - Keine Konto-Bindung angeboten (Alt-Client) → nichts lernen.
 *  - Signatur ungültig → nichts lernen (kein Müll binden).
 *  - Kontakt schon gebunden → behalten (TOFU; ein abweichender Schlüssel überschreibt
 *    NIE den ersten — Schutz vor Unterschieben).
 *  - Sonst → den ersten gültig signierten Schlüssel binden (no-op ohne Kontakt-Eintrag,
 *    z.B. Verwalter↔Kind-Linien).
 * Die Geräte-Liste wird in JEDEM Fall normal weiterverarbeitet — ein
 * Konto-Schlüssel-Wechsel (legitime Rotation / Konvergenz) friert einen Kontakt also
 * nie ein.
 */
async function learnAccountKeyFromRoster(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
): Promise<void> {
  if (!msg.accountKeyJwk || !msg.accountSignature) return;
  const stored = loadContacts().find((c) => c.deviceId === contactDeviceId)?.accountKeyJwk;
  if (stored) return; // schon gebunden → TOFU behält den ersten
  let valid = false;
  try {
    valid = await verifyAnyIdentitySignature(
      msg.accountKeyJwk,
      msg.accountSignature,
      canonicalRoster(msg.devices, msg.updatedAt),
    );
  } catch {
    valid = false;
  }
  if (valid) bindContactAccountKey(contactDeviceId, msg.accountKeyJwk);
}

/**
 * Verarbeitet eine eingehende geteilte Geräte-Liste: lernt (TOFU) den Konto-Schlüssel
 * des Kontakts (635), prüft die Geräte-Signatur (falls vorhanden) und speichert die
 * Liste unter der bekannten Geräte-ID des Kontakts. Gibt `true` zurück, wenn
 * gespeichert wurde.
 */
export async function handleIncomingDeviceRoster(
  contactDeviceId: string,
  msg: DeviceRosterMessage,
): Promise<boolean> {
  if (!contactDeviceId) return false;
  await learnAccountKeyFromRoster(contactDeviceId, msg);
  if (!(await verifyIncoming(msg))) return false;
  return saveContactRoster(contactDeviceId, msg.devices, msg.updatedAt);
}
