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

/** Markiert eine Freigabe als gerade erneuert (setzt issuedAt). */
export function markGrantIssued(childId: string, contactId: string): void {
  const list = loadCallGrants().map((g) =>
    g.childId === childId && g.contactId === contactId ? { ...g, issuedAt: Date.now() } : g,
  );
  saveCallGrants(list);
}
