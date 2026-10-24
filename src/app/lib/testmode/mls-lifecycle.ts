/**
 * 3645c: the MLS group of a large house (card 6.27) on this device's engine —
 * founded, two devices let in by Welcome, one device removed alone, and the
 * removed device locked out of what is sent after.
 *
 * Runs the ts-mls the app ships, through the app's loader and ciphersuite,
 * with the calls group-manager.ts makes (createGroup, createCommit with the
 * ratchet tree extension, joinGroup, createApplicationMessage,
 * processPrivateMessage). Everything stays in memory: group-manager itself
 * would persist the throwaway group into the device's MLS store, wake the
 * commit receiver for a house that does not exist and fill key-package pools
 * for devices that do not exist — every hour, on every test device.
 *
 * The removal is the 3645 finding: ts-mls 1.6.2 sent the commit removing ONE
 * device without an UpdatePath, so its commit secret was zero and the removed
 * device could derive the next epoch. `commitCarriesPath` opens the commit with
 * the removed device's old-epoch keys — exactly what that device can do — and
 * reads whether the path is there.
 */

import { loadMls } from '@/app/lib/mls/index';
import { DEFAULT_MLS_CIPHERSUITE_NAME } from '@/app/lib/mls/ciphersuite';
import { mlsCiphersuiteImpl } from '@/app/lib/mls/ciphersuite-impl';
import { unprotectPrivateMessage } from 'ts-mls/messageProtection.js';

type Mls = Awaited<ReturnType<typeof loadMls>>;
type Impl = Awaited<ReturnType<typeof mlsCiphersuiteImpl>>;
// ts-mls exports no ClientState type name of its own; the type createGroup returns is it.
type State = Awaited<ReturnType<Mls['createGroup']>>;
type MlsMessage = Awaited<ReturnType<Mls['createCommit']>>['commit'];

export interface MlsEngine {
  mls: Mls;
  impl: Impl;
}

export async function mlsEngine(): Promise<MlsEngine> {
  const mls = await loadMls();
  return { mls, impl: await mlsCiphersuiteImpl(mls, DEFAULT_MLS_CIPHERSUITE_NAME) };
}

async function keyPackage(e: MlsEngine, name: string) {
  const credential = { credentialType: 'basic' as const, identity: new TextEncoder().encode(name) };
  return e.mls.generateKeyPackage(credential, e.mls.defaultCapabilities(), e.mls.defaultLifetime, [], e.impl);
}

function privateOf(msg: MlsMessage) {
  if (msg.wireformat !== 'mls_private_message') throw new Error(`Commit kam als ${msg.wireformat}, nicht verschlüsselt`);
  return msg.privateMessage;
}

/** Whether `commit` carries an UpdatePath, read with `viewer`'s keys of the epoch it was sealed in. */
export async function commitCarriesPath(e: MlsEngine, viewer: State, commit: MlsMessage): Promise<boolean> {
  const opened = await unprotectPrivateMessage(
    viewer.keySchedule.senderDataSecret, privateOf(commit), viewer.secretTree,
    viewer.ratchetTree, viewer.groupContext, e.mls.defaultKeyRetentionConfig, e.impl,
  );
  const framed = opened.content.content;
  if (framed.contentType !== 'commit') throw new Error(`geöffnet wurde ${framed.contentType}, kein Commit`);
  return framed.commit.path !== undefined;
}

export interface MlsGroupOfThree {
  founder: State;
  stays: State;
  leaves: State;
  /** The commit that let `leaves` in — no Update, no Remove, so no path is due. */
  addCommit: MlsMessage;
  /** `stays` in the epoch `addCommit` was sealed in, before it followed it. */
  addViewer: State;
}

/** The founder's group, `stays` and then `leaves` let in by Welcome; `stays` follows the second add. */
export async function groupOfThree(e: MlsEngine, groupName: string): Promise<MlsGroupOfThree> {
  const { mls, impl } = e;
  const [fk, sk, lk] = [await keyPackage(e, 'gruender'), await keyPackage(e, 'bleibt'), await keyPackage(e, 'geht')];
  let founder = await mls.createGroup(new TextEncoder().encode(groupName), fk.publicPackage, fk.privatePackage, [], impl);
  const join = async (kp: typeof sk) => {
    const res = await mls.createCommit(
      { state: founder, cipherSuite: impl },
      { extraProposals: [{ proposalType: 'add', add: { keyPackage: kp.publicPackage } }], ratchetTreeExtension: true },
    );
    if (!res.welcome) throw new Error('die Aufnahme brachte keine Welcome-Nachricht');
    founder = res.newState;
    return { commit: res.commit, state: await mls.joinGroup(res.welcome, kp.publicPackage, kp.privatePackage, mls.emptyPskIndex, impl) };
  };
  const s = await join(sk);
  const l = await join(lk);
  const followed = await mls.processPrivateMessage(s.state, privateOf(l.commit), mls.emptyPskIndex, impl);
  if (!('newState' in followed) || followed.kind === 'applicationMessage') throw new Error('das bleibende Gerät konnte der zweiten Aufnahme nicht folgen');
  return { founder, stays: followed.newState, leaves: l.state, addCommit: l.commit, addViewer: s.state };
}

/** The founder removes `leaves` alone, the way commitRemoveMembers commits it. */
export async function removeOne(e: MlsEngine, g: MlsGroupOfThree): Promise<{ founder: State; commit: MlsMessage }> {
  const res = await e.mls.createCommit(
    { state: g.founder, cipherSuite: e.impl },
    { extraProposals: [{ proposalType: 'remove', remove: { removed: g.leaves.privatePath.leafIndex } }], ratchetTreeExtension: true },
  );
  return { founder: res.newState, commit: res.commit };
}

/** What `reader` makes of `message` after processing `commit` — the plaintext, or null when it cannot read it. */
export async function readAfter(e: MlsEngine, reader: State, commit: MlsMessage, message: MlsMessage): Promise<string | null> {
  try {
    const step = await e.mls.processPrivateMessage(reader, privateOf(commit), e.mls.emptyPskIndex, e.impl);
    if (!('newState' in step)) return null;
    const read = await e.mls.processPrivateMessage(step.newState, privateOf(message), e.mls.emptyPskIndex, e.impl);
    return read.kind === 'applicationMessage' ? new TextDecoder().decode(read.message) : null;
  } catch {
    return null;
  }
}

export async function send(e: MlsEngine, sender: State, text: string): Promise<MlsMessage> {
  const res = await e.mls.createApplicationMessage(sender, new TextEncoder().encode(text), e.impl);
  return { wireformat: 'mls_private_message', version: 'mls10', privateMessage: res.privateMessage } as MlsMessage;
}
