/**
 * nest-notice — the pure rule behind the notification „Dein Nest braucht deine
 * Aufmerksamkeit" (5561, part 2 of 5152; designer 5152j, Aras Q1220–Q1222;
 * card 10 10.60). The watcher (`lib/nest/nest-attention-notice.ts`) and the
 * test-device scenario `connection.nest-notice` use the same function.
 *
 * Per Nest this device keeps the reason keys it already announced. A notice
 * goes out when the box „Braucht deine Aufmerksamkeit" NEWLY shows: a reason
 * that is neither hidden („Ausblenden", synced over the own devices, 5560) nor
 * announced before. When no reason is left un-hidden (all hidden, or all gone)
 * the notice closes. A reason that went away drops out of the announced set, so
 * when it comes back it is new again — the same way the hidden set treats it.
 * The notification never names the reason (Q1220): only the Nest's name.
 */

export interface NestNoticeDecision {
  /** Post (or replace) the Nest's notice now. */
  post: boolean;
  /** Close the Nest's notice — nothing un-hidden is left. */
  close: boolean;
  /** The announced keys to keep after this decision (when the notice was really posted or the kind is off). */
  announced: string[];
}

/**
 * @param current   the Nest's reason keys now (`attentionReasons`)
 * @param hidden    the hidden keys (`readNestHidden`)
 * @param announced the keys this device announced before
 */
export function nestNoticeDecision(current: readonly string[], hidden: readonly string[], announced: readonly string[]): NestNoticeDecision {
  const open = current.filter((k) => !hidden.includes(k));
  const stillAnnounced = announced.filter((k) => current.includes(k));
  if (open.length === 0) return { post: false, close: true, announced: stillAnnounced };
  const fresh = open.filter((k) => !announced.includes(k));
  if (fresh.length === 0) return { post: false, close: false, announced: stillAnnounced };
  return { post: true, close: false, announced: [...stillAnnounced, ...fresh] };
}

/** One notice per Nest: a new one replaces the old under the same tag. */
export function nestNoticeTag(nestKey: string): string {
  return `nest-attention-${nestKey}`;
}
