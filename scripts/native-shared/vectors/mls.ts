/**
 * MLS vectors (N1, 3640h): a house group as the web app's ts-mls runs it,
 * with the settings of `src/app/lib/mls/group-manager.ts` / `key-package.ts`
 * (suite 0x0001, basic credential = device id, `defaultCapabilities`,
 * `defaultLifetime`, no extensions, group id `aregoland-space:<spaceId>`,
 * ratchet tree in the Welcome), every message as `MLSMessage` bytes in hex.
 *
 * The scenario runs under the seeded stand-in (`env.ts`: X25519/Ed25519 keys,
 * `getRandomValues` and ts-mls' `Math.random` greasing), so it repeats byte
 * for byte — the check replays it to get the web devices' states back.
 *
 *   mls.json        web → core. Alice founds `vektor-haus` and adds, in one
 *                   commit, the core device AL-KERN (its key package from
 *                   `mls-core-client.json`), Carol and Erin; Alice and Carol
 *                   speak; Alice removes Carol, speaks, removes Erin, speaks
 *                   (one device per commit — the case of cover 3645); the GroupInfo
 *                   of epoch 2 for an external join; and Dave's key package
 *                   with its private half, for the core's own group.
 *   mls-core.json   core → web, written by `core/examples/mls_vectors.rs`
 *                   and passed through: the check opens it with ts-mls —
 *                   Alice reads the core member (a message, its key update,
 *                   a message after it); Dave joins the core's group and
 *                   reads it on.
 *   mls-core-client.json  the core device, passed through (its state opens
 *                   the Welcome of mls.json in `core/tests/vectors_mls.rs`).
 */
import { readFileSync } from 'node:fs';
import { hex, installEnv, unhex } from './env';

type Mls = typeof import('ts-mls');
const SUITE = 'MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519';
const DIR = new URL('../../../native/shared/generated/vectors/', import.meta.url);
/**
 * The ts-mls the files were written with. Another one draws its randomness
 * differently, so the files cannot repeat: a work folder whose node_modules
 * still held 1.6.2 saw „mls.json differs" and an OperationError (3640bf).
 */
const TS_MLS = '1.6.4';

function assertTsMls() {
  const installed = JSON.parse(readFileSync(new URL('../../../node_modules/ts-mls/package.json', import.meta.url), 'utf-8')).version;
  if (installed !== TS_MLS) throw new Error(`mls vectors: ts-mls ${installed} is installed, the files were written with ${TS_MLS} — node_modules is stale (pnpm install), or a new ts-mls needs the files written again`);
}
const readJson = (name: string) => JSON.parse(readFileSync(new URL(name, DIR), 'utf-8'));
const utf8 = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);

/** JSON with keys sorted at every level — the file's own order. */
const sorted = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

const ALICE = 'AL-WEB-A';
const CAROL = 'AL-WEB-C';
const DAVE = 'AL-WEB-D';
const ERIN = 'AL-WEB-E';
const SPACE = 'vektor-haus';

function decode(mls: Mls, b: Uint8Array) {
  const d = mls.decodeMlsMessage(b, 0) as unknown;
  return (Array.isArray(d) ? d[0] : d) as ReturnType<Mls['decodeMlsMessage']> extends infer R ? (R extends [infer M, number] ? M : R) : never;
}

async function keyPackage(mls: Mls, impl: Awaited<ReturnType<Mls['getCiphersuiteImpl']>>, id: string) {
  return mls.generateKeyPackage({ credentialType: 'basic', identity: utf8(id) }, mls.defaultCapabilities(), mls.defaultLifetime, [], impl);
}

const encode = (mls: Mls, m: Parameters<Mls['encodeMlsMessage']>[0]) => hex(mls.encodeMlsMessage(m));

function leafOf(state: { ratchetTree: unknown[] }, id: string): number {
  const tree = state.ratchetTree as ({ nodeType?: string; leaf?: { credential?: { identity?: Uint8Array } } } | undefined)[];
  for (let i = 0; i < tree.length; i += 2) {
    const ident = tree[i]?.leaf?.credential?.identity;
    if (ident && text(ident) === id) return i / 2;
  }
  throw new Error(`mls vectors: ${id} not in the tree`);
}

/** The whole web side, deterministic: the doc and the web devices' states. */
async function scenario() {
  assertTsMls();
  const mls = await import('ts-mls');
  const impl = await mls.getCiphersuiteImpl(mls.getCiphersuiteFromName(SUITE));
  const core = readJson('mls-core-client.json') as { deviceId: string; keyPackageHex: string };
  const coreKp = decode(mls, unhex(core.keyPackageHex));
  if (coreKp.wireformat !== 'mls_key_package') throw new Error('mls vectors: the core key package is no key package');
  // ts-mls checks a key package's lifetime against the clock; openmls makes
  // them valid from an hour before they were written. So this file's clock is
  // the core key package's start plus two hours — fixed by the committed
  // client file, not by the machine (env.ts's own clock lies before it).
  const lifetime = (coreKp.keyPackage.leafNode as { lifetime?: { notBefore: bigint } }).lifetime;
  if (!lifetime) throw new Error('mls vectors: the core key package has no lifetime');
  const clock = Number(lifetime.notBefore + 7200n) * 1000;
  Date.now = () => clock;

  const alice = await keyPackage(mls, impl, ALICE);
  const carol = await keyPackage(mls, impl, CAROL);
  const erin = await keyPackage(mls, impl, ERIN);
  const dave = await keyPackage(mls, impl, DAVE);
  let a = await mls.createGroup(utf8(`aregoland-space:${SPACE}`), alice.publicPackage, alice.privatePackage, [], impl);
  const add = await mls.createCommit({ state: a, cipherSuite: impl }, {
    extraProposals: [
      { proposalType: 'add', add: { keyPackage: coreKp.keyPackage } },
      { proposalType: 'add', add: { keyPackage: carol.publicPackage } },
      { proposalType: 'add', add: { keyPackage: erin.publicPackage } },
    ] as never,
    ratchetTreeExtension: true,
  });
  a = add.newState;
  const welcome = { welcome: add.welcome!, wireformat: 'mls_welcome' as const, version: 'mls10' as const };
  let c = await mls.joinGroup(add.welcome!, carol.publicPackage, carol.privatePackage, mls.emptyPskIndex, impl);

  const messages: { kind: string; from: string; hex: string; text?: string; epoch: number }[] = [];
  const say = async (who: 'a' | 'c', words: string) => {
    const st = who === 'a' ? a : c;
    const m = await mls.createApplicationMessage(st, utf8(words), impl);
    if (who === 'a') a = m.newState; else c = m.newState;
    const wire = { privateMessage: m.privateMessage, wireformat: 'mls_private_message' as const, version: 'mls10' as const };
    // The other web member reads it, as it would live.
    const other = who === 'a' ? c : a;
    const r = await mls.processPrivateMessage(other, m.privateMessage, mls.emptyPskIndex, impl);
    if (who === 'a') c = r.newState; else a = r.newState;
    messages.push({ kind: 'application', from: who === 'a' ? ALICE : CAROL, hex: encode(mls, wire), text: words, epoch: Number(st.groupContext.epoch) });
  };
  await say('a', 'Hallo Haus, hier spricht die Web-App');
  await say('c', 'Carol grüßt – äöüß');
  // One device per commit: a single removal is the case ts-mls 1.6.2 sent
  // without an UpdatePath (the removed device could derive the next epoch;
  // openmls refuses such a commit). 1.6.4 fixed it (cover 3645) — the core
  // reading these two commits is the proof across web and core.
  const lastBeforeAway = c;
  for (const [who, words] of [[CAROL, 'nach Carols Abschied'], [ERIN, 'nach Erins Abschied']] as const) {
    const removal = await mls.createCommit({ state: a, cipherSuite: impl }, {
      extraProposals: [{ proposalType: 'remove', remove: { removed: leafOf(a, who) } }] as never,
      ratchetTreeExtension: true,
    });
    a = removal.newState;
    messages.push({ kind: 'commit', from: ALICE, hex: encode(mls, removal.commit), epoch: Number(a.groupContext.epoch) });
    const late = await mls.createApplicationMessage(a, utf8(words), impl);
    a = late.newState;
    messages.push({ kind: 'application', from: ALICE, hex: encode(mls, { privateMessage: late.privateMessage, wireformat: 'mls_private_message', version: 'mls10' }), text: words, epoch: Number(a.groupContext.epoch) });
  }
  const gi = await mls.createGroupInfoWithExternalPubAndRatchetTree(a, [], impl);

  const doc = {
    format: 'mls',
    sources: ['src/app/lib/mls/group-manager.ts', 'src/app/lib/mls/key-package.ts', `ts-mls ${TS_MLS}`],
    note: 'RFC 9420 MLSMessage bytes (TLS) in hex. Suite 0x0001, basic credential identity = UTF-8 device id, group id = UTF-8 "aregoland-space:vektor-haus". The core device AL-KERN (mls-core-client.json) joins with welcomeHex, then reads messages in order (application: sender + text; commit: the group is at epoch afterwards, AL-KERN still a member; two commits, each removing one device — each carries an UpdatePath since ts-mls 1.6.4). groupInfoHex = GroupInfo with external_pub and ratchet_tree at the last epoch — ts-mls writes external_pub as the raw key without the RFC 9420 length prefix, so openmls cannot read it (measured 3640h). dave = a web key package with its private half (initPrivateKey, hpkePrivateKey, signaturePrivateKey), for the core to add.',
    groupId: `aregoland-space:${SPACE}`,
    coreDevice: core.deviceId,
    welcomeHex: encode(mls, welcome),
    messages,
    groupInfoHex: encode(mls, { groupInfo: gi, wireformat: 'mls_group_info', version: 'mls10' }),
    dave: {
      deviceId: DAVE,
      keyPackageHex: encode(mls, { keyPackage: dave.publicPackage, wireformat: 'mls_key_package', version: 'mls10' }),
      privateHex: {
        initPrivateKey: hex(dave.privatePackage.initPrivateKey),
        hpkePrivateKey: hex(dave.privatePackage.hpkePrivateKey),
        signaturePrivateKey: hex(dave.privatePackage.signaturePrivateKey),
      },
    },
  };
  return { doc, mls, impl, alice: a, carolAway: lastBeforeAway, dave };
}

export async function build() {
  const env = installEnv('mls');
  try {
    return (await scenario()).doc;
  } finally {
    env.restore();
  }
}

/** The web reads its own line again: Carol (replayed) is out after the removal. */
export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('mls');
  try {
    const s = await scenario();
    if (sorted(s.doc) !== sorted(doc)) bad.push('mls: the scenario does not repeat');
    const { mls, impl } = s;
    const last = doc.messages[doc.messages.length - 1];
    const m = decode(mls, unhex(last.hex));
    if (m.wireformat !== 'mls_private_message') bad.push('mls: the last message is no private message');
    else {
      let read = false;
      try { await mls.processPrivateMessage(s.carolAway, m.privateMessage, mls.emptyPskIndex, impl); read = true; } catch { /* refused, as it must be */ }
      if (read) bad.push('mls: the removed member reads the message after its removal');
    }
  } finally {
    env.restore();
  }
  return bad;
}

/** `mls-core.json`, the core's line, opened by ts-mls (see the head). */
export const core = {
  async build() {
    return readJson('mls-core.json');
  },
  async check(doc: { member: { deviceId: string; messages: { kind: string; hex: string; text?: string; epoch: number }[] }; own: { founder: string; groupId: string; welcomeHex: string; messages: { kind: string; hex: string; text?: string; epoch: number }[] } }): Promise<string[]> {
    const bad: string[] = [];
    const env = installEnv('mls');
    try {
      const s = await scenario();
      const { mls, impl } = s;
      // Alice reads the core member AL-KERN: a message, its key update, a
      // message after it.
      let a = s.alice;
      for (const [i, m] of doc.member.messages.entries()) {
        const msg = decode(mls, unhex(m.hex));
        const r = msg.wireformat === 'mls_private_message'
          ? await mls.processPrivateMessage(a, msg.privateMessage, mls.emptyPskIndex, impl)
          : msg.wireformat === 'mls_public_message'
            ? await mls.processPublicMessage(a, msg.publicMessage, mls.emptyPskIndex, impl)
            : null;
        if (!r) { bad.push(`mls-core: member message ${i} has wire format ${msg.wireformat}`); continue; }
        a = r.newState;
        if (m.kind === 'application' && (r.kind !== 'applicationMessage' || text((r as { message: Uint8Array }).message) !== m.text)) bad.push(`mls-core: Alice does not read the core member's message ${i}`);
        if (Number(a.groupContext.epoch) !== m.epoch) bad.push(`mls-core: after member message ${i} Alice is at epoch ${a.groupContext.epoch}, not ${m.epoch}`);
      }
      // Dave joins the core's group and reads it on.
      const welcome = decode(mls, unhex(doc.own.welcomeHex));
      if (welcome.wireformat !== 'mls_welcome') { bad.push('mls-core: no Welcome'); return bad; }
      let d = await mls.joinGroup(welcome.welcome, s.dave.publicPackage, s.dave.privatePackage, mls.emptyPskIndex, impl);
      if (text(d.groupContext.groupId) !== doc.own.groupId) bad.push('mls-core: the core\'s group has another id');
      for (const [i, m] of doc.own.messages.entries()) {
        const msg = decode(mls, unhex(m.hex));
        const r = msg.wireformat === 'mls_private_message'
          ? await mls.processPrivateMessage(d, msg.privateMessage, mls.emptyPskIndex, impl)
          : msg.wireformat === 'mls_public_message'
            ? await mls.processPublicMessage(d, msg.publicMessage, mls.emptyPskIndex, impl)
            : null;
        if (!r) { bad.push(`mls-core: message ${i} has wire format ${msg.wireformat}`); continue; }
        d = r.newState;
        if (m.kind === 'application' && (r.kind !== 'applicationMessage' || text((r as { message: Uint8Array }).message) !== m.text)) bad.push(`mls-core: Dave does not read message ${i}`);
        if (Number(d.groupContext.epoch) !== m.epoch) bad.push(`mls-core: after message ${i} Dave is at epoch ${d.groupContext.epoch}, not ${m.epoch}`);
      }
    } finally {
      env.restore();
    }
    return bad;
  },
};

/** `mls-core-client.json`, passed through; read by the scenario above. */
export const coreClient = {
  async build() {
    return readJson('mls-core-client.json');
  },
  async check(doc: { deviceId: string; keyPackageHex: string; stateHex: string }): Promise<string[]> {
    const mls = await import('ts-mls');
    const kp = decode(mls, unhex(doc.keyPackageHex));
    return kp.wireformat === 'mls_key_package' && text(kp.keyPackage.leafNode.credential.identity as Uint8Array) === doc.deviceId
      ? []
      : ['mls-core-client: the key package is not the core device\'s'];
  },
};
