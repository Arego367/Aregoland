/**
 * The web's stored MLS forms from the ts-mls days (3901a, card 0.132): what a
 * device kept while its houses ran on ts-mls 1.6.4, which the core opens once
 * (`core/src/mls/legacy.rs`). Written with ts-mls 1.6.4 under the seeded
 * stand-in (3901a) and FROZEN since ts-mls left the app (3901s): passed
 * through as committed; the checks read them with the core's MLS module the
 * app runs on (`src/app/lib/core/mls-core.ts`, card 6 6.141). When they were
 * written, ts-mls read `mls-legacy-core.json` too (Bob and Carol at the
 * records' point read the core-run Alice; Carol nothing after her removal).
 *
 *   mls-legacy.json       web → core: two group records as `group-store.ts`
 *                         kept them, the messages Bob skipped before his record
 *                         and the one he read, the line after the records, Erin's
 *                         bag value with her Welcome, the house cloud's file key.
 *                         Check: Bob's record opens once into a core state, reads
 *                         the skipped messages and the line, never the one read
 *                         before; Erin joins; Alice's record gives the file key.
 *   mls-legacy-core.json  core → web: Alice's record, opened by the core, speaks,
 *                         removes Carol, speaks. Check: Bob (opened from his record)
 *                         reads all three.
 */
import { readFileSync } from 'node:fs';

const DIR = new URL('../../../native/shared/generated/vectors/', import.meta.url);
const readJson = (name: string) => JSON.parse(readFileSync(new URL(name, DIR), 'utf-8'));
const unhex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const text = (s: string) => Buffer.from(s, 'base64').toString('utf8');

async function mlsModule() {
  const { loadMlsModule } = await import('../../../src/app/lib/core/mls-core');
  return loadMlsModule();
}

type Msg = { kind: string; from?: string; hex: string; text?: string; epoch?: number };
type Doc = {
  groupId: string;
  records: Record<'alice' | 'bob', { encodedState: string; epoch: number }>;
  late: Msg[];
  readBefore: Msg[];
  line: Msg[];
  erin: { keyPackageHex: string; bagValue: string; welcomeHex: string };
  cloud: { label: string; contextHex: string; keyHex: string };
};

type Mod = Awaited<ReturnType<typeof mlsModule>>;

/** Reads `msgs` in order; returns the state after, or null where one did not read as written. */
function read(m: Mod, state: string, space: string, msgs: Msg[], who: string, bad: string[]): string | null {
  let st = state;
  for (const [i, msg] of msgs.entries()) {
    let r: { kind: string; sender?: string; plaintext?: string; stillMember?: boolean; after: { state: string; epoch: number } | null };
    try { r = JSON.parse(m.mls_process(unb64(st), space, unhex(msg.hex))); } catch (e) { bad.push(`${who}: message ${i} does not read (${(e as Error).message})`); return null; }
    const isText = msg.kind === 'application' || msg.kind === 'after-removal';
    if (isText && (r.kind !== 'application' || text(r.plaintext ?? '') !== msg.text)) bad.push(`${who}: message ${i} reads as other content`);
    if (msg.kind === 'commit' && (r.kind !== 'commit' || r.stillMember !== true)) bad.push(`${who}: commit ${i} not taken`);
    if (!r.after) { bad.push(`${who}: no state after message ${i}`); return null; }
    if (msg.epoch !== undefined && r.after.epoch !== msg.epoch) bad.push(`${who}: after message ${i} at epoch ${r.after.epoch}, not ${msg.epoch}`);
    st = r.after.state;
  }
  return st;
}

function open(m: Mod, doc: Doc, who: 'alice' | 'bob', bad: string[]): string | null {
  const space = doc.groupId.replace('aregoland-space:', '');
  const o = JSON.parse(m.mls_group_open(unb64(doc.records[who].encodedState), space)) as { state: string; legacy: boolean };
  if (!o.legacy) bad.push(`mls-legacy: ${who}'s record does not read as a ts-mls record`);
  return o.state;
}

export async function build() {
  return readJson('mls-legacy.json');
}

export async function check(doc: Doc): Promise<string[]> {
  const bad: string[] = [];
  const m = await mlsModule();
  const space = doc.groupId.replace('aregoland-space:', '');
  const bob = open(m, doc, 'bob', bad);
  if (bob) {
    let refused = false;
    try { m.mls_process(unb64(bob), space, unhex(doc.readBefore[0].hex)); } catch { refused = true; }
    if (!refused) bad.push('mls-legacy: Bob reads a message again he read before his record');
    const afterLate = read(m, bob, space, doc.late, 'mls-legacy late', bad);
    if (afterLate) read(m, afterLate, space, doc.line, 'mls-legacy line', bad);
  }
  const erin = m.mls_private_open(unhex(doc.erin.keyPackageHex), doc.erin.bagValue);
  const joined = JSON.parse(m.mls_join(erin, unhex(doc.erin.welcomeHex), space)) as { state: string };
  read(m, joined.state, space, doc.line.slice(2), 'mls-legacy Erin', bad);
  const alice = open(m, doc, 'alice', bad);
  if (alice) {
    const info = JSON.parse(m.mls_info(unb64(alice), space)) as { exporterSecret: string };
    if (hex(m.mls_exporter(unb64(info.exporterSecret), doc.cloud.label, unhex(doc.cloud.contextHex), 32)) !== doc.cloud.keyHex) bad.push('mls-legacy: the house cloud key differs from what ts-mls gave');
  }
  return bad;
}

/** `mls-legacy-core.json`: Bob, opened from his record, reads what the core-run Alice sent. */
export const core = {
  async build() {
    return readJson('mls-legacy-core.json');
  },
  async check(doc: { messages: Msg[] }): Promise<string[]> {
    const bad: string[] = [];
    const m = await mlsModule();
    const legacy = readJson('mls-legacy.json') as Doc;
    const space = legacy.groupId.replace('aregoland-space:', '');
    const bob = open(m, legacy, 'bob', bad);
    if (bob) read(m, bob, space, doc.messages, 'mls-legacy-core', bad);
    return bad;
  },
};
