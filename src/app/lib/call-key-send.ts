/**
 * My own call key to one participant over the 1:1 line, until it is there
 * (card 4.12, 6.25). The line to somebody who was only just rung, or whose
 * network was away, often stands later than the call: the key waits for it.
 *
 * What leaves the device: the key, sealed on the 1:1 line, to this participant
 * alone — `send` is `manager.sendGroupCallKey`. Nothing is stored here.
 */

/** Tries in quick succession, then a calmer pace — never an end while the call runs (7197). */
const KEY_QUICK_TRIES = 10;
const KEY_REPEATS = 15;

interface KeyPauses { quick: number; calm: number; repeat: number }
const KEY_PAUSES: KeyPauses = { quick: 2500, calm: 5000, repeat: 4000 };

export interface CallKeySend {
  /** Does the call run, with this participant in it? */
  stillActive: () => boolean;
  /** Is this key no longer mine (rotated after somebody left)? It has its own sender then. */
  stale: () => boolean;
  /** Does the call's line to this participant stand? */
  connected: () => boolean;
  /** One try; false when the 1:1 line cannot take it. */
  send: () => Promise<boolean>;
  /** 5019/6760: say a sent key again until `connected`. */
  repeating: boolean;
  onSent?: (tries: number) => void;
  /** Told once, after the quick tries; it goes on trying. */
  onWaiting?: () => void;
  /** The scenario `calls.guest-key` shortens them. */
  pauses?: KeyPauses;
}

export function sendCallKeyUntilThere(k: CallKeySend): void {
  const pauses = k.pauses ?? KEY_PAUSES;
  let attempts = 0;
  let repeats = 0;
  // 5530fx: a line that stands already says nothing about THIS key: it is the
  // new one after somebody left. Asked before the first send, the key never
  // went out, and picture and sound froze between those who stayed. So it goes
  // three times, then the standing line ends the repeats.
  const enough = k.connected() ? 3 : 1;
  const tryOnce = () => {
    if (!k.stillActive()) return;
    if ((repeats >= enough && k.connected()) || (attempts + repeats > 0 && k.stale())) return;
    void k.send().catch(() => false).then((sent) => {
      if (sent) {
        // 5019: a key that went out is not a key that arrived. The 1:1 line may
        // drop it in the next second, and with no key the other side opens
        // neither offer nor frames. A received key is filed again under the
        // same record, so a repeat changes nothing there.
        if (repeats === 0) k.onSent?.(attempts + 1);
        repeats += 1;
        if (k.repeating && repeats < KEY_REPEATS) setTimeout(tryOnce, pauses.repeat);
        return;
      }
      // 7197: it gave up for good after 25 s. A participant whose 1:1 line came
      // back a second later stood in the call without my key, and no new
      // picture line could ever open.
      attempts += 1;
      if (attempts === KEY_QUICK_TRIES) k.onWaiting?.();
      setTimeout(tryOnce, attempts < KEY_QUICK_TRIES ? pauses.quick : pauses.calm);
    });
  };
  tryOnce();
}
