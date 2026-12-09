/**
 * What the own-device sync takes from the line (5985e, card 0 §0.134.8,
 * start module): `device-sync-receive.ts` — `frameAdmit` over frames from the
 * line's peer and from others (not JSON, not objects, the rotation handshake,
 * sealed receipts with and without their fields, clear receipts before and
 * after the peer showed the sealed form, envelopes missing a field, from this
 * device, from another peer, with an odd id, repeats with the bound `ob`, an
 * other `ob` or none, in sealed and clear form, without a key, while the id
 * is being opened) with and without this device's id and a sync key; and
 * `receiptPlan` over this device's id, the line, sealed or clear and the key.
 * The replay memory and the sealed peers are the core's, set here before the
 * frames come. Each answer as JSON text.
 */
import { installEnv } from './env';

const ME = 'AL-RX-ME-0001';
const PEER = 'AL-RX-PEER-0002';
const OTHER = 'AL-RX-OTHER-0003';
const OLD = 'AL-RX-OLD-0004';

const env = (o: Record<string, unknown>) => JSON.stringify({ id: 'e-1', sender: PEER, iv: 'aXY=', ciphertext: 'Y3Q=', ...o });

const FRAMES: Array<[string, string]> = [
  ['not json', '{nope'],
  ['null', 'null'],
  ['a number', '5'],
  ['a text', '"x"'],
  ['a list', '[1,2]'],
  ['the rotation handshake', JSON.stringify({ _dsrot: 'offer', x: 1 })],
  ['rotation not text', JSON.stringify({ _dsrot: 1, id: 'e-9', sender: PEER, iv: 'a', ciphertext: 'b' })],
  ['sealed receipt', JSON.stringify({ _dsack2: 1, sender: PEER, iv: 'aXY=', ciphertext: 'Y3Q=' })],
  ['sealed receipt from me', JSON.stringify({ _dsack2: 1, sender: ME, iv: 'a', ciphertext: 'b' })],
  ['sealed receipt naming another', JSON.stringify({ _dsack2: 1, sender: OTHER, iv: 'a', ciphertext: 'b' })],
  ['sealed receipt without iv', JSON.stringify({ _dsack2: 1, sender: PEER, ciphertext: 'b' })],
  ['sealed receipt ciphertext not text', JSON.stringify({ _dsack2: 1, sender: PEER, iv: 'a', ciphertext: 5 })],
  ['sealed receipt marked 2', JSON.stringify({ _dsack2: 2, sender: PEER, iv: 'a', ciphertext: 'b' })],
  ['sealed receipt marked "1"', JSON.stringify({ _dsack2: '1', sender: PEER, iv: 'a', ciphertext: 'b', _dsack: 'ob-x' })],
  ['sealed receipt marked 1.0', '{"_dsack2":1.0,"sender":"AL-RX-PEER-0002","iv":"a","ciphertext":"b"}'],
  ['clear receipt', JSON.stringify({ _dsack: 'ob-1', sender: PEER })],
  ['clear receipt from me', JSON.stringify({ _dsack: 'ob-1', sender: ME })],
  ['clear receipt naming another', JSON.stringify({ _dsack: 'ob-1', sender: OTHER })],
  ['clear receipt ob not text', JSON.stringify({ _dsack: 7, sender: PEER, id: 'e-8', iv: 'a', ciphertext: 'b' })],
  ['envelope', env({})],
  ['envelope with ob', env({ id: 'e-2', ob: 'ob-2' })],
  ['envelope without id', env({ id: '' })],
  ['envelope without iv', env({ iv: null })],
  ['envelope without ciphertext', env({ ciphertext: 0 })],
  ['envelope without sender', env({ sender: '' })],
  ['envelope from me', env({ sender: ME })],
  ['envelope naming another', env({ sender: OTHER })],
  ['envelope id a number', env({ id: 42 })],
  ['repeat, the bound ob', env({ id: 'seen-sealed', ob: 'ob-s' })],
  ['repeat, another ob', env({ id: 'seen-sealed', ob: 'ob-other' })],
  ['repeat, no ob', env({ id: 'seen-sealed' })],
  ['repeat, clear form', env({ id: 'seen-clear', ob: 'ob-c' })],
  ['repeat, first had no ob', env({ id: 'seen-none', ob: 'ob-n' })],
  ['repeat, ob empty', env({ id: 'seen-none', ob: '' })],
  ['being opened', env({ id: 'busy' })],
];

const SETUPS: Array<{ label: string; own: string | null; hasKey: boolean; from: string }> = [
  { label: 'from the peer, key here', own: ME, hasKey: true, from: PEER },
  { label: 'from the peer, no key', own: ME, hasKey: false, from: PEER },
  { label: 'no device id yet', own: null, hasKey: true, from: PEER },
  { label: 'from the old sibling', own: ME, hasKey: true, from: OLD },
];

export async function build() {
  const e = installEnv('device-sync-receive-5985e');
  try {
    return await write();
  } finally {
    e.restore();
  }
}

async function write() {
  const { actCard, CoreCard } = await import('../../../src/app/lib/core/app-core');
  const { frameAdmit, receiptPlan } = await import('../../../src/app/lib/device-sync-receive');
  const act = (a: Record<string, unknown>) => actCard(CoreCard.Account, { sync: a });
  // The core's memory: two opened envelopes and the peer seen sealed; OLD never.
  act({ op: 'remember', id: 'seen-sealed', ob: 'ob-s', sealed: true });
  act({ op: 'remember', id: 'seen-clear', ob: 'ob-c', sealed: false });
  act({ op: 'remember', id: 'seen-none', sealed: true });
  act({ op: 'noteSealed', id: PEER });
  const admit: Array<{ setup: string; frame: string; take: string }> = [];
  for (const s of SETUPS) {
    for (const [label, raw0] of FRAMES) {
      const raw = s.from === OLD ? raw0.split(PEER).join(OLD) : raw0;
      admit.push({ setup: s.label, frame: label, take: JSON.stringify(frameAdmit(raw, s.from, s.own, s.hasKey, ['busy', 'other'])) });
    }
  }
  const receipts: Array<{ own: string | null; line: boolean; sealed: boolean; hasKey: boolean; plan: string }> = [];
  for (const own of [ME, null, ''] as Array<string | null>) for (const line of [true, false]) for (const sealed of [true, false]) for (const hasKey of [true, false]) {
    receipts.push({ own, line, sealed, hasKey, plan: JSON.stringify(receiptPlan(own, line, 'ob-"ä"\\', sealed, hasKey)) });
  }
  return {
    about: "what the own-device sync takes from the line, and its receipts (5985e, card 0 §0.134.8): device-sync-receive.ts",
    admit,
    receipts,
    sources: ['src/app/lib/device-sync-receive.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  for (const t of ['drop', 'rotation', 'sealedAck', 'clearAck', 'repeat', 'open']) {
    if (!doc.admit.some((a) => a.take.includes(`"take":"${t}"`))) bad.push(`device-sync-receive: no frame was ever taken as ${t}`);
  }
  for (const h of ['none', 'clear', 'seal', 'unsent']) {
    if (!doc.receipts.some((r) => r.plan.includes(`"how":"${h}"`))) bad.push(`device-sync-receive: no receipt was ever planned as ${h}`);
  }
  return bad;
}
