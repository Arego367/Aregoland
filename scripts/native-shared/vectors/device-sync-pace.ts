/**
 * The own-device sync's per-peer throttles and its heal tick (5985c, card 0
 * §0.134.8, start module): `device-sync-pace.ts` — for every gate (`snapshot`
 * 60 s, `offer` 20 s, `fetch` 90 s, `reseed` 60 s, `reseedHidden` 5 min,
 * `sent` 5 s) whether it may go (for `sent`: whether a send is still recent)
 * over a grid of gaps around each window — never asked (last 0), just asked,
 * one before, at, one past the window, fractions, a last time in the future —
 * and the heal tick's period. Each answer as JSON text.
 */
import { installEnv } from './env';

const T0 = 1_792_583_940_000;
const GATES = ['snapshot', 'offer', 'fetch', 'reseed', 'reseedHidden', 'sent'] as const;
const WINDOWS = [5_000, 20_000, 60_000, 90_000, 300_000];

function gaps(): number[] {
  const out = new Set<number>([0, 1, 999, 1_000, 29_999, 30_000, 30_001, 0.5, -1, -60_000, 7 * 24 * 3_600_000]);
  for (const w of WINDOWS) for (const d of [-1, -0.5, 0, 0.5, 1]) out.add(w + d);
  return [...out].sort((a, b) => a - b);
}

export async function build() {
  const env = installEnv('device-sync-pace-5985c');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

async function write() {
  const { paceMay, healTickMs } = await import('../../../src/app/lib/device-sync-pace');
  const steps: Array<{ gate: string; last: number; now: number; may: string }> = [];
  for (const gate of GATES) {
    steps.push({ gate, last: 0, now: T0, may: JSON.stringify(paceMay(gate, 0, T0)) });
    for (const gap of gaps()) {
      const last = T0 - gap;
      steps.push({ gate, last, now: T0, may: JSON.stringify(paceMay(gate, last, T0)) });
    }
  }
  return {
    about: "the own-device sync's per-peer throttles and heal tick (5985c, card 0 §0.134.8): device-sync-pace.ts paceMay / healTickMs",
    healTickMs: JSON.stringify(healTickMs()),
    steps,
    sources: ['src/app/lib/device-sync-pace.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  for (const gate of GATES) {
    const own = doc.steps.filter((s) => s.gate === gate);
    if (!own.some((s) => s.may === 'true') || !own.some((s) => s.may === 'false')) bad.push(`device-sync-pace: gate ${gate} never says both yes and no`);
  }
  return bad;
}
