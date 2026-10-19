/**
 * The scenarios themselves (3461e). One list for every device; what a device
 * runs of it decides `runnableScenarios` (scenarios.ts). A new function adds
 * its scenario here (plan 3461a point 6).
 */

import type { Scenario } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';

const serverVersion: Scenario = {
  id: 'connection.server-version',
  category: 'connection',
  needs: [],
  steps: ['request', 'answer'],
  timeoutMs: 20_000,
  async run(ctx) {
    const res = await ctx.step('request', () =>
      fetch(apiUrl('/version'), { cache: 'no-store', signal: ctx.signal }),
    );
    await ctx.step('answer', async () => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { buildCommit?: unknown };
      if (typeof body.buildCommit !== 'string' || !body.buildCommit) throw new Error('no buildCommit in the answer');
    });
  },
};

export const SCENARIO_CATALOG: readonly Scenario[] = [serverVersion];
