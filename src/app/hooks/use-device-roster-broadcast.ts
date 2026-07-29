import { useEffect } from "react";
import type { P2PManager } from "@/app/lib/p2p-manager";
import { getPeerIdFromRoomId } from "@/app/lib/app-helpers";
import { ACCOUNT_DEVICES_UPDATED_EVENT } from "@/app/lib/account-devices";
import { buildMyDeviceRosterMessage, isRosterPeer } from "@/app/lib/device-roster-share";

/**
 * Multi-Device Phase 2 (Aufgabe 506): Teilt die eigene Konto-Geräte-Liste an alle
 * verbundenen Kontakte neu, sobald sie sich ändert (`aregoland-account-devices-updated`
 * — z.B. wenn ein neues Gerät dazukommt). Verschickt verschlüsselt über die jeweilige
 * 1:1-Pair-Room. Kontakte, die gerade offline sind, bekommen die aktuelle Liste beim
 * nächsten Connect (siehe `flushDeviceRoster` in use-p2p-handlers). Analog zu
 * {@link useProfileBroadcast}.
 */
export function useDeviceRosterBroadcast(manager: P2PManager, myDeviceId: string | undefined) {
  useEffect(() => {
    if (!myDeviceId) return;

    const broadcast = () => {
      void (async () => {
        for (const roomId of manager.getRoomIds()) {
          if (!roomId.includes(':')) continue;
          const peerId = getPeerIdFromRoomId(roomId, myDeviceId);
          if (!peerId || !isRosterPeer(peerId)) continue;
          // 941: pro Empfänger bauen — der `peerProfiles`-Abschnitt (von mir
          // vergebene Geräte-Namen) gehört nur dem, dessen Geräte es betrifft.
          const msg = await buildMyDeviceRosterMessage(peerId);
          if (!msg) return;
          void manager.sendDeviceRoster(roomId, msg);
        }
      })();
    };

    window.addEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, broadcast);
    return () => window.removeEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, broadcast);
  }, [manager, myDeviceId]);
}
