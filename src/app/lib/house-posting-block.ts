/**
 * May I write in this house at all right now (7197g, card 6 6.24, 6.65)?
 *
 * A posting block stands at the server and is told to the blocked person, not
 * to the other members: a reader's device cannot ask for it. So the author's
 * device asks its own blocks before a post goes anywhere but through the room
 * the server guards itself. No answer is not „free": what waits keeps waiting.
 */
import { getSigningKey, requiresTouchToSign } from "@/app/auth/identity";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { findActiveBlock, listSoftBlocks } from "@/app/lib/soft-blocks";

/** An answer holds this long; the server's word on a change ends it at once. */
const FRESH_MS = 60_000;
/** An identity that signs only by touch is not asked for one: the server's refusal of the live post comes within this time. */
const REFUSAL_WAIT_MS = 1_000;

const known = new Map<string, { blocked: boolean; at: number }>();
const asking = new Map<string, Promise<boolean | null>>();

const fresh = (spaceId: string) => {
  const k = known.get(spaceId);
  return k && Date.now() - k.at < FRESH_MS ? k.blocked : null;
};

/** `null`: the server could not be asked. */
export function postingBlocked(spaceId: string): Promise<boolean | null> {
  const has = fresh(spaceId);
  if (has !== null) return Promise.resolve(has);
  const running = asking.get(spaceId);
  if (running) return running;
  const run: Promise<boolean | null> = ask(spaceId).catch(() => null).then((blocked) => {
    // Something was heard meanwhile: that is newer than this answer.
    if (asking.get(spaceId) !== run) return postingBlocked(spaceId);
    asking.delete(spaceId);
    if (blocked !== null) known.set(spaceId, { blocked, at: Date.now() });
    return blocked;
  });
  asking.set(spaceId, run);
  return run;
}

async function ask(spaceId: string): Promise<boolean | null> {
  const me = hausIdentity(spaceId);
  if (!me?.publicKeyJwk) return null;
  if (requiresTouchToSign(me)) {
    await new Promise((r) => setTimeout(r, REFUSAL_WAIT_MS));
    return false;
  }
  const { blocks, failed } = await listSoftBlocks(me.deviceId, { callerId: me.deviceId, signingKey: getSigningKey(me), publicKeyJwk: me.publicKeyJwk });
  return failed ? null : findActiveBlock(blocks, "space-post", spaceId) !== null;
}

/** What is known without asking: a block that stands. */
export function postingBlockKnown(spaceId: string): boolean {
  return fresh(spaceId) === true;
}

/** The server refused a post of mine in this house. */
export function notePostingBlock(spaceId: string): void {
  asking.delete(spaceId);
  known.set(spaceId, { blocked: true, at: Date.now() });
}

/** A block was set or lifted: ask again. */
export function forgetPostingBlock(spaceId: string): void {
  asking.delete(spaceId);
  known.delete(spaceId);
}
