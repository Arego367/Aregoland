/**
 * Desktop relay vectors (N2, 3835am, card 10): the rules of the relay that
 * carries files between an own device and the „eigener PC" cloud folder over
 * the own devices' channel, written by the web app's own
 * `desktop-cloud-relay.ts`:
 *
 *   * which messages are relay messages;
 *   * the pieces of a file (an empty file is one empty piece), and how long
 *     the PC may still write after the last piece;
 *   * the whole file's hash an offer names, kept only in its exact form;
 *   * which „eigener PC" slots of a folder (and of its top folder) this
 *     device holds — from the cloud index, the binding to this device, other
 *     providers, other folders, a broken chain.
 *
 * Since 3835am these rules are the core's
 * (`core/src/cards/cloud/desktop_relay.rs`); the committed file is the web
 * app's behaviour from before (`core/tests/vectors_desktop_relay.rs`).
 */
import { installEnv } from './env';

const ME = 'DEV-PC';

export async function build() {
  const env = installEnv('desktop-relay-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const r = await import('../../../src/app/lib/desktop-cloud-relay');
    const idx = await import('../../../src/app/lib/cloud-index-sync');

    const messages = [
      { kind: 'desktop-cloud-relay', requestId: 'r1', op: 'accept' }, { kind: 'desktop-cloud-relay', requestId: '' },
      { kind: 'desktop-cloud-relay', requestId: 5 }, { kind: 'desktop-cloud-relay' }, { kind: 'other', requestId: 'r' },
      null, 'desktop-cloud-relay', [], { kind: 'desktop-cloud-relay', requestId: 'r', op: 'whatever', extra: 1 },
    ].map((m) => ({ msg: JSON.stringify(m), ret: r.isDesktopCloudRelayMessage(m) }));
    const pieces = [0, 1, 23_999, 24_000, 24_001, 48_000, 100_000].map((total) => ({ total, ret: JSON.stringify(r.desktopRelayPieces(total)) }));
    const allowance = [0, 1, 999_999, 1_000_000, 1_000_001, 250_000_000].map((total) => ({ total, ret: r.desktopRelayWriteAllowance(total) }));
    const hex = 'ab'.repeat(32);
    const hashes = [hex, hex.toUpperCase(), hex.slice(1), hex + '0', '', null, 5, ' ' + hex.slice(1), 'g'.repeat(64)]
      .map((h) => ({ sha256: JSON.stringify(h), ret: r.desktopRelayOfferHash(h) }));

    const w = (globalThis as { window?: Record<string, unknown> }).window;
    if (w && typeof w.dispatchEvent !== 'function') w.dispatchEvent = () => true; // the index tells its screens
    // A small cloud index: a tree root → mid → leaf, a lone folder, a cycle.
    const folder = (id: string, parent: string | null) => idx.internalSaveRecord('folder', { id, parentFolderId: parent, name: id, updatedAt: '2026-10-21T12:00:00.000Z' } as never);
    folder('root', null); folder('mid', 'root'); folder('leaf', 'mid'); folder('lone', null); folder('c1', 'c2'); folder('c2', 'c1');
    const slot = (id: string, provider: string, config: unknown) => idx.internalSaveRecord('providerAccountRef', { id, provider, config, updatedAt: '2026-10-21T12:00:00.000Z' } as never);
    slot('root:0', 'aregoland-desktop', { desktop_device_id: ME, path: 'A' });
    slot('root:1', 'aregoland-desktop', { desktop_device_id: 'DEV-OTHER', path: 'B' });
    slot('root:2', 'custom-s3', { bucket: 'x' });
    slot('root:3', 'aregoland-desktop', { path: 'unbound' });
    slot('leaf:0', 'aregoland-desktop', { desktop_device_id: ME, path: 'L' });
    slot('rootx:0', 'aregoland-desktop', { desktop_device_id: ME, path: 'prefix-trap' });
    slot('lone:0', 'aregoland-desktop', null);
    slot('lone:1', 'aregoland-desktop', 'text');
    slot('c1:0', 'aregoland-desktop', { desktop_device_id: ME, path: 'cycle' });
    slot('mid:0', 'aregoland-desktop', { desktop_device_id: '', path: 'empty binding' });
    const slots = ['root', 'mid', 'leaf', 'lone', 'missing', 'c1', 'c2', 'rootx'].flatMap((folderId) => [ME, 'DEV-OTHER', ''].map((me) => ({ folderId, me, ret: JSON.stringify(r.desktopSlotConfigs(folderId, me)) })));
    return { about: 'the desktop relay: messages, pieces, write allowance, offer hash, the slots this PC holds (3835am, card 10)', messages, pieces, allowance, hashes, slots };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (doc.slots.find((s) => s.folderId === 'root' && s.me === 'DEV-OTHER')?.ret.includes('"A"')) bad.push('desktop-relay: another PC holds this PC\'s slot');
  return bad;
}
