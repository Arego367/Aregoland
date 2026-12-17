/**
 * The test house call's key hooks (moved out of catalog.ts for 5661c, so the
 * partner half's node call joins with the same ones).
 */
import type { SpaceCallE2EE } from '@/app/lib/space-call-manager';
import { loadOwnSenderKey, loadReceivedSenderKey, subscribeSenderKeysChanged } from '@/app/lib/sender-keys';
import { distributeOwnSenderKey, freshOwnSenderKey, rotateAndDistributeOwnSenderKey } from '@/app/lib/sender-key-distribution';
import { houseCallChannelId } from '@/app/lib/house-call-guest';

/**
 * 3888: the call's key hooks, as the house screen hands them
 * (`buildCallE2EE`, SpacesScreen.tsx) — since 3887 a house call does not
 * start without them (`no_e2ee`). A fresh own key per call; the test house
 * has no guests, so keys go to members through the house only.
 */
export function houseCallE2EE(spaceId: string, myDeviceId: string): SpaceCallE2EE {
  const channelId = houseCallChannelId(spaceId);
  freshOwnSenderKey(channelId);
  const bytes = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return {
    loadOwnKey: async () => {
      const own = loadOwnSenderKey(channelId);
      return own ? bytes(own.keyBase64) : null;
    },
    loadPeerKey: async (peerId) => {
      const rec = loadReceivedSenderKey(peerId, channelId);
      return rec ? bytes(rec.keyBase64) : null;
    },
    distribute: async (peerIds) => {
      if (peerIds.length) await distributeOwnSenderKey({ myDeviceId, spaceId, channelId, memberIds: peerIds });
    },
    rotateAndDistribute: async (remainingIds) => {
      await rotateAndDistributeOwnSenderKey({ myDeviceId, spaceId, channelId, memberIds: remainingIds });
    },
    subscribeKeyChanges: (handler) => subscribeSenderKeysChanged((changed) => handler(changed)),
  };
}
