/**
 * Anruf-Erlaubnis-Scheine (84a, Variante A — datensparsam).
 *
 * Problem: Der Signaling-Server darf NICHT wissen, wer mit wem befreundet ist
 * („wer mit wem"-Versprechen). Er kennt nur die Verwalter-Beziehung. Damit ein
 * Anruf-Push ein Kind nur dann weckt, wenn der Anrufer freigegeben ist, signiert
 * der Verwalter beim Freigeben eines Kontakts einen kleinen Schein:
 *   „Kontakt <contact> darf Kind <child> anklingeln, gültig bis <exp>".
 * Der Anrufer legt den Schein beim Anruf-Push vor; der Server prüft NUR die
 * Verwalter-Unterschrift und speichert keine Kontaktliste.
 *
 * Widerruf ohne serverseitige Sperrliste: kurze Gültigkeit + Erneuerung durch das
 * Verwalter-Gerät. Nimmt der Verwalter eine Freigabe zurück, erneuert er den Schein
 * nicht mehr → er läuft ab (spätestens nach PERMIT_TTL_MS).
 *
 * Zwei Rollen, zwei Speicher:
 * - Anrufer-Gerät: empfangene Scheine (`aregoland_call_permits`), beim Anruf vorgelegt.
 * - Verwalter-Gerät: erteilte Freigaben (`aregoland_call_grants`), Basis für die Erneuerung.
 */

import { signData, type SigningKey } from "@/app/auth/crypto";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { recordGuardianAudit } from "@/app/lib/guardian-audit-local";

/** Gültigkeitsdauer eines frisch ausgestellten Scheins: 14 Tage. */
export const PERMIT_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** Erneuern, sobald die letzte Ausstellung älter als 7 Tage ist (Verwalter-Gerät). */
export const PERMIT_RENEW_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

const PERMITS_KEY = "aregoland_call_permits";
const GRANTS_KEY = "aregoland_call_grants";

export interface CallPermit {
  v: 1;
  /** Aregoland-ID des angerufenen Kindes. */
  child: string;
  /** Aregoland-ID des freigegebenen Anrufers (Kontakts). */
  contact: string;
  /** Ablauf-Zeitpunkt als ISO-String. */
  exp: string;
  /** Aregoland-ID des ausstellenden Verwalters. */
  guardian: string;
  /** Base64-ECDSA-Signatur des Verwalters über den kanonischen Schein-String. */
  sig: string;
}

/** Kanonischer String, über den der Verwalter signiert (muss server-seitig 1:1 passen). */
function permitSigningString(child: string, contact: string, exp: string): string {
  return `callpermit:v1:${child}:${contact}:${exp}`;
}

// ── Verwalter-Seite: Schein ausstellen ──────────────────────────────────────

/**
 * Stellt einen frisch signierten Schein aus (Verwalter-Gerät).
 * @param ttlMs Gültigkeitsdauer ab jetzt (Default PERMIT_TTL_MS).
 */
export async function buildCallPermit(
  signingKey: SigningKey,
  guardianId: string,
  childId: string,
  contactId: string,
  ttlMs: number = PERMIT_TTL_MS,
): Promise<CallPermit> {
  const exp = new Date(Date.now() + ttlMs).toISOString();
  const sig = await signData(signingKey, permitSigningString(childId, contactId, exp));
  return { v: 1, child: childId, contact: contactId, exp, guardian: guardianId, sig };
}

// ── Anrufer-Seite: empfangene Scheine speichern + abrufen ────────────────────

export function loadCallPermits(): CallPermit[] {
  try {
    const raw = localStorage.getItem(PERMITS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** Speichert einen empfangenen Schein. Pro (child, guardian) bleibt nur der jüngste. */
export function storeCallPermit(permit: CallPermit): void {
  if (!permit || permit.v !== 1 || !permit.child || !permit.contact || !permit.exp) return;
  const list = loadCallPermits().filter(
    (p) => !(p.child === permit.child && p.guardian === permit.guardian),
  );
  list.push(permit);
  localStorage.setItem(PERMITS_KEY, JSON.stringify(list));
}

/**
 * Liefert einen noch gültigen Schein für den Anruf an `childId` (oder null).
 * Abgelaufene Scheine werden dabei nebenbei aussortiert.
 */
export function getCallPermitFor(childId: string): CallPermit | null {
  const now = Date.now();
  const list = loadCallPermits();
  const valid = list.filter((p) => new Date(p.exp).getTime() > now);
  if (valid.length !== list.length) localStorage.setItem(PERMITS_KEY, JSON.stringify(valid));
  return valid.find((p) => p.child === childId) ?? null;
}

// ── Verwalter-Seite: erteilte Freigaben merken (Basis für Erneuerung) ────────

export interface CallGrant {
  childId: string;
  contactId: string;
  contactDisplayName?: string;
  contactPublicKeyJwk?: JsonWebKey;
  /** Zeitpunkt der letzten Schein-Ausstellung (Unix-ms). */
  issuedAt: number;
}

export function loadCallGrants(): CallGrant[] {
  try {
    const raw = localStorage.getItem(GRANTS_KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveCallGrants(list: CallGrant[]): void {
  localStorage.setItem(GRANTS_KEY, JSON.stringify(list));
}

/** Hält eine erteilte Freigabe fest (idempotent pro child+contact, frischer issuedAt). */
export function recordCallGrant(grant: Omit<CallGrant, "issuedAt"> & { issuedAt?: number }): void {
  if (!grant.childId || !grant.contactId) return;
  const list = loadCallGrants().filter(
    (g) => !(g.childId === grant.childId && g.contactId === grant.contactId),
  );
  list.push({
    childId: grant.childId,
    contactId: grant.contactId,
    contactDisplayName: grant.contactDisplayName,
    contactPublicKeyJwk: grant.contactPublicKeyJwk,
    issuedAt: grant.issuedAt ?? Date.now(),
  });
  saveCallGrants(list);
}

/** Entfernt eine Freigabe — danach erneuert das Verwalter-Gerät den Schein nicht mehr (= Widerruf). */
export function removeCallGrant(childId: string, contactId: string): void {
  saveCallGrants(loadCallGrants().filter((g) => !(g.childId === childId && g.contactId === contactId)));
}

/**
 * 454i: Entfernt ALLE Freigaben dieses Kontakts über ALLE Kinder — fürs Entfernen
 * oder Blockieren eines Kontakts. Die Anruf-Freigabe soll die Kontakt-Beziehung
 * nicht überleben: ist der Kontakt weg, wird kein Schein mehr erneuert. Gibt die
 * entfernten Freigaben zurück (Basis für eine spätere gezielte Widerruf-Zustellung
 * pro Kind). Auf Nicht-Verwalter-Geräten ein No-op (dort gibt es keine Freigaben).
 */
export function removeCallGrantsForContact(contactId: string): CallGrant[] {
  if (!contactId) return [];
  const all = loadCallGrants();
  const removed = all.filter((g) => g.contactId === contactId);
  if (removed.length) saveCallGrants(all.filter((g) => g.contactId !== contactId));
  return removed;
}

/** Markiert eine Freigabe als gerade erneuert (setzt issuedAt). */
export function markGrantIssued(childId: string, contactId: string): void {
  const list = loadCallGrants().map((g) =>
    g.childId === childId && g.contactId === contactId ? { ...g, issuedAt: Date.now() } : g,
  );
  saveCallGrants(list);
}

// ── Verwalter-Freigabe ans Kind pushen (gemeinsamer Pfad) ────────────────────

/**
 * Gibt einen Kontakt beim Kind frei: signiert die Freigabe, stellt den
 * Anruf-Erlaubnis-Schein (84a) aus, merkt die Freigabe lokal (Basis für die
 * Erneuerung) und pusht sie über `/child-settings/approve-contact` ans
 * Kind-Gerät (markiert ihn dort guardians-genehmigt).
 *
 * Gemeinsam genutzt von:
 * - Verwalter-Inbox: fremde Anfrage annehmen (FamilyTab).
 * - „Beim Kind einfügen" im Kontakt-Profil (Aufgabe 81) — eigener Kontakt
 *   direkt beim Kind eingesetzt, ohne Umweg über die Inbox.
 *
 * Der Server verifiziert die Verwalter-Signatur und dass `parent_id` ein
 * Verwalter des Kindes ist — die eigentliche Schutzgrenze liegt also serverseitig.
 */
export async function approveContactForChild(args: {
  signingKey: SigningKey;
  guardianId: string;
  childId: string;
  contactDeviceId: string;
  contactDisplayName: string;
  contactPublicKeyJwk?: JsonWebKey | null;
  /**
   * 368c: Identitäts-Public-Key des Kindes (PWCv1-Anker, aus
   * `linked_children[].public_key_jwk`). Damit wird der Kontakt-Anzeigename
   * Ende-zu-Ende fürs Kind verschlüsselt, sodass der Server ihn nicht im
   * Klartext zu sehen bekommt. Fehlt er, wird der Name weggelassen (das Kind
   * fällt auf die Kontakt-ID zurück) — niemals als Klartext gesendet.
   */
  childPublicKeyJwk?: JsonWebKey | null;
}): Promise<void> {
  const { signingKey, guardianId, childId, contactDeviceId, contactDisplayName, contactPublicKeyJwk, childPublicKeyJwk } = args;
  const ts = new Date().toISOString();
  const sig = await signData(signingKey, childId + 'approve_contact' + contactDeviceId + ts);
  const callPermit = await buildCallPermit(signingKey, guardianId, childId, contactDeviceId);
  recordCallGrant({
    childId,
    contactId: contactDeviceId,
    contactDisplayName,
    contactPublicKeyJwk: contactPublicKeyJwk ?? undefined,
  });
  let displayNameEncrypted = '';
  if (childPublicKeyJwk && contactDisplayName) {
    try {
      displayNameEncrypted = await encryptGuardianSettingPayload(childId, childPublicKeyJwk, contactDisplayName);
    } catch {
      displayNameEncrypted = '';
    }
  }
  const resp = await fetch("/child-settings/approve-contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      parent_id: guardianId,
      child_id: childId,
      contact_device_id: contactDeviceId,
      display_name_encrypted: displayNameEncrypted,
      contact_public_key_jwk: contactPublicKeyJwk ?? null,
      call_permit: callPermit,
      signature: sig,
      timestamp: ts,
    }),
  });
  // 368l: Den Klartext-Namen NUR lokal + geräte-synchron festhalten — der Server
  // hält vom Verlauf nur Art + Datum (368g). JOIN über die Server-Audit-ID.
  if (contactDisplayName) {
    try {
      const data = await resp.json();
      if (typeof data?.audit_id === "number") {
        recordGuardianAudit({
          auditId: data.audit_id,
          childId,
          guardianId,
          kategorie: "contact_approval",
          aktion: "approve_contact",
          detail: contactDisplayName,
          zeitstempel: ts,
        });
      }
    } catch { /* keine audit_id lesbar — Anzeige fällt auf reine Art zurück */ }
  }
}
