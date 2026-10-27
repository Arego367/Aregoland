/**
 * MLS vectors (N1, 3640h): a house group as the web app's ts-mls ran it, and
 * the core's answer to it. Written with ts-mls 1.6.4 under the seeded
 * stand-in (3640ac) and FROZEN since ts-mls left the app (3901s, Aras
 * 3640u/w): the files are passed through as committed, and every check reads
 * them with the core's MLS module the app now runs on
 * (`src/app/lib/core/mls-core.ts`, card 6 6.141) — the same reader as
 * `core/tests/vectors_mls.rs`, through the web's face.
 *
 *   mls.json        web → core. Alice founds `vektor-haus` and adds, in one
 *                   commit, the core device AL-KERN (its key package from
 *                   `mls-core-client.json`), Carol and Erin; Alice and Carol
 *                   speak; Alice removes Carol, speaks, removes Erin, speaks;
 *                   the GroupInfo of epoch 2 (ts-mls' external_pub without the
 *                   RFC length prefix — not readable, card 0.133); Dave's key
 *                   package with its private half. Check: AL-KERN joins the
 *                   Welcome and reads every message with its sender and epoch.
 *   mls-core.json   core → web, written by `core/examples/mls_vectors.rs -- line`.
 *                   Check: Dave (his ts-mls private half, opened as a bag
 *                   value) joins the core's own group and reads it on. The
 *                   member half (AL-KERN speaking in Alice's group) was read by
 *                   ts-mls when it was written; Alice's ts-mls state exists
 *                   nowhere since.
 *   mls-core-client.json  the core device; check: its key package names it.
 */
import { readFileSync } from 'node:fs';

const DIR = new URL('../../../native/shared/generated/vectors/', import.meta.url);
const readJson = (name: string) => JSON.parse(readFileSync(new URL(name, DIR), 'utf-8'));
const unhex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, 'base64'));
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
const text = (s: string) => Buffer.from(s, 'base64').toString('utf8');

async function mlsModule() {
  const { loadMlsModule } = await import('../../../src/app/lib/core/mls-core');
  return loadMlsModule();
}

type Line = { kind: string; from?: string; hex: string; text?: string; epoch: number }[];

/** Reads `line` in order from `state`; what does not read as written goes into `bad`. */
function readLine(m: Awaited<ReturnType<typeof mlsModule>>, state: string, space: string, line: Line, who: string, bad: string[]): void {
  let st = state;
  for (const [i, msg] of line.entries()) {
    let r: { kind: string; sender?: string; plaintext?: string; epoch?: number; stillMember?: boolean; after: { state: string; epoch: number } | null };
    try {
      r = JSON.parse(m.mls_process(unb64(st), space, unhex(msg.hex)));
    } catch (e) {
      bad.push(`${who}: message ${i} does not read (${(e as Error).message})`);
      return;
    }
    if (msg.kind === 'application' && (r.kind !== 'application' || text(r.plaintext ?? '') !== msg.text || (msg.from && r.sender !== msg.from))) bad.push(`${who}: message ${i} reads as other content`);
    if (msg.kind === 'commit' && (r.kind !== 'commit' || r.stillMember !== true)) bad.push(`${who}: commit ${i} not taken`);
    if (!r.after) { bad.push(`${who}: no state after message ${i}`); return; }
    if (r.after.epoch !== msg.epoch) bad.push(`${who}: after message ${i} at epoch ${r.after.epoch}, not ${msg.epoch}`);
    st = r.after.state;
  }
}

/** ts-mls' private key package (hex fields) as the bag value key-package.ts kept. */
function bagValue(p: { initPrivateKey: string; hpkePrivateKey: string; signaturePrivateKey: string }): string {
  const f = (h: string) => b64(unhex(h));
  return b64(new TextEncoder().encode(JSON.stringify({ initPrivateKey: f(p.initPrivateKey), hpkePrivateKey: f(p.hpkePrivateKey), signaturePrivateKey: f(p.signaturePrivateKey) })));
}

export async function build() {
  return readJson('mls.json');
}

/** AL-KERN, the core device, joins the web's Welcome and reads the web's line. */
export async function check(doc: { groupId: string; coreDevice: string; welcomeHex: string; messages: Line }): Promise<string[]> {
  const bad: string[] = [];
  const m = await mlsModule();
  const space = doc.groupId.replace('aregoland-space:', '');
  const client = readJson('mls-core-client.json') as { stateHex: string };
  const joined = JSON.parse(m.mls_join(unhex(client.stateHex), unhex(doc.welcomeHex), space)) as { state: string; members: string[]; epoch: number };
  if (!joined.members.includes(doc.coreDevice) || joined.epoch !== 1) bad.push('mls: the core device does not join the web group at epoch 1');
  readLine(m, joined.state, space, doc.messages, 'mls', bad);
  return bad;
}

/** `mls-core.json`, the core's line: Dave joins the core's own group and reads it on. */
export const core = {
  async build() {
    return readJson('mls-core.json');
  },
  async check(doc: { own: { groupId: string; welcomeHex: string; messages: Line } }): Promise<string[]> {
    const bad: string[] = [];
    const m = await mlsModule();
    const web = readJson('mls.json') as { dave: { keyPackageHex: string; privateHex: { initPrivateKey: string; hpkePrivateKey: string; signaturePrivateKey: string } } };
    const space = doc.own.groupId.replace('aregoland-space:', '');
    const priv = m.mls_private_open(unhex(web.dave.keyPackageHex), bagValue(web.dave.privateHex));
    const joined = JSON.parse(m.mls_join(priv, unhex(doc.own.welcomeHex), space)) as { state: string };
    readLine(m, joined.state, space, doc.own.messages, 'mls-core', bad);
    return bad;
  },
};

/** `mls-core-client.json`: its key package names the core device. */
export const coreClient = {
  async build() {
    return readJson('mls-core-client.json');
  },
  async check(doc: { deviceId: string; keyPackageHex: string }): Promise<string[]> {
    const m = await mlsModule();
    return m.mls_key_package_identity(unhex(doc.keyPackageHex)) === doc.deviceId ? [] : ["mls-core-client: the key package is not the core device's"];
  },
};
