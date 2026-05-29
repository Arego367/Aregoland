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
} from "@/app/lib/shared-contact-profiles";

/**
 * 63a: Verteilt das eigene Profil (Name/Bild/Status) an alle verbundenen
 * Kontakte, sobald es sich ändert (`aregoland-profile-updated`). Verschickt
 * wird verschlüsselt über die jeweilige 1:1-Pair-Room — Empfänger speichern es
 * getrennt und entschärfen ihren eingefrorenen Namens-Schnappschuss. Kontakte,
 * die gerade offline sind, bekommen das aktuelle Profil beim nächsten Connect
 * (siehe `flushProfileShare` in use-p2p-handlers).
 */
export function useProfileBroadcast(manager: P2PManager, myAregolandId: string | undefined) {
  useEffect(() => {
    if (!myAregolandId) return;

    const broadcast = () => {
      // 69a: Wurde das Profil gelöscht, senden wir eine Lösch-Meldung statt der
      // Profildaten — der Empfänger entfernt dann den kompletten Eintrag.
      const deleted = isMyProfileDeleted();
      const updatedAt = deleted ? getMyProfileUpdatedAt() : bumpMyProfileUpdatedAt();
      const profile = deleted ? undefined : buildMyProfileShare();
      // 69b: Großes Avatar-Bild, das nicht inline passt, stückweise nachreichen.
      const fullAvatar = deleted ? null : getMyAvatarBase64();
      const avatarChunks = fullAvatar && fullAvatar.length > AVATAR_SHARE_MAX
        ? chunkAvatar(myAregolandId, updatedAt, fullAvatar)
        : [];
      const contactIds = new Set(loadContacts().map((c) => c.aregolandId));
      for (const roomId of manager.getRoomIds()) {
        if (!roomId.includes(':')) continue;
        const peerId = getPeerIdFromRoomId(roomId, myAregolandId);
        if (!peerId || !contactIds.has(peerId)) continue;
        manager.sendProfileShare(roomId, deleted
          ? { _t: 'profile_share', senderAregolandId: myAregolandId, deleted: true, updatedAt }
          : { _t: 'profile_share', senderAregolandId: myAregolandId, profile: profile!, updatedAt });
        // 75: Avatar-Segmente gedrosselt und sequenziell nachreichen, damit der
        // geteilte DataChannel nicht überläuft und den Chat-/Foto-Verkehr abreißt.
        if (avatarChunks.length) {
          void manager.sendAvatarChunks(roomId, myAregolandId, updatedAt, avatarChunks);
        }
      }
    };

    window.addEventListener('aregoland-profile-updated', broadcast);
    return () => window.removeEventListener('aregoland-profile-updated', broadcast);
  }, [manager, myAregolandId]);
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
  myAregolandId: string | undefined,
): Promise<void> {
  if (!myAregolandId) return;
  const updatedAt = new Date().toISOString();
  const contactIds = new Set(loadContacts().map((c) => c.aregolandId));
  const sends: Promise<boolean>[] = [];
  for (const roomId of manager.getRoomIds()) {
    if (!roomId.includes(':')) continue;
    const peerId = getPeerIdFromRoomId(roomId, myAregolandId);
    if (!peerId || !contactIds.has(peerId)) continue;
    sends.push(manager.sendProfileShare(roomId, {
      _t: 'profile_share',
      senderAregolandId: myAregolandId,
      deleted: true,
      reason: 'account_deleted',
      updatedAt,
    }));
  }
  await Promise.all(sends);
}
