import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { pause, freshStrangerId, sendStrangerWakeAnswered } from '@/app/lib/testmode/scenario-shared';

/**
 * 6728 (cards 2.4.9, 2.4.10): the server's wake-up pot counts per sender AND
 * target (5 a minute) and per sender (15 a minute). One pot of 5 per sender
 * across all targets took a group's 6th wake-up away (diag #443: a 4-member
 * group, 429 57 s after the first). `group`: 6 targets each woken once inside
 * a minute — all 200. `single`: one target woken 6 times — 5 pass, the 6th
 * gets 429. Targets are fresh Arego-IDs no device has, kind `deliver` (silent,
 * no sound slot), so nobody receives anything. The device's own silent
 * wake-ups share the sender's 15: a 429 where a pass is wanted is waited out
 * (one minute) and the step runs once more with fresh targets; only a second
 * one stays red.
 */
const WAKE_GROUP_SIZE = 6;

const WAKE_PER_TARGET = 5;

export default scenarioOf({
  id: 'connection.wake-group-pot',
  texts: {
    title: 'Weckrufe an eine Gruppe gehen alle raus',
    steps: {
      group: 'Sechs Ziele in einer Minute wecken',
      single: 'Ein Ziel höchstens fünfmal je Minute',
    },
  },
  timeoutMs: 240_000,
  async run(ctx) {
    const twice = async (round: () => Promise<string | null>) => {
      const first = await round();
      if (first === null) return;
      await pause(61_000, ctx.signal);
      const second = await round();
      if (second !== null) throw new Error(second);
    };
    await ctx.step('group', () => twice(async () => {
      const targets = await Promise.all(Array.from({ length: WAKE_GROUP_SIZE }, freshStrangerId));
      const got: number[] = [];
      for (const t of targets) got.push((await sendStrangerWakeAnswered(ctx, t)).status);
      if (got.some((s) => s !== 200 && s !== 429)) throw new Error(`answers ${got.join(', ')} (wanted ${WAKE_GROUP_SIZE}× 200)`);
      return got.every((s) => s === 200) ? null
        : `of ${WAKE_GROUP_SIZE} targets the server took only ${got.filter((s) => s === 200).length} (${got.join(', ')}) — the pot does not count per target`;
    }));
    await ctx.step('single', () => twice(async () => {
      const target = await freshStrangerId();
      const got: number[] = [];
      for (let i = 0; i <= WAKE_PER_TARGET; i++) got.push((await sendStrangerWakeAnswered(ctx, target)).status);
      if (got.some((s) => s !== 200 && s !== 429)) throw new Error(`answers ${got.join(', ')}`);
      if (got[WAKE_PER_TARGET] !== 429) throw new Error(`wake-up ${WAKE_PER_TARGET + 1} to the same target passed (${got.join(', ')}) — no cap per target`);
      return got.slice(0, WAKE_PER_TARGET).every((s) => s === 200) ? null
        : `${WAKE_PER_TARGET} wake-ups to one target did not all pass (${got.join(', ')})`;
    }));
  },
});
