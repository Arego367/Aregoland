import { useEffect } from "react";
import type { P2PManager } from "@/app/lib/p2p-manager";
import { getPeerIdFromRoomId } from "@/app/lib/app-helpers";
import { ACCOUNT_DEVICES_UPDATED_EVENT } from "@/app/lib/account-devices";
import { buildMyDeviceRosterMessage, isRosterPeer, pairRoomsForProvenDevices } from "@/app/lib/device-roster-share";
import { CONTACT_DEVICES_PROVEN_EVENT, type ContactDevicesProvenDetail } from "@/app/lib/contact-device-rosters";
import { staggerConnects, type ConnectStagger } from "@/app/lib/connect-stagger";
import { pullFromProvenGuardianDevices } from "@/app/lib/guardian-relay-outbox";
import { OWN_NEST_CARD_CHANGED_EVENT } from "@/app/lib/nest/nest-card";

/**
 * Multi-Device Phase 2 (Aufgabe 506): Teilt die eigene Konto-Geräte-Liste an alle
 * verbundenen Kontakte neu, sobald sie sich ändert (`aregoland-account-devices-updated`
 * — z.B. wenn ein neues Gerät dazukommt). Verschickt verschlüsselt über die jeweilige
 * 1:1-Pair-Room. Kontakte, die gerade offline sind, bekommen die aktuelle Liste beim
 * nächsten Connect (siehe `flushDeviceRoster` in use-p2p-handlers). Analog zu
 * {@link useProfileBroadcast}.
 *
 * 2952: Die Gegenrichtung gehört dazu. Werden Geräte eines Kontakts BELEGT —
 * live, weil seine Liste gerade ankam, oder beim Start, wenn der abgelegte Beleg
 * nachgerechnet ist —, betritt dieses Gerät deren Pair-Rooms
 * ({@link pairRoomsForProvenDevices}). Ohne das hörte niemand im Raum zu einem
 * frisch verknüpften Gerät des Kontakts zu, und dessen Nachricht wartete bis zu
 * einem Weckruf oder Neuladen. Sobald beide im Raum sind, schickt das Gerät des
 * Kontakts seine wartenden Sendungen über den gewöhnlichen `connected`-Flush.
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

    // 2952: Beim Start feuert das Ereignis einmal je Kontakt kurz hintereinander —
    // gesammelt und durch dieselbe Staffel wie der Kaltstart, statt alle Räume
    // im selben Moment hochzuziehen.
    let pending: string[] = [];
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    const staggers: ConnectStagger[] = [];
    const joinProven = (e: Event) => {
      // 3356c: a guardian device proven just now is asked again for what it
      // holds — its yes came before the proof and was refused for a moment.
      pullFromProvenGuardianDevices(myDeviceId, (e as CustomEvent<ContactDevicesProvenDetail>).detail);
      const rooms = pairRoomsForProvenDevices(myDeviceId, (e as CustomEvent<ContactDevicesProvenDetail>).detail);
      if (!rooms.length) return;
      pending.push(...rooms);
      if (flushTimer) return;
      flushTimer = setTimeout(() => {
        flushTimer = null;
        const batch = pending.filter((r) => !manager.getRoomIds().includes(r));
        pending = [];
        if (!batch.length) return;
        staggers.push(staggerConnects(batch, (roomId) => manager.connect(roomId)));
      }, 0);
    };

    window.addEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, broadcast);
    // 6321: my Nest card rides on the roster — a card signed (or a line part
    // added) after the connect goes out at once, not at the next reconnect.
    window.addEventListener(OWN_NEST_CARD_CHANGED_EVENT, broadcast);
    window.addEventListener(CONTACT_DEVICES_PROVEN_EVENT, joinProven);
    return () => {
      window.removeEventListener(ACCOUNT_DEVICES_UPDATED_EVENT, broadcast);
      window.removeEventListener(OWN_NEST_CARD_CHANGED_EVENT, broadcast);
      window.removeEventListener(CONTACT_DEVICES_PROVEN_EVENT, joinProven);
      if (flushTimer) clearTimeout(flushTimer);
      for (const s of staggers) s.cancel();
    };
  }, [manager, myDeviceId]);
}
