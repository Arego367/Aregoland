/**
 * The test devices' roles on dev (3461ac; server: signaling-server/testgeraete.js,
 * dev only). `GET /testgeraete/rollen` needs no account — the role is picked
 * before the account is ready; taking one needs the new account's session;
 * the partners (`/testgeraete/partner`, 3461g) only a role account's.
 */

import { apiUrl } from '@/app/lib/server-base';
import { waitForSessionToken } from '@/app/auth/session-token';

export interface TestRole {
  role: string;
  /** The server's fallback name; the app names a role by its own text. */
  label: string;
  taken: boolean;
  /** The device that holds it, when taken. */
  device: string | null;
  /** 4073: the build its last result ran on (`0.0.47+34ac227be`, web: `34ac227be`); null before its first. */
  lastVersion?: string | null;
}

export async function fetchRoles(): Promise<TestRole[] | null> {
  try {
    const res = await fetch(apiUrl('/testgeraete/rollen'), { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { roles?: TestRole[] };
    return Array.isArray(body.roles) ? body.roles : null;
  } catch {
    return null;
  }
}

/**
 * 3550 — card section → when a change touching it reached dev (CC writes it on
 * every dev delivery). No account needed, like the roles; `null` when the
 * server did not answer.
 */
export async function fetchVorrang(): Promise<Record<string, number> | null> {
  try {
    const res = await fetch(apiUrl('/testgeraete/vorrang'), { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const body = (await res.json()) as { sections?: Record<string, unknown> };
    if (!body.sections || typeof body.sections !== 'object') return null;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(body.sections)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    return out;
  } catch {
    return null;
  }
}

export type TakeOutcome = 'taken' | 'role_taken' | 'already_holds' | 'wrong_device' | 'no_session' | 'failed';

/** Takes `role` for this device's new account; waits for its session first. */
export async function takeRoleOnServer(role: string, deviceLabel: string): Promise<{ outcome: TakeOutcome; holds?: string }> {
  const token = await waitForSessionToken(60_000);
  if (!token) return { outcome: 'no_session' };
  try {
    const res = await fetch(apiUrl('/testgeraete/rolle'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': token },
      body: JSON.stringify({ role, deviceLabel }),
      signal: AbortSignal.timeout(20_000),
    });
    if (res.ok) return { outcome: 'taken' };
    const body = (await res.json().catch(() => null)) as { error?: string; holds?: string } | null;
    if (body?.error === 'role_taken') return { outcome: 'role_taken' };
    if (body?.error === 'already_holds') return { outcome: 'already_holds', holds: body.holds };
    // 3202cq: a role tied to one kind of device (ROLE_DEVICE in testgeraete.js).
    if (body?.error === 'wrong_device') return { outcome: 'wrong_device' };
    return { outcome: 'failed' };
  } catch {
    return { outcome: 'failed' };
  }
}

/**
 * 6525av: the role names a device can take, name for name as `TEST_ROLES` in
 * signaling-server/testgeraete.js. Every role a scenario names in code is
 * typed with it, so a name the server does not know (6525: „firefox" for
 * „firefox-laptop" — the scenario then never found its partner and ran
 * nowhere) is a type error, not a silent skip.
 */
export type TestRoleName =
  | 'kind' | 'elternteil' | 'freund' | 'grosseltern' | 'kind2' | 'android-erwachsen'
  | 'safari-mac' | 'firefox-laptop' | 'edge-laptop' | 'chrome-laptop';

/**
 * 5794, 6816a: the role that founds and holds the standing Testhaus — named
 * here once; a house called „Testhaus" of any other founder is a former one.
 */
export const TESTHAUS_FOUNDER_ROLE: TestRoleName = 'edge-laptop';
export const TESTHAUS_NAME = 'Testhaus';

export interface Partner {
  role: string;
  deviceId: string;
  /** 6932: off the server for a scenario now or lately; missing otherwise. */
  away?: PartnerAway;
  /** 7198: a role asleep, awake only for a check — answered, never asked. */
  asleep?: true;
}

/** 6932: a partner's absence, as ages (no clock of another device in it). */
export interface PartnerAway {
  /** How long ago it stepped off. */
  sinceMs: number;
  /** How long it stays off; negative = back since that long. */
  leftMs: number;
  /** It stepped off for a scenario of this very account. */
  forMe: boolean;
}

/**
 * The other roles' accounts on dev (only for a role account) — the partners of
 * the scenarios, and marked `asleep` those only to be answered (7198).
 */
export async function fetchPartners(): Promise<Partner[] | null> {
  const token = await waitForSessionToken(30_000);
  if (!token) return null;
  try {
    const res = await fetch(apiUrl('/testgeraete/partner'), {
      headers: { 'x-session-token': token },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { partners?: Partner[]; asleep?: Partner[] };
    if (!Array.isArray(body.partners)) return null;
    const asleep = Array.isArray(body.asleep) ? body.asleep : [];
    return [...body.partners, ...asleep.map((p) => ({ ...p, asleep: true as const }))];
  } catch {
    return null;
  }
}

/**
 * 6932: this device is off the server for `ms` more (0 = back), since `sinceMs`
 * ago, for the scenario of `peer` (null = its own) — the partners read it.
 */
export async function sayAwayOnServer(ms: number, sinceMs: number, peer: string | null): Promise<boolean> {
  const res = await roleFetch('/testgeraete/weg', { method: 'POST', body: JSON.stringify({ ms, sinceMs, ...(peer ? { peer } : {}) }) });
  return !!res?.ok;
}

/**
 * 3461dz — does the test server still give this account `role`? A device keeps
 * its role locally; when the server freed it meanwhile (`freigeben`, a reset)
 * the two would drift apart and the device would run as a role nobody holds.
 * `lost` with `holds` when the server gives this account another role.
 */
export async function checkHeldRole(role: string): Promise<{ state: 'holds' | 'lost' | 'unknown'; holds?: string }> {
  const r = await roleOfThisAccount();
  if (r.state !== 'holds') return { state: r.state };
  return r.role === role ? { state: 'holds' } : { state: 'lost', holds: r.role };
}

/**
 * Which role the test server gives this account: `holds` with the role, `lost`
 * on a 403 `no_role`, `unknown` without an answer (no session, network, 503).
 * 5741: the role pick asks it too — a device that forgot its role while the
 * server still gave it to this account takes it back by itself.
 */
export async function roleOfThisAccount(): Promise<{ state: 'holds'; role: string } | { state: 'lost' | 'unknown' }> {
  const token = await waitForSessionToken(30_000);
  if (!token) return { state: 'unknown' };
  try {
    const res = await fetch(apiUrl('/testgeraete/partner'), {
      headers: { 'x-session-token': token },
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 403) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      return body?.error === 'no_role' ? { state: 'lost' } : { state: 'unknown' };
    }
    if (!res.ok) return { state: 'unknown' };
    const body = (await res.json().catch(() => null)) as { role?: string } | null;
    return body?.role ? { state: 'holds', role: body.role } : { state: 'unknown' };
  } catch {
    return { state: 'unknown' };
  }
}

export interface SavedProfile {
  name: string;
  savedAt: number;
}

async function roleFetch(path: string, init: RequestInit = {}): Promise<Response | null> {
  const token = await waitForSessionToken(30_000);
  if (!token) return null;
  try {
    return await fetch(apiUrl(path), {
      ...init,
      headers: { 'Content-Type': 'application/json', 'x-session-token': token, ...(init.headers ?? {}) },
      cache: 'no-store',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return null;
  }
}

/** 3461ck: this role's saved test profiles, newest first; null when not to be had. */
export async function fetchProfiles(): Promise<SavedProfile[] | null> {
  const res = await roleFetch('/testgeraete/profile');
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { profiles?: SavedProfile[] } | null;
  return Array.isArray(body?.profiles) ? body!.profiles : null;
}

export async function fetchProfile(name: string): Promise<unknown | null> {
  const res = await roleFetch(`/testgeraete/profil?name=${encodeURIComponent(name)}`);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { copy?: unknown } | null;
  return body?.copy ?? null;
}

export async function saveProfileOnServer(name: string, copy: unknown): Promise<boolean> {
  const res = await roleFetch('/testgeraete/profil', { method: 'POST', body: JSON.stringify({ name, copy }) });
  return !!res?.ok;
}

export async function deleteProfileOnServer(name: string): Promise<boolean> {
  const res = await roleFetch('/testgeraete/profil-loeschen', { method: 'POST', body: JSON.stringify({ name }) });
  return !!res?.ok;
}

/** 3964: the scenario the tester ordered for this role (`order.ts`). */
export interface TestOrder {
  scenario: string;
  /** When the tester started it (server time, ms). */
  at: number;
  /** When the tester ended it; null while it stands. */
  endedAt: number | null;
  /** 5794i: the order's argument (`<category>.<name>.<arg>`, a-z0-9-), when it carries one. */
  arg?: string;
}

/** 3964: this role's order; null when it has none, undefined when the server did not say. */
export async function fetchOrder(): Promise<TestOrder | null | undefined> {
  const res = await roleFetch('/testgeraete/auftrag');
  if (!res?.ok) return undefined;
  try {
    const o = ((await res.json()) as { auftrag?: unknown }).auftrag as Partial<TestOrder> | null | undefined;
    if (!o) return null;
    if (typeof o.scenario !== 'string' || typeof o.at !== 'number') return undefined;
    return { scenario: o.scenario, at: o.at, endedAt: typeof o.endedAt === 'number' ? o.endedAt : null, ...(typeof o.arg === 'string' ? { arg: o.arg } : {}) };
  } catch {
    return undefined;
  }
}

/**
 * 5794i: this device's one answer to its open order `at` (letters, digits,
 * space and dash, at most 80) — the tester reads it when ending the order
 * (`dev-testauftrag … ende`). True when the server kept it.
 */
export async function answerOrder(at: number, text: string): Promise<boolean> {
  const res = await roleFetch('/testgeraete/auftrag/antwort', { method: 'POST', body: JSON.stringify({ at, text }) });
  return !!res?.ok;
}

/**
 * 5365l: the camera lease of this role's computer (server: `takeCameraLease`
 * in signaling-server/testgeraete.js). `held` names the role that has it;
 * a server that did not answer counts as `granted` — the camera is then
 * asked as before, and a busy one shows as its own red.
 */
export type CameraLease = { state: 'granted' } | { state: 'held'; holder: string; until: number };

export async function takeCameraLeaseOnServer(ttlMs: number): Promise<CameraLease> {
  const res = await roleFetch('/testgeraete/kamera', { method: 'POST', body: JSON.stringify({ action: 'take', ttlMs }) });
  if (res?.status !== 409) return { state: 'granted' };
  const body = (await res.json().catch(() => null)) as { holder?: unknown; until?: unknown } | null;
  return { state: 'held', holder: String(body?.holder ?? '?'), until: Number(body?.until) || 0 };
}

export async function giveCameraLeaseOnServer(): Promise<void> {
  await roleFetch('/testgeraete/kamera', { method: 'POST', body: JSON.stringify({ action: 'give' }) });
}
