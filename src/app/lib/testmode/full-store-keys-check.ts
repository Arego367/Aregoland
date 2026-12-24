/**
 * 6900 (card 0 0.48, card 11 11.12): a call key the full key store refuses is
 * still the key. On the elternteil iPhone the store was full, the partner's
 * group call key went to the shelf of refused writes, `sender-keys.ts` read
 * past it, and the call stayed silent for both.
 *
 * Every write to the key store is refused for one synchronous moment, so no
 * other part of the app meets it. Made-up call and people; nothing is sent.
 */
import { applyIncomingGroupCallKey, buildGroupCallE2EE, cleanupGroupCallKeys, groupCallChannelId } from '@/app/lib/group-call';
import { dropReceivedSenderKeysOf } from '@/app/lib/sender-keys';

/** Runs `act` while the key store takes nothing, as a full one does. No await inside. */
function whileStoreRefuses(act: () => void): void {
  const proto = Storage.prototype;
  const before = proto.setItem;
  proto.setItem = function setItem(): void {
    throw new DOMException('test: the store is full', 'QuotaExceededError');
  };
  try { act(); } finally { proto.setItem = before; }
}

const keyOf = (n: number): string => btoa(String.fromCharCode(...new Uint8Array(32).fill(n)));

export interface FullStoreCall {
  /** The own key made while the store refuses is there. */
  own(): Promise<void>;
  /** Two partners' keys that came while the store refuses are both there. */
  peers(): Promise<void>;
  /** The end of the call takes all of them away. */
  gone(): Promise<void>;
  tidy(): void;
}

export function fullStoreCall(myDeviceId: string): FullStoreCall {
  const callId = `group:testlauf-voll-${Date.now().toString(36)}`;
  const channelId = groupCallChannelId(callId);
  const [B, C] = [`testlauf-b-${callId}`, `testlauf-c-${callId}`];
  let e2ee: ReturnType<typeof buildGroupCallE2EE> | null = null;
  const call = () => {
    if (!e2ee) throw new Error('der Anruf hat keine Schlüssel-Brücke');
    return e2ee;
  };
  const keyIn = (senderDeviceId: string, n: number) =>
    applyIncomingGroupCallKey({ _t: 'group_call_key', channelId, senderDeviceId, keyBase64: keyOf(n), generatedAt: new Date().toISOString() });
  return {
    async own() {
      whileStoreRefuses(() => { e2ee = buildGroupCallE2EE(callId, myDeviceId, () => {}); });
      if (!await call().loadOwnKey()) throw new Error('voller Speicher: der eigene Anruf-Schlüssel fehlt');
    },
    async peers() {
      whileStoreRefuses(() => { keyIn(B, 1); keyIn(C, 2); });
      const [b, c] = await Promise.all([call().loadPeerKey(B), call().loadPeerKey(C)]);
      if (b?.[0] !== 1 || c?.[0] !== 2) throw new Error(`voller Speicher: Schlüssel da (erster, zweiter): ${b?.[0] === 1},${c?.[0] === 2}`);
    },
    async gone() {
      cleanupGroupCallKeys(callId);
      const left = [await call().loadOwnKey(), await call().loadPeerKey(B), await call().loadPeerKey(C)].map((k) => !!k).join();
      if (left !== 'false,false,false') throw new Error(`nach dem Anruf noch da (eigener, erster, zweiter): ${left}`);
    },
    tidy() {
      cleanupGroupCallKeys(callId);
      // The end of a call leaves an empty entry per sender; these two are nobody.
      for (const id of [B, C]) dropReceivedSenderKeysOf(id);
    },
  };
}
