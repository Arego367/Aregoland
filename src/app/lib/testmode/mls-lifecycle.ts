/**
 * 3645c: the MLS group of a large house (card 6.27) on this device's engine —
 * founded, two devices let in by Welcome, one device removed alone, and the
 * removed device locked out of what is sent after.
 *
 * Runs the core's MLS module the app ships (openmls, 3901a), through the same
 * calls group-manager.ts makes (`mls_key_packages`, `mls_found`, `mls_add`,
 * `mls_join`, `mls_remove`, `mls_encrypt`, `mls_process`). Everything stays in
 * memory: group-manager itself would persist the throwaway group into the
 * device's MLS store, wake the commit receiver for a house that does not exist
 * and fill key-package pools for devices that do not exist — every hour, on
 * every test device.
 *
 * The removal is the 3645 finding: ts-mls 1.6.2 sent the commit removing ONE
 * device without an UpdatePath, so its commit secret was zero and the removed
 * device could derive the next epoch. `commitCarriesPath` reads the commit with
 * a member's keys of the epoch it was sealed in (`mls_commit_has_path`) —
 * exactly what that member can do — and says whether the path is there.
 */

import { mlsCore } from '@/app/lib/mls/group-manager';

export type MlsEngine = Awaited<ReturnType<typeof mlsCore>>;

/** One device's side: its stored state (base64). */
export interface State {
  state: string;
}

/** An `MLSMessage`, base64. */
export type MlsMessage = string;

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function mlsEngine(): Promise<MlsEngine> {
  return mlsCore();
}

/** Whether `commit` carries an UpdatePath, read with `viewer`'s keys of the epoch it was sealed in. */
export async function commitCarriesPath(e: MlsEngine, viewer: State, commit: MlsMessage, groupName: string): Promise<boolean> {
  return e.mls_commit_has_path(b64(viewer.state), groupName, b64(commit));
}

export interface MlsGroupOfThree {
  name: string;
  founder: State;
  stays: State;
  leaves: State;
  /** The commit that let `leaves` in. */
  addCommit: MlsMessage;
  /** `stays` in the epoch `addCommit` was sealed in, before it followed it. */
  addViewer: State;
}

/** The founder's group, `stays` and then `leaves` let in by Welcome; `stays` follows the second add. */
export async function groupOfThree(e: MlsEngine, groupName: string): Promise<MlsGroupOfThree> {
  const [[fk], [sk], [lk]] = ['gruender', 'bleibt', 'geht'].map((n) => JSON.parse(e.mls_key_packages(n, 1)) as { public: string; private: string }[]);
  let founder: State = JSON.parse(e.mls_found(b64(fk.private), groupName));
  const join = (kp: { public: string; private: string }) => {
    const res = JSON.parse(e.mls_add(b64(founder.state), groupName, JSON.stringify([kp.public]))) as State & { commit: string; welcome: string | null };
    if (!res.welcome) throw new Error('die Aufnahme brachte keine Welcome-Nachricht');
    founder = { state: res.state };
    return { commit: res.commit, state: { state: (JSON.parse(e.mls_join(b64(kp.private), b64(res.welcome), groupName)) as State).state } };
  };
  const s = join(sk);
  const l = join(lk);
  const followed = JSON.parse(e.mls_process(b64(s.state.state), groupName, b64(l.commit))) as { kind: string; after: State | null };
  if (followed.kind !== 'commit' || !followed.after) throw new Error('das bleibende Gerät konnte der zweiten Aufnahme nicht folgen');
  return { name: groupName, founder, stays: { state: followed.after.state }, leaves: l.state, addCommit: l.commit, addViewer: s.state };
}

/** The founder removes `leaves` alone, the way commitRemoveMembers commits it. */
export async function removeOne(e: MlsEngine, g: MlsGroupOfThree): Promise<{ founder: State; commit: MlsMessage }> {
  const out = e.mls_remove(b64(g.founder.state), g.name, JSON.stringify(['geht']));
  if (out === undefined) throw new Error('das zu entfernende Gerät steht nicht in der Gruppe');
  const res = JSON.parse(out) as State & { commit: string };
  return { founder: { state: res.state }, commit: res.commit };
}

/** What `reader` makes of `message` after processing `commit` — the plaintext, or null when it cannot read it. */
export async function readAfter(e: MlsEngine, g: MlsGroupOfThree, reader: State, commit: MlsMessage, message: MlsMessage): Promise<string | null> {
  try {
    const step = JSON.parse(e.mls_process(b64(reader.state), g.name, b64(commit))) as { after: State | null };
    if (!step.after) return null;
    const read = JSON.parse(e.mls_process(b64(step.after.state), g.name, b64(message))) as { kind: string; plaintext?: string };
    return read.kind === 'application' && read.plaintext ? new TextDecoder().decode(b64(read.plaintext)) : null;
  } catch {
    return null;
  }
}

export async function send(e: MlsEngine, g: MlsGroupOfThree, sender: State, text: string): Promise<MlsMessage> {
  return (JSON.parse(e.mls_encrypt(b64(sender.state), g.name, new TextEncoder().encode(text))) as { message: string }).message;
}
