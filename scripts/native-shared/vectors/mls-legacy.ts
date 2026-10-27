/**
 * The web's stored MLS forms from the ts-mls days (3901a, card 0.132): what a
 * device kept while its houses ran on ts-mls 1.6.4, which the core opens once
 * when the web moves onto it (`core/src/mls/legacy.rs`).
 *
 *   mls-legacy.json       web → core. Alice founds `alt-haus` and adds Bob and
 *                         Carol; they speak; Carol sends three messages of
 *                         which Bob reads only the third (two generations
 *                         skipped). Then the two group records are taken as
 *                         `group-store.ts` keeps them (`encodedState` =
 *                         `encodeGroupState`, base64; `encodedKeyPackage`),
 *                         and the line goes on without them: Carol's two late
 *                         messages, a fourth message, Alice adds Erin (whose
 *                         private key package is a bag entry of
 *                         `key-package.ts`: base64 of the JSON with the three
 *                         private keys) and speaks. The house cloud's file key
 *                         of Alice's epoch (`mlsExporter`, `space-cloud-
 *                         crypto.ts`'s label and context) beside it.
 *   mls-legacy-core.json  core → web, written by `core/examples/mls_vectors.rs
 *                         -- legacy` from Alice's record and passed through:
 *                         the check opens it with ts-mls — Bob and Carol (at
 *                         the records' point) read what the core-run Alice
 *                         says, take her commit that removes Carol, and Bob
 *                         reads on.
 */
import { readFileSync } from 'node:fs';
import { b64, hex, installEnv, unhex } from './env';

type Mls = typeof import('ts-mls');
const SUITE = 'MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519';
const DIR = new URL('../../../native/shared/generated/vectors/', import.meta.url);
const readJson = (name: string) => JSON.parse(readFileSync(new URL(name, DIR), 'utf-8'));
const utf8 = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const sorted = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

const ALICE = 'AL-ALT-A';
const BOB = 'AL-ALT-B';
const CAROL = 'AL-ALT-C';
const ERIN = 'AL-ALT-E';
const SPACE = 'alt-haus';
// space-cloud-crypto.ts: KEY_LABEL and exporterContext.
const CLOUD_LABEL = 'aregoland/space-cloud/file-key/v1';
const cloudContext = (epoch: number) => utf8(`space=${SPACE}|epoch=${epoch}`);

type State = Awaited<ReturnType<Mls['createGroup']>>;

function decode(mls: Mls, b: Uint8Array) {
  const d = mls.decodeMlsMessage(b, 0) as unknown;
  return (Array.isArray(d) ? d[0] : d) as ReturnType<Mls['decodeMlsMessage']> extends infer R ? (R extends [infer M, number] ? M : R) : never;
}
const wire = (mls: Mls, m: Parameters<Mls['encodeMlsMessage']>[0]) => mls.encodeMlsMessage(m);
const kpWire = (mls: Mls, kp: { publicPackage: unknown }) => wire(mls, { keyPackage: kp.publicPackage as never, wireformat: 'mls_key_package', version: 'mls10' });
const priv = (p: { initPrivateKey: Uint8Array; hpkePrivateKey: Uint8Array; signaturePrivateKey: Uint8Array }) =>
  // key-package.ts: btoa(JSON.stringify({initPrivateKey, hpkePrivateKey, signaturePrivateKey})), each base64.
  b64(utf8(JSON.stringify({ initPrivateKey: b64(p.initPrivateKey), hpkePrivateKey: b64(p.hpkePrivateKey), signaturePrivateKey: b64(p.signaturePrivateKey) })));

function leafOf(state: { ratchetTree: unknown[] }, id: string): number {
  const tree = state.ratchetTree as ({ leaf?: { credential?: { identity?: Uint8Array } } } | undefined)[];
  for (let i = 0; i < tree.length; i += 2) {
    const ident = tree[i]?.leaf?.credential?.identity;
    if (ident && text(ident) === id) return i / 2;
  }
  throw new Error(`mls-legacy: ${id} not in the tree`);
}

async function scenario() {
  const mls = await import('ts-mls');
  const impl = await mls.getCiphersuiteImpl(mls.getCiphersuiteFromName(SUITE));
  const kp = (id: string) => mls.generateKeyPackage({ credentialType: 'basic', identity: utf8(id) }, mls.defaultCapabilities(), mls.defaultLifetime, [], impl);
  const alice = await kp(ALICE);
  const bob = await kp(BOB);
  const carol = await kp(CAROL);
  const erin = await kp(ERIN);
  let a: State = await mls.createGroup(utf8(`aregoland-space:${SPACE}`), alice.publicPackage, alice.privatePackage, [], impl);
  const add = await mls.createCommit({ state: a, cipherSuite: impl }, {
    extraProposals: [{ proposalType: 'add', add: { keyPackage: bob.publicPackage } }, { proposalType: 'add', add: { keyPackage: carol.publicPackage } }] as never,
    ratchetTreeExtension: true,
  });
  a = add.newState;
  let b: State = await mls.joinGroup(add.welcome!, bob.publicPackage, bob.privatePackage, mls.emptyPskIndex, impl);
  let c: State = await mls.joinGroup(add.welcome!, carol.publicPackage, carol.privatePackage, mls.emptyPskIndex, impl);
  const st = { a, b, c } as Record<'a' | 'b' | 'c', State>;
  const send = async (from: 'a' | 'b' | 'c', words: string) => {
    const m = await mls.createApplicationMessage(st[from], utf8(words), impl);
    st[from] = m.newState;
    return { bytes: wire(mls, { privateMessage: m.privateMessage, wireformat: 'mls_private_message', version: 'mls10' }), pm: m.privateMessage, words };
  };
  const read = async (who: 'a' | 'b' | 'c', m: { pm: unknown }) => {
    const r = await mls.processPrivateMessage(st[who], m.pm as never, mls.emptyPskIndex, impl);
    st[who] = r.newState;
  };
  const m1 = await send('a', 'Willkommen im alten Haus');
  await read('b', m1); await read('c', m1);
  const c1 = await send('c', 'Carol eins');
  const c2 = await send('c', 'Carol zwei');
  const c3 = await send('c', 'Carol drei – äöü');
  await read('a', c1); await read('a', c2); await read('a', c3);
  await read('b', c3); // Bob skips one and two: they wait as unused generations
  const b1 = await send('b', 'Bob antwortet');
  await read('a', b1); await read('c', b1);

  // The two records, as group-store.ts keeps them at this point.
  const records = {
    alice: { encodedState: b64(mls.encodeGroupState(st.a)), encodedKeyPackage: b64(kpWire(mls, alice)), epoch: Number(st.a.groupContext.epoch) },
    bob: { encodedState: b64(mls.encodeGroupState(st.b)), encodedKeyPackage: b64(kpWire(mls, bob)), epoch: Number(st.b.groupContext.epoch) },
  };
  const atRecords = { a: st.a, b: st.b, c: st.c };
  const cloudKey = await mls.mlsExporter(st.a.keySchedule.exporterSecret, CLOUD_LABEL, cloudContext(records.alice.epoch), 32, impl);

  // The line goes on without the records.
  const c4 = await send('c', 'Carol vier');
  await read('a', c4); await read('b', c4);
  const addErin = await mls.createCommit({ state: st.a, cipherSuite: impl }, {
    extraProposals: [{ proposalType: 'add', add: { keyPackage: erin.publicPackage } }] as never,
    ratchetTreeExtension: true,
  });
  st.a = addErin.newState;
  const welcomeErin = wire(mls, { welcome: addErin.welcome!, wireformat: 'mls_welcome', version: 'mls10' });
  const after = await send('a', 'Erin ist da');

  const doc = {
    format: 'mls-legacy',
    sources: ['src/app/lib/mls/group-store.ts', 'src/app/lib/mls/group-manager.ts', 'src/app/lib/mls/key-package.ts', 'src/app/lib/space-cloud-crypto.ts', 'ts-mls 1.6.4'],
    note: 'Stored forms of the ts-mls days. records.<who>.encodedState = base64 of ts-mls encodeGroupState (what group-store.ts keeps), encodedKeyPackage = base64 MLSMessage key package. erin.bagValue = a key-package.ts bag value (base64 of JSON {initPrivateKey, hpkePrivateKey, signaturePrivateKey}, each base64) for erin.keyPackageHex. late = Carol\'s two messages Bob skipped before his record (read after opening it); readBefore = the one he read before it (never read again); line in order: Carol\'s fourth message, Alice\'s commit adding Erin, Alice\'s message after it. cloud = mlsExporter(exporterSecret of Alice\'s record, label, context, 32).',
    groupId: `aregoland-space:${SPACE}`,
    members: [ALICE, BOB, CAROL],
    records,
    late: [c1, c2].map((m) => ({ from: CAROL, hex: hex(m.bytes), text: m.words })),
    readBefore: [c3].map((m) => ({ from: CAROL, hex: hex(m.bytes), text: m.words })),
    line: [
      { kind: 'application', from: CAROL, hex: hex(c4.bytes), text: c4.words, epoch: records.bob.epoch },
      { kind: 'commit', from: ALICE, hex: hex(wire(mls, addErin.commit)), epoch: Number(st.a.groupContext.epoch) },
      { kind: 'application', from: ALICE, hex: hex(after.bytes), text: after.words, epoch: Number(st.a.groupContext.epoch) },
    ],
    erin: { deviceId: ERIN, keyPackageHex: hex(kpWire(mls, erin)), bagValue: priv(erin.privatePackage), welcomeHex: hex(welcomeErin) },
    cloud: { label: CLOUD_LABEL, contextHex: hex(cloudContext(records.alice.epoch)), epoch: records.alice.epoch, keyHex: hex(cloudKey) },
  };
  return { doc, mls, impl, atRecords };
}

export async function build() {
  const env = installEnv('mls-legacy');
  try {
    return (await scenario()).doc;
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const env = installEnv('mls-legacy');
  try {
    const s = await scenario();
    return sorted(s.doc) === sorted(doc) ? [] : ['mls-legacy: the scenario does not repeat'];
  } finally {
    env.restore();
  }
}

/** `mls-legacy-core.json`: what the core-run Alice (from her ts-mls record) sends, read by ts-mls. */
export const core = {
  async build() {
    return readJson('mls-legacy-core.json');
  },
  async check(doc: { messages: { kind: string; hex: string; text?: string; epoch: number }[] }): Promise<string[]> {
    const bad: string[] = [];
    const env = installEnv('mls-legacy');
    try {
      const s = await scenario();
      const { mls, impl } = s;
      for (const who of ['b', 'c'] as const) {
        let st = s.atRecords[who];
        for (const [i, m] of doc.messages.entries()) {
          const msg = decode(mls, unhex(m.hex));
          if (who === 'c' && m.kind === 'after-removal') {
            // Carol is out: what Alice says after the removal stays closed to her.
            let read = false;
            try { if (msg.wireformat === 'mls_private_message') { await mls.processPrivateMessage(st, msg.privateMessage, mls.emptyPskIndex, impl); read = true; } } catch { /* refused, as it must be */ }
            if (read) bad.push('mls-legacy-core: Carol reads after her removal');
            continue;
          }
          const r = msg.wireformat === 'mls_private_message'
            ? await mls.processPrivateMessage(st, msg.privateMessage, mls.emptyPskIndex, impl)
            : msg.wireformat === 'mls_public_message'
              ? await mls.processPublicMessage(st, msg.publicMessage, mls.emptyPskIndex, impl)
              : null;
          if (!r) { bad.push(`mls-legacy-core: message ${i} has wire format ${msg.wireformat}`); break; }
          st = r.newState;
          if (m.kind !== 'commit' && (r.kind !== 'applicationMessage' || text((r as { message: Uint8Array }).message) !== m.text)) bad.push(`mls-legacy-core: ${who} does not read message ${i}`);
          if (who === 'c' && m.kind === 'commit') {
            if ((st.groupActiveState as { kind?: string }).kind !== 'removedFromGroup') bad.push('mls-legacy-core: Carol does not learn she is out');
            continue;
          }
          if (Number(st.groupContext.epoch) !== m.epoch) bad.push(`mls-legacy-core: after message ${i} ${who} is at epoch ${st.groupContext.epoch}, not ${m.epoch}`);
        }
      }
    } finally {
      env.restore();
    }
    return bad;
  },
};
