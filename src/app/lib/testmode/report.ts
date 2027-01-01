/**
 * Sends each test-mode result to dev the moment it exists (3461f, Aras 3461a
 * point 5: name of the test, went / did not go, and what exactly went wrong —
 * straight to the KZ). Only in the test world: the role account's proven
 * session posts to its own server (`POST /testgeraete/ergebnis`, dev only —
 * signaling-server/testgeraete.js); the server adds role and device itself.
 * CC fetches the results from there (`cc-action dev-testlauf`).
 *
 * What travels: the scenario's id and category, ok, the failed step and the
 * error text (cut to `ERROR_MAX` characters by the runner), duration, start time, the
 * app's platform and version. No content of a chat or a picture — a scenario
 * names what it did, not what it carried.
 *
 * 3644: a result that finds no session yet is HELD, not dropped. The iPhone's
 * page went without a session for 10–25 min after a start, and every result
 * of that time — the start watch's red naming where the start stood among
 * them — was lost as `no-session`; from outside the role only looked silent.
 * Held results go out, oldest first, as soon as a session exists, and again
 * before each new one; one the server did not get (network) stays held.
 */

import { getSessionToken, SESSION_TOKEN_CHANGED_EVENT } from '@/app/auth/session-token';
import { getEditionInfo } from '@/app/lib/edition-version';
import { getShellInfo } from '@/app/lib/native/bridge';
import { isTauri } from '@/app/lib/tauri-bridge';
import { apiUrl } from '@/app/lib/server-base';
import { isTestWorld } from '@/app/lib/testmode/test-world';
import type { ScenarioResult } from '@/app/lib/testmode/runner';
import type { QueueEntry } from '@/app/lib/testmode/scenarios';

/** `held`: no session (or no network) yet — kept and sent later (3644). */
export type ReportOutcome = 'sent' | 'not-test-world' | 'held' | 'refused';

/** At most this many results wait for a session; the oldest goes first. */
export const HELD_MAX = 100;
const held: ScenarioResult[] = [];
let flushing: Promise<void> | null = null;
let listening = false;

/**
 * 6480: the commit the native shell was built from, short — or `unknown` for a
 * shell that cannot say (built before 6480, or without a stamp), null without
 * a shell (browser). The page follows dev, the shell does not: the Galaxy read
 * `0.0.47+1a5dc71ac` while its Kotlin plugin was older than a landed native
 * fix (6216x), and nothing showed it. Asked once per start.
 */
let shellCommitOnce: Promise<string | null> | null = null;
export function shellCommit(): Promise<string | null> {
  shellCommitOnce ??= (async () => {
    const info = getShellInfo();
    const own = info?.buildCommit?.trim();
    if (own) return own.slice(0, 9);
    if (isTauri()) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const c = String((await invoke<string>('shell_commit')) ?? '').trim();
        if (c) return c.slice(0, 9);
      } catch { /* an older shell: `command shell_commit not found` */ }
      return 'unknown';
    }
    return info ? 'unknown' : null;
  })();
  return shellCommitOnce;
}

/**
 * The app's platform and build, as every row of the door names them:
 * `<shell version>+<page commit>`, and in a shell ` shell <shell commit>` after
 * it (6480) — `0.0.47+1a5dc71ac shell 593262452`. The part after the last `+`
 * up to the first space stays the page's commit (peer.ts `bundleCommit`).
 */
export async function editionFields(): Promise<{ platform: string; version: string }> {
  const edition = await getEditionInfo().catch(() => null);
  const shell = await shellCommit().catch(() => null);
  const build = [edition?.version, typeof __GIT_HASH__ === 'string' ? __GIT_HASH__ : ''].filter(Boolean).join('+');
  return {
    platform: edition?.system ?? (edition ? '' : 'web'),
    version: shell ? `${build} shell ${shell}` : build,
  };
}

/** The body the server reads (`readResult`). */
export async function resultBody(r: ScenarioResult): Promise<Record<string, unknown>> {
  return {
    scenario: r.scenario,
    category: r.category,
    sections: [...r.sections],
    ok: r.ok,
    failedStep: r.failedStep,
    error: r.error,
    durationMs: Math.max(0, Math.round(r.durationMs)),
    at: r.at,
    ...(await editionFields()),
    // 4433t: a scenario's figures (connection.load-times) travel in the door's `metrics`.
    ...(r.metrics ? { metrics: { ...r.metrics } } : {}),
    // 4355o: which steps ran, and why the others did not (`readSteps` at the door).
    ...(r.steps ? { steps: r.steps.map((x) => ({ ...x })) } : {}),
  };
}

/** One row through the door (`POST /testgeraete/ergebnis`) — a result, or the figures (metrics.ts). */
export async function postRow(body: Record<string, unknown>, token: string): Promise<'sent' | 'refused' | 'failed'> {
  try {
    const res = await fetch(apiUrl('/testgeraete/ergebnis'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': token },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    return res.ok ? 'sent' : 'refused';
  } catch {
    return 'failed';
  }
}

async function post(r: ScenarioResult, token: string): Promise<'sent' | 'refused' | 'failed'> {
  return postRow(await resultBody(r), token);
}

function hold(r: ScenarioResult): void {
  held.push(r);
  if (held.length > HELD_MAX) held.splice(0, held.length - HELD_MAX);
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener(SESSION_TOKEN_CHANGED_EVENT, () => { void flushHeld(); });
}

/** Sends what waits, oldest first; stops at the first one without session or network. */
export function flushHeld(): Promise<void> {
  if (!flushing) {
    flushing = (async () => {
      while (held.length) {
        const token = getSessionToken();
        if (!token) return;
        if ((await post(held[0], token)) === 'failed') return;
        held.shift();
      }
    })().finally(() => { flushing = null; });
  }
  return flushing;
}

/** How many results wait for a session right now. */
export function heldCount(): number {
  return held.length;
}

export async function reportResult(r: ScenarioResult): Promise<ReportOutcome> {
  if (!isTestWorld()) return 'not-test-world';
  await flushHeld();
  const token = getSessionToken();
  if (!token || held.length) {
    hold(r);
    return 'held';
  }
  const outcome = await post(r, token);
  if (outcome !== 'failed') return outcome;
  hold(r);
  return 'held';
}

/**
 * 3815: the device's queue from now (`roundQueue`) to dev, before each
 * scenario — the KZ's tab „Testgeräte“ shows it. Scenario ids, states and
 * times only. Not held without a session: the next scenario sends a newer one.
 */
export async function reportQueue(queue: readonly QueueEntry[], at = Date.now()): Promise<'sent' | 'not-test-world' | 'no-session' | 'refused' | 'failed'> {
  if (!isTestWorld()) return 'not-test-world';
  const token = getSessionToken();
  if (!token) return 'no-session';
  try {
    const res = await fetch(apiUrl('/testgeraete/reihe'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': token },
      body: JSON.stringify({ at, queue }),
      signal: AbortSignal.timeout(20_000),
    });
    return res.ok ? 'sent' : 'refused';
  } catch {
    return 'failed';
  }
}
