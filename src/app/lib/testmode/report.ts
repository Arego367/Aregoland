/**
 * Sends each test-mode result to dev the moment it exists (3461f, Aras 3461a
 * point 5: name of the test, went / did not go, and what exactly went wrong —
 * straight to the KZ). Only in the test world: the role account's proven
 * session posts to its own server (`POST /testgeraete/ergebnis`, dev only —
 * signaling-server/testgeraete.js); the server adds role and device itself.
 * CC fetches the results from there (`cc-action dev-testlauf`).
 *
 * What travels: the scenario's id and category, ok, the failed step and the
 * error text (cut to 500 characters by the runner), duration, start time, the
 * app's platform and version. No content of a chat or a picture — a scenario
 * names what it did, not what it carried.
 */

import { getSessionToken } from '@/app/auth/session-token';
import { getEditionInfo } from '@/app/lib/edition-version';
import { apiUrl } from '@/app/lib/server-base';
import { isTestWorld } from '@/app/lib/testmode/test-world';
import type { ScenarioResult } from '@/app/lib/testmode/runner';

export type ReportOutcome = 'sent' | 'not-test-world' | 'no-session' | 'refused' | 'failed';

/** The body the server reads (`readResult`). */
export async function resultBody(r: ScenarioResult): Promise<Record<string, unknown>> {
  const edition = await getEditionInfo().catch(() => null);
  return {
    scenario: r.scenario,
    category: r.category,
    sections: [...r.sections],
    ok: r.ok,
    failedStep: r.failedStep,
    error: r.error,
    durationMs: Math.max(0, Math.round(r.durationMs)),
    at: r.at,
    platform: edition?.system ?? (edition ? '' : 'web'),
    version: [edition?.version, typeof __GIT_HASH__ === 'string' ? __GIT_HASH__ : ''].filter(Boolean).join('+'),
  };
}

export async function reportResult(r: ScenarioResult): Promise<ReportOutcome> {
  if (!isTestWorld()) return 'not-test-world';
  const token = getSessionToken();
  if (!token) return 'no-session';
  try {
    const res = await fetch(apiUrl('/testgeraete/ergebnis'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': token },
      body: JSON.stringify(await resultBody(r)),
      signal: AbortSignal.timeout(20_000),
    });
    return res.ok ? 'sent' : 'refused';
  } catch {
    return 'failed';
  }
}
