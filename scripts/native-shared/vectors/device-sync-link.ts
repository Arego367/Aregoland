/**
 * The own-device mesh's link rules (5985f, card 0 §0.134.8, start module):
 * `device-sync-link.ts` — a direct try over the peer connection's state
 * (none, new, checking, connected, failed, …), the time since the offer
 * (around the 20 s stall), the tries so far (around the relay after 2),
 * whether the link is connected and the two device ids (who offers, also
 * past the UTF-16 / UTF-8 order split); which frame goes whole (around
 * 48,000 units), the relay's pause between pieces over the piece count
 * (around 64) and the direct retry's period. Each answer as JSON text.
 */
import { installEnv } from './env';

const STATES: Array<string | null> = [null, 'new', 'connecting', 'connected', 'disconnected', 'failed', 'closed', 'New', ''];
const WAITED = [-5, 0, 1, 19_999, 19_999.5, 20_000, 20_001, 1e12];
const TRIES = [0, 1, 2, 3, 1.5, -1];
const IDS: Array<[string, string]> = [
  ['aaaaaaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbbbbbb'],
  ['bbbbbbbbbbbbbbbbbbbbbbbb', 'aaaaaaaaaaaaaaaaaaaaaaaa'],
  ['aaaaaaaaaaaaaaaaaaaaaaaa', 'aaaaaaaaaaaaaaaaaaaaaaaa'],
  ['', 'aaaaaaaaaaaaaaaaaaaaaaaa'],
  ['aaaa', 'aaaab'],
  ['B', 'a'],
  ['', '\u{1F600}'],
  ['\u{1F600}', ''],
];
const LENS = [0, 1, 47_999, 48_000, 48_000.5, 48_001, 1e7, -1];
const TOTALS = [0, 1, 2, 63, 64, 64.5, 65, 4_000, -1];

export async function build() {
  const env = installEnv('device-sync-link-5985f');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  const { meshAttempt, meshWhole, meshGap, meshRetryMs } = await import('../../../src/app/lib/device-sync-link');
  const attempts: Array<Record<string, unknown>> = [];
  for (const cs of STATES) for (const waited of WAITED) for (const tries of TRIES) for (const connected of [false, true]) {
    attempts.push({ cs, waited, tries, connected, plan: JSON.stringify(meshAttempt(cs, waited, tries, connected, IDS[0][0], IDS[0][1])) });
  }
  const initiator = IDS.map(([own, peer]) => ({ own, peer, plan: JSON.stringify(meshAttempt(null, 0, 0, false, own, peer)) }));
  const whole = LENS.map((len) => ({ len, whole: JSON.stringify(meshWhole(len)) }));
  const gap = TOTALS.map((total) => ({ total, gap: JSON.stringify(meshGap(total)) }));
  return {
    about: "the own-device mesh's link rules (5985f, card 0 §0.134.8): device-sync-link.ts",
    attempts,
    initiator,
    whole,
    gap,
    retryMs: JSON.stringify(meshRetryMs()),
    sources: ['src/app/lib/device-sync-link.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.attempts.some((a) => (a.plan as string).includes('"relay":true'))) bad.push('device-sync-link: the relay never opens');
  if (!doc.attempts.some((a) => a.plan === '{"wait":true}')) bad.push('device-sync-link: a try never waits');
  if (!doc.initiator.some((a) => a.plan.includes('"initiator":false'))) bad.push('device-sync-link: this side always offers');
  if (!doc.whole.some((w) => w.whole === 'false')) bad.push('device-sync-link: no frame is ever split');
  return bad;
}
