/**
 * Aregoland — Persönlicher Kontakt-Block auf EUDI-Hash (Aufgabe 418b)
 *
 * Spiegelbild zum Haus-Bann (space-bans.ts), nur ohne Space: blockt ein Nutzer
 * eine Person, hebt dieser Helfer den Block server-seitig auf EUDI-Hash-Ebene —
 * der Server löst den Hash der Ziel-ID auf und speichert ihn, damit ein NEUES
 * oder abgespaltenes Profil derselben Person ebenfalls nicht mehr durchkommt
 * (Kontakt-Anfrage). Der client-seitige Geräte-Block (localStorage
 * `aregoland_blocked` in auth/contacts.ts) bleibt additiv für die lokale
 * Filterung bestehender Kontakte bestehen; dieser Pfad schließt allein das
 * „neues Profil schreibt mich an"-Loch.
 *
 * Privacy-Asymmetrie wie beim Haus: Der Blockierende erfährt den EUDI-Hash der
 * anderen Person NIE — er blockt „dieses Profil" (device_id), der Server
 * übersetzt intern auf den Hash. Fehler werden geschluckt (best-effort): der
 * lokale Block greift sofort, die Server-Spiegelung folgt im Hintergrund und
 * wird beim nächsten Block/Unblock ohnehin erneut versucht.
 */
import { signData } from '@/app/auth/crypto';
import { loadIdentity, getSigningKey } from '@/app/auth/identity';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

/**
 * Hebt den Block für `targetDeviceId` server-seitig auf EUDI-Ebene. Best-effort:
 * liefert true bei Erfolg, false sonst (der lokale Block bleibt davon unberührt).
 */
export async function registerContactBan(targetDeviceId: string): Promise<boolean> {
  const identity = loadIdentity();
  if (!identity || !targetDeviceId || targetDeviceId === identity.deviceId) return false;
  try {
    const timestamp = Date.now();
    const canonical = `contact-ban-set|${identity.deviceId}|${targetDeviceId}|${timestamp}`;
    const signature = await signData(getSigningKey(identity), canonical);
    const res = await fetch(`${BASE}/contact-ban`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': identity.deviceId },
      body: JSON.stringify({ target_id: targetDeviceId, signature, timestamp, blocker_public_key_jwk: identity.publicKeyJwk }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Hebt den server-seitigen EUDI-Block für `targetDeviceId` wieder auf. */
export async function revokeContactBan(targetDeviceId: string): Promise<boolean> {
  const identity = loadIdentity();
  if (!identity || !targetDeviceId) return false;
  try {
    const timestamp = Date.now();
    const canonical = `contact-ban-revoke|${identity.deviceId}|${targetDeviceId}|${timestamp}`;
    const signature = await signData(getSigningKey(identity), canonical);
    const res = await fetch(`${BASE}/contact-ban/revoke`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': identity.deviceId },
      body: JSON.stringify({ target_id: targetDeviceId, signature, timestamp, blocker_public_key_jwk: identity.publicKeyJwk }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
