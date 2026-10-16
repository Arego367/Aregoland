import { useEffect } from "react";
import type { P2PManager } from "@/app/lib/p2p-manager";
import { loadContacts } from "@/app/auth/contacts";
import { getPeerIdFromRoomId } from "@/app/lib/app-helpers";
import {
  buildMyProfileShare,
  bumpMyProfileUpdatedAt,
  getMyProfileUpdatedAt,
  isMyProfileDeleted,
  AVATAR_SHARE_MAX,
  getMyAvatarBase64,
  chunkAvatar,
  profileAudienceSignature,
} from "@/app/lib/shared-contact-profiles";
import { PRIVACY_VISIBILITY_CHANGED_EVENT } from "@/app/lib/privacy-visibility";
import { IDENTITY_CARD_CHANGED_EVENT, identityCardAt, identityCardShare } from "@/app/lib/identities/identity-card";
import { listIdentityContacts } from "@/app/lib/identities/identity-contacts";
import { readIdentityKeys } from "@/app/lib/identities/keys";

/**
 * 3301 (U1c): a profile's own card (nickname, picture, its AL-ID) to one of its
 * contacts over one of its rooms, sent AS the profile. A picture too big for
 * one packet follows in pieces, like the page's. Nothing of the page.
 */
export async function sendIdentityCardOver(manager: P2PManager, roomId: string, identityId: string): Promise<void> {
  const card = identityCardShare(identityId);
  const keys = readIdentityKeys(identityId);
  if (!card || !keys) return;
  const updatedAt = identityCardAt(identityId);
  const avatar = card.avatarBase64;
  const big = !!avatar && avatar.length > AVATAR_SHARE_MAX;
  const { avatarBase64: _a, ...rest } = card;
  void _a;
  await manager.sendProfileShare(roomId, {
    _t: 'profile_share', senderDeviceId: keys.deviceId, updatedAt,
    profile: big ? rest : { ...rest, avatarBase64: avatar },
  });
  if (big && avatar) await manager.sendAvatarChunks(roomId, keys.deviceId, updatedAt, chunkAvatar(keys.deviceId, updatedAt, avatar));
}
import { CONTACT_CATEGORIES_EVENT } from "@/app/lib/contact-categories";

/**
 * 63a: Verteilt das eigene Profil (Name/Bild/Status) an alle verbundenen
 * Kontakte, sobald es sich ändert (`aregoland-profile-updated`). Verschickt
 * wird verschlüsselt über die jeweilige 1:1-Pair-Room — Empfänger speichern es
 * getrennt und entschärfen ihren eingefrorenen Namens-Schnappschuss. Kontakte,
 * die gerade offline sind, bekommen das aktuelle Profil beim nächsten Connect
 * (siehe `flushProfileShare` in use-p2p-handlers).
 */
export function useProfileBroadcast(manager: P2PManager, myDeviceId: string | undefined) {
  useEffect(() => {
    if (!myDeviceId) return;

    // 2943: zuletzt verteilter „wer sieht was"-Stand (siehe unten).
    let lastAudience = '';
    const broadcast = () => {
      // 69a: Wurde das Profil gelöscht, senden wir eine Lösch-Meldung statt der
      // Profildaten — der Empfänger entfernt dann den kompletten Eintrag.
      const deleted = isMyProfileDeleted();
      const updatedAt = deleted ? getMyProfileUpdatedAt() : bumpMyProfileUpdatedAt();
      const contactIds = new Set(loadContacts().map((c) => c.deviceId));
      lastAudience = profileAudienceSignature([...contactIds]);
      for (const roomId of manager.getRoomIds()) {
        if (!roomId.includes(':')) continue;
        // 3301: only the page's own rooms — a profile's room (`<profile>:<peer>`)
        // would otherwise resolve to the peer and carry the page's card to him.
        if (!roomId.split(':').includes(myDeviceId)) continue;
        const peerId = getPeerIdFromRoomId(roomId, myDeviceId);
        if (!peerId || !contactIds.has(peerId)) continue;
        // 2943 (Audit K MED 2): Profil JE EMPFÄNGER — nur die Felder, die seine
        // Kategorien sehen dürfen; blockiert = keine Angaben, nur das Zurückziehen.
        const recipient = { kind: 'contact' as const, deviceId: peerId };
        // 69b: Großes Avatar-Bild, das nicht inline passt, stückweise nachreichen.
        const fullAvatar = deleted ? null : getMyAvatarBase64(recipient);
        const avatarChunks = fullAvatar && fullAvatar.length > AVATAR_SHARE_MAX
          ? chunkAvatar(myDeviceId, updatedAt, fullAvatar)
          : [];
        manager.sendProfileShare(roomId, deleted
          ? { _t: 'profile_share', senderDeviceId: myDeviceId, deleted: true, updatedAt }
          : { _t: 'profile_share', senderDeviceId: myDeviceId, profile: buildMyProfileShare(recipient), updatedAt });
        // 75: Avatar-Segmente gedrosselt und sequenziell nachreichen, damit der
        // geteilte DataChannel nicht überläuft und den Chat-/Foto-Verkehr abreißt.
        if (avatarChunks.length) {
          void manager.sendAvatarChunks(roomId, myDeviceId, updatedAt, avatarChunks);
        }
      }
    };

    // 2943 (Audit K MED 2): Ändert sich, WER WAS sieht — Sichtbarkeit (auch von
    // einem eigenen Gerät), Kategorie eines Kontakts, Block —, geht das Profil
    // neu raus (mit frischem Stempel, sonst verwürfe der Empfänger es per LWW),
    // damit ein zurückgezogenes Feld beim Empfänger verschwindet. Der
    // Fingerabdruck verhindert Leerläufe bei jeder sonstigen Kontakt-Änderung.
    lastAudience = profileAudienceSignature(loadContacts().map((c) => c.deviceId));
    const onAudienceMaybeChanged = () => {
      if (isMyProfileDeleted()) return;
      const next = profileAudienceSignature(loadContacts().map((c) => c.deviceId));
      if (next === lastAudience) return;
      broadcast();
    };

    // 3301 (U1c): a profile's card changed — to its contacts over its rooms.
    const onIdentityCard = (e: Event) => {
      const identityId = (e as CustomEvent<{ identityId?: string }>).detail?.identityId;
      const dev = identityId ? readIdentityKeys(identityId)?.deviceId : undefined;
      if (!identityId || !dev) return;
      const peers = new Set(listIdentityContacts(identityId).map((c) => c.deviceId));
      for (const roomId of manager.getRoomIds()) {
        const sides = roomId.split(':');
        if (sides.length !== 2 || !sides.includes(dev)) continue;
        const peer = sides.find((x) => x !== dev);
        if (peer && peers.has(peer)) void sendIdentityCardOver(manager, roomId, identityId);
      }
    };

    window.addEventListener('aregoland-profile-updated', broadcast);
    window.addEventListener(IDENTITY_CARD_CHANGED_EVENT, onIdentityCard);
    window.addEventListener(PRIVACY_VISIBILITY_CHANGED_EVENT, onAudienceMaybeChanged);
    window.addEventListener(CONTACT_CATEGORIES_EVENT, onAudienceMaybeChanged);
    window.addEventListener('aregoland-contacts-changed', onAudienceMaybeChanged);
    return () => {
      window.removeEventListener('aregoland-profile-updated', broadcast);
      window.removeEventListener(IDENTITY_CARD_CHANGED_EVENT, onIdentityCard);
      window.removeEventListener(PRIVACY_VISIBILITY_CHANGED_EVENT, onAudienceMaybeChanged);
      window.removeEventListener(CONTACT_CATEGORIES_EVENT, onAudienceMaybeChanged);
      window.removeEventListener('aregoland-contacts-changed', onAudienceMaybeChanged);
    };
  }, [manager, myDeviceId]);
}

/**
 * 74: Meldet allen aktuell verbundenen Kontakten die vollständige Löschung des
 * eigenen Kontos — über denselben `profile_share`-Lösch-Kanal wie 69a, nur mit
 * Grund-Markierung `reason: 'account_deleted'`. Der Empfänger räumt den
 * geteilten Schnappschuss (wie 69a) und merkt sich zusätzlich „Konto gelöscht",
 * sodass die Person als „Gelöschtes Konto" ohne Bild erscheint.
 *
 * Awaitbar (im Gegensatz zum fire-and-forget-Broadcast oben), damit der
 * „Konto zurücksetzen"-Pfad die Nachrichten den DataChannel verlassen lässt,
 * BEVOR lokal gewipt und die App neu geladen wird. Kontakte, die beim
 * Zurücksetzen offline sind, erreicht die Meldung nicht — alle Geräte des
 * gelöschten Nutzers werden serverseitig mitgewischt, es bleibt kein Gerät für
 * ein Nachreichen beim Re-Connect (bewusste Grenze, kein zweiter Kanal).
 */
export async function broadcastAccountDeletion(
  manager: P2PManager,
  myDeviceId: string | undefined,
): Promise<void> {
  if (!myDeviceId) return;
  const updatedAt = new Date().toISOString();
  const contactIds = new Set(loadContacts().map((c) => c.deviceId));
  const sends: Promise<boolean>[] = [];
  for (const roomId of manager.getRoomIds()) {
    if (!roomId.includes(':')) continue;
    const peerId = getPeerIdFromRoomId(roomId, myDeviceId);
    if (!peerId || !contactIds.has(peerId)) continue;
    sends.push(manager.sendProfileShare(roomId, {
      _t: 'profile_share',
      senderDeviceId: myDeviceId,
      deleted: true,
      reason: 'account_deleted',
      updatedAt,
    }));
  }
  await Promise.all(sends);
}
