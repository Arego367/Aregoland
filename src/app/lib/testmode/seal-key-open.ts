/**
 * 2952ni: the three envelopes a device with a hardware (or passkey) identity
 * opens with its seal key (2952b, `getOpeningKey`): a guardian's setting
 * (card 2.5.8), a sealed requester name at the founder (6.7) and a foreign
 * owner's cloud file with its name (6.74). Each is sealed to THIS device the
 * way its sender does — to the published, checked seal certificate, or to the
 * identity key where the device holds it in software — and opened with the
 * app's own opener. Nothing leaves the device, nothing is stored.
 */

import type { UserIdentity } from '@/app/auth/identity';
import { getOpeningKey, verifySealCert, type SealCert } from '@/app/lib/device-seal-key';
import { decryptGuardianSettingPayload, encryptGuardianSettingPayload } from '@/app/lib/guardian-settings-crypto';
import { decryptFromSender, decryptStringFromSender, encryptForRecipient, encryptStringForRecipient } from '@/app/lib/cross-owner-crypto';

export const SEAL_PATHS = ['guardian', 'join', 'cloud'] as const;
export type SealPath = (typeof SEAL_PATHS)[number];

type Own = Pick<UserIdentity, 'deviceId' | 'publicKeyJwk' | 'privateKeyJwk'>;

/** The key a sender seals to for this device — what a peer learns from it. */
export async function sealTarget(identity: Own, cert: SealCert | null): Promise<JsonWebKey> {
  if (identity.privateKeyJwk) return identity.publicKeyJwk;
  if (!cert) throw new Error('das Gerät hat keinen Software-Schlüssel und kein Siegel-Zertifikat');
  const checked = await verifySealCert(identity.deviceId, identity.publicKeyJwk, cert);
  if (!checked) throw new Error('das eigene Siegel-Zertifikat besteht die Prüfung eines Absenders nicht');
  return checked.jwk;
}

/** Seals one envelope of `path` to `target` and opens it with the app's opener; throws what failed. */
export async function sealAndOpen(path: SealPath, identity: Own, target: JsonWebKey, nonce: string): Promise<void> {
  const opening = getOpeningKey(identity);
  if (!opening) throw new Error('kein Öffnungsschlüssel auf diesem Gerät');
  const me = identity.deviceId;
  if (path === 'guardian') {
    const text = JSON.stringify({ probe: nonce });
    const sealed = await encryptGuardianSettingPayload(me, target, text);
    const opened = await decryptGuardianSettingPayload(opening, me, sealed).catch(() => null);
    if (opened !== text) throw new Error('die Einstellung des Verwalters geht auf diesem Gerät nicht auf');
  } else if (path === 'join') {
    const name = `Prüfname ${nonce}`;
    const sealed = await encryptStringForRecipient(me, target, JSON.stringify({ displayName: name }));
    const opened = await decryptStringFromSender(opening, me, sealed).catch(() => null);
    const shown = opened ? (JSON.parse(opened) as { displayName?: unknown }).displayName : null;
    if (shown !== name) throw new Error('der Name in der Beitrittsanfrage geht beim Gründer nicht auf');
  } else {
    const bytes = new TextEncoder().encode(`Datei ${nonce}`);
    const name = `Prüfdatei ${nonce}.txt`;
    const blob = await encryptForRecipient(me, target, bytes.slice().buffer);
    const encName = await encryptStringForRecipient(me, target, name);
    const file = await decryptFromSender(opening, me, blob).then((b) => new TextDecoder().decode(b), () => null);
    const openedName = await decryptStringFromSender(opening, me, encName).catch(() => null);
    if (file !== `Datei ${nonce}`) throw new Error('die Datei eines fremden Eigentümers geht auf diesem Gerät nicht auf');
    if (openedName !== name) throw new Error('der Name der fremden Datei geht auf diesem Gerät nicht auf');
  }
}
