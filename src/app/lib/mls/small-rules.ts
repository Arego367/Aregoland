// 5986h: the small group-key rules that `mls/commit-broadcast.ts` and
// `mls/group-manager.ts` still decided themselves — the answer deadline of a
// sent broadcast and how the server's answer reads, which ids a remove commit
// names, which wire form each group operation takes, and what a processed
// commit, a resync and an application message lead to. The sockets, the MLS
// module's calls and the stored records stay in those files; the rules are
// the core's (card 6 part `roles`, `core/src/cards/house/mls_small.rs`).

import { houseRoles, houseText as T } from '@/app/lib/core/house-core';

/** What the server's answer to a sent broadcast says. */
export type MlsPublishAnswer = 'full' | 'accepted' | 'refused' | 'none';

/** How long a sent broadcast waits for the server's answer (2298, S10). */
export function mlsPublishAnswerMs(): number {
  return houseRoles<number>('mlsPublishAnswerMs', {});
}

/**
 * One frame on the publishing line: the house room is full (`full`), the
 * server took exactly this frame (`accepted`) or refused it (`refused`), or
 * the frame is not the answer (`none`).
 */
export function mlsPublishAnswer(data: unknown, ack: string): MlsPublishAnswer {
  // Only the three members the rule reads cross: the line also carries the house's broadcasts.
  const d = data !== null && typeof data === 'object' ? (data as { type?: unknown; reason?: unknown; ack?: unknown }) : null;
  return houseRoles<MlsPublishAnswer>('mlsPublishAnswer', { data: T(d && { type: d.type, reason: d.reason, ack: d.ack }), ack: T(ack) });
}

/** The device ids a remove commit names: each once, none empty. */
export function mlsRemoveIds(ids: readonly string[]): string[] {
  return houseRoles<string[]>('mlsRemoveIds', { ids: T(ids) });
}

/** Where a wire form is read: the founding, a join (its own key package, its Welcome), an add, a commit, a resync, an application message. */
export type MlsWireAt = 'found' | 'joinOwn' | 'joinWelcome' | 'add' | 'commit' | 'groupInfo' | 'application';

/** Whether the wire form `kind` (`mls_wire_kind`) is the one this step takes. */
export function mlsWireWanted(at: MlsWireAt, kind: string | undefined): boolean {
  return houseRoles<boolean>('mlsWireWanted', { at: T(at), kind: T(kind) });
}

/**
 * A received commit as the core processed it: an application message is left
 * for its own path (`none`), a commit that removed this device (`selfRemoved`,
 * 596c), nothing to keep (`none`), or the new state is kept (`keep`).
 */
export function mlsCommitNext(res: { kind: string; stillMember?: boolean; after: boolean }): 'none' | 'selfRemoved' | 'keep' {
  return houseRoles<'none' | 'selfRemoved' | 'keep'>('mlsCommitNext', { res: T(res) });
}

/**
 * An application message as the core processed it: nothing to keep (`none`);
 * a commit sent as private message moves the group without a plaintext
 * (`persist`); a message is kept and read (`give`).
 */
export function mlsApplicationNext(res: { kind: string; after: boolean }): 'none' | 'persist' | 'give' {
  return houseRoles<'none' | 'persist' | 'give'>('mlsApplicationNext', { res: T(res) });
}

/** A resync as the core answered it: removed meanwhile (596d), not ahead (nothing to catch up), or joined (`keep`). */
export function mlsResyncNext(kind: string): 'selfRemoved' | 'none' | 'keep' {
  return houseRoles<'selfRemoved' | 'none' | 'keep'>('mlsResyncNext', { kind: T(kind) });
}
