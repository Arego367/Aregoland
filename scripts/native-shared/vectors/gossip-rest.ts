/**
 * The rest of the gossip catch-up (5985i, card 0 §0.134.8, card App part
 * `gossip`): written by the web's own `gossip.ts` —
 *
 *   * the ask back (5724): one ask back per asker and line within 60 s (a
 *     second ask inside the gap refused, at the gap's end taken again), an
 *     asker asked again moving to the newest place, 256 askers remembered
 *     with the oldest dropped first, two lines apart;
 *   * the follow-up's rounds: a line asks again while it asked fewer than 12
 *     rounds;
 *   * the numbers the page reads: the batch size, the answerers' cooldown and
 *     the follow-up's gap.
 *
 * Each ask-back step records the answer and how many askers the line keeps.
 */
import { FIXED_NOW, installEnv } from './env';

export async function build() {
  const env = installEnv('gossip-rest-5985i');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const gs = await import('../../../src/app/lib/gossip');
  const T = FIXED_NOW;
  const lines: Record<string, InstanceType<typeof gs.AskBackGate>> = {};
  const askBack: Array<{ line: string; asker: string; at: number; due: boolean; remembered: number }> = [];
  const due = (line: string, asker: string, at: number) => {
    const g = (lines[line] ??= new gs.AskBackGate());
    const d = g.due(asker, T + at);
    askBack.push({ line, asker, at, due: d, remembered: g.remembered });
  };
  due('a', 'p1', 0);
  due('a', 'p1', 1);
  due('a', 'p1', 59_999);
  due('a', 'p1', 60_000);
  due('a', 'p1', 60_001);
  due('a', 'p2', 60_001);
  due('b', 'p1', 60_002);
  due('a', 'Größe 😀', 70_000);
  due('a', '', 70_000);
  due('a', '', 70_001);
  due('a', 'p1', 30_000);
  // Fill past 256: p2 is the oldest after p1 moved, then fresh askers.
  due('a', 'p1', 200_000);
  for (let i = 0; i < 256; i++) due('a', `f${i}`, 200_001 + i);
  for (const asker of ['p2', 'Größe 😀', '', 'p1', 'f0', 'f255']) due('a', asker, 210_000);
  due('a', 'p1', 270_000);
  due('a', 'f1', 260_001);
  const followUp = [-1, 0, 1, 11, 11.5, 12, 12.5, 13, 100].map((rounds) => ({ rounds, may: gs.followUpMay(rounds) }));
  const l = gs.gossipLimits();
  return {
    about: 'the rest of the gossip catch-up (5985i, card 0 §0.134.8): the ask back, the follow-up rounds, the numbers the page reads',
    askBack,
    followUp,
    limits: { backfillMax: l.backfillMax, backfillCooldownMs: l.backfillCooldownMs, digestFollowupMs: l.digestFollowupMs },
    sources: ['src/app/lib/gossip.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  if (doc.askBack[1]?.due !== false) bad.push('gossip-rest: a second ask back inside the gap is taken');
  if (doc.askBack[3]?.due !== true) bad.push('gossip-rest: the ask back stays refused past its gap');
  if (Math.max(...doc.askBack.map((s) => s.remembered)) !== 256) bad.push('gossip-rest: the ask back remembers more or fewer than 256 askers');
  if (doc.followUp.find((f) => f.rounds === 12)?.may !== false) bad.push('gossip-rest: a 13th round is asked');
  return bad;
}
