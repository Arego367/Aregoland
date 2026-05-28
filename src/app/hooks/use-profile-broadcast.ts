import { useEffect } from "react";
import type { P2PManager } from "@/app/lib/p2p-manager";
import { loadContacts } from "@/app/auth/contacts";
import { getPeerIdFromRoomId } from "@/app/lib/app-helpers";
import { buildMyProfileShare, bumpMyProfileUpdatedAt } from "@/app/lib/shared-contact-profiles";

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
      const updatedAt = bumpMyProfileUpdatedAt();
      const profile = buildMyProfileShare();
      const contactIds = new Set(loadContacts().map((c) => c.aregolandId));
      for (const roomId of manager.getRoomIds()) {
        if (!roomId.includes(':')) continue;
        const peerId = getPeerIdFromRoomId(roomId, myAregolandId);
        if (!peerId || !contactIds.has(peerId)) continue;
        manager.sendProfileShare(roomId, {
          _t: 'profile_share',
          senderAregolandId: myAregolandId,
          profile,
          updatedAt,
        });
      }
    };

    window.addEventListener('aregoland-profile-updated', broadcast);
    return () => window.removeEventListener('aregoland-profile-updated', broadcast);
  }, [manager, myAregolandId]);
}
