/**
 * Aregoland — house ban (1208; since 3299 a ban on the PERSON, Aras 3217 Q113)
 *
 * The house names one profile; the server resolves it to the person's account
 * anchor and keeps only that — so the ban holds for every profile of that
 * person, and the house never learns the others. The founder or a holder of
 * „Sperren und bannen" sets it from a report (cards 6.63, 6.65, 6.71). No
 * reason, ever. The house chooses the end (open-ended, or until a date) and
 * may leave its own contact for objections.
 *
 * The banned person is told the fact where he looks for the house (search,
 * invite, join request): `spaceBanNoticeText` below builds the one notice for
 * all three places. No reason, no setter.
 *
 * Effective only in this one house. The honest limit stays in the setter's
 * sheet: the anchor is a random number this app makes, so a fresh install
 * escapes the ban — until the state EUDI wallet gives one stable anchor per
 * person.
 */
import type { TFunction } from '@/i18n/lookup';
import { proofHeaders } from '@/app/lib/proof-headers';
import { appLocale } from '@/app/lib/clock-format';
import { signData, type SigningKey } from '@/app/auth/crypto';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';
const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

/**
 * Eigentümer-Nachweis für die Permanent-Bann-Endpoints (Aufgabe 246b, Audit
 * 6.71). Analog zum Soft-Block-Pfad (240b/B1): Setzer/Widerrufer/Leser weist
 * sich mit seinem privaten Identitäts-Schlüssel aus; der Server prüft die
 * Signatur via verifyIdentityOwnership. Verhindert, dass Fremde anonym bannen/
 * freigeben oder die Bann-Liste samt Begründung abgreifen. Setzen, Aufheben und
 * die Haus-Liste erlaubt der Server nur dem Gründer (1286) — sonst 403
 * `not_space_founder`.
 */
export interface SpaceBanAuth {
  callerId: string;
  signingKey: SigningKey;
  publicKeyJwk: JsonWebKey;
}

/** A ban as the house sees it (3299): no device, no anchor, no reason. */
export interface SpaceBan {
  id: string;
  space_id: string;
  banned_since: string;
  /** ISO end; `null` = open-ended. */
  banned_until: string | null;
  /** The house's own contact for objections; '' = none given. */
  objection_contact: string;
}

/**
 * What the banned person learns (1286/3299): THAT and where, until when, and
 * where the house takes objections — no `id`, no setter.
 */
export interface SpaceBanForAffected {
  space_id: string;
  banned_since: string;
  banned_until: string | null;
  objection_contact: string | null;
}

/** Why a ban action did not go through. */
export type SpaceBanFailure = 'not_space_founder' | 'target_no_anchor' | 'failed';

async function failureOf(res: Response): Promise<SpaceBanFailure> {
  if (res.status !== 403 && res.status !== 409) return 'failed';
  const data = await res.json().catch(() => null) as { error?: string } | null;
  if (res.status === 403 && data?.error === 'not_space_founder') return 'not_space_founder';
  if (res.status === 409 && data?.error === 'target_no_anchor') return 'target_no_anchor';
  return 'failed';
}

export interface SetSpaceBanInput {
  space_id: string;
  device_id: string;
  /** ISO end, or `null` for open-ended. */
  until: string | null;
  /** The house's contact for objections (text or AL-ID); '' = none. */
  objection_contact: string;
  set_by: string;
}

/**
 * The signed string of a ban (v3, 3299) — **word for word as in
 * `signaling-server/server.js` POST /space-ban**. The end goes in as sent
 * ('' = open-ended), the contact URI-encoded.
 */
export function spaceBanSetCanonical(callerId: string, input: SetSpaceBanInput, timestamp: number): string {
  return `space-ban-set:v3|${callerId}|${input.space_id}|${input.device_id}|${input.until ?? ''}|${encodeURIComponent(input.objection_contact)}|${timestamp}`;
}

/**
 * Setzt einen neuen Permanent-Bann. Liefert den Eintrag zurück. `auth.callerId`
 * muss gleich `input.set_by` sein — der Server prüft die Signatur (246b) und
 * dass der Anrufer der Gründer ist (1286).
 */
export async function setSpaceBan(
  input: SetSpaceBanInput,
  auth: SpaceBanAuth,
): Promise<{ ban: SpaceBan } | { error: SpaceBanFailure }> {
  try {
    const timestamp = Date.now();
    const signature = await signData(auth.signingKey, spaceBanSetCanonical(auth.callerId, input, timestamp));
    const res = await fetch(`${BASE}/space-ban`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': auth.callerId },
      body: JSON.stringify({
        space_id: input.space_id,
        device_id: input.device_id,
        until: input.until ?? '',
        objection_contact: input.objection_contact,
        set_by: input.set_by,
        signature, timestamp, set_by_public_key_jwk: auth.publicKeyJwk,
      }),
    });
    if (!res.ok) return { error: await failureOf(res) };
    const data = await res.json();
    return data.ban ? { ban: data.ban } : { error: 'failed' };
  } catch {
    return { error: 'failed' };
  }
}

/**
 * Live bans of a house (founder view). Signed query (246b); the server gives
 * the list to the founder only (1286). 3299: lifted bans are deleted, so
 * `includeRevoked` changes nothing any more.
 *
 * 2945: `null` heißt „nicht abrufbar" (Netz, Signatur, Server-Absage, kaputte
 * Antwort) — und ist damit etwas anderes als `[]` „es gibt keine". Vorher kam
 * bei jedem Fehler `[]` zurück, und eine Liste wäre als „keine Sperren"
 * erschienen, obwohl sie nur nicht geladen werden konnte.
 */
export async function listSpaceBansForSpace(
  spaceId: string,
  auth: SpaceBanAuth,
  opts: { includeRevoked?: boolean } = {},
): Promise<SpaceBan[] | null> {
  const url = new URL(`${BASE}/space-bans`, window.location.origin);
  url.searchParams.set('space_id', spaceId);
  if (opts.includeRevoked) url.searchParams.set('include_revoked', '1');
  try {
    const timestamp = Date.now();
    const canonical = `space-bans-list|${auth.callerId}|${spaceId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    // 2955cq: the proof in headers, not in the address.
    const res = await fetch(url.toString(), {
      headers: { 'x-aregoland-id': auth.callerId, ...proofHeaders({ signature, timestamp, publicKeyJwk: auth.publicKeyJwk }) },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.bans) ? data.bans : null;
  } catch {
    return null;
  }
}

/**
 * Aktive Banns für die eigene Aregoland-ID — sowohl direkt verknüpft als auch
 * über den EUDI-Hash gespiegelt. Wird in der „Aktive Sperren"-Sektion in den
 * Einstellungen gerendert (Card 2.4.32). Signierte Abfrage (246b): die
 * Einträge bekommt nur der Betroffene selbst (callerId == deviceId), ohne
 * `id` und `set_by` (1286). `null` = nicht abrufbar, nicht „keine" (2945).
 */
export async function listSpaceBansForUser(deviceId: string, auth: SpaceBanAuth): Promise<SpaceBanForAffected[] | null> {
  const url = new URL(`${BASE}/space-bans-for-user`, window.location.origin);
  url.searchParams.set('device_id', deviceId);
  try {
    const timestamp = Date.now();
    const canonical = `space-bans-for-user|${auth.callerId}|${deviceId}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    // 2955cq: the proof in headers, not in the address.
    const res = await fetch(url.toString(), {
      headers: { 'x-aregoland-id': auth.callerId, ...proofHeaders({ signature, timestamp, publicKeyJwk: auth.publicKeyJwk }) },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return Array.isArray(data?.bans) ? data.bans : null;
  } catch {
    return null;
  }
}

/**
 * Widerruft einen Bann. `auth.callerId` muss gleich `revokedBy` sein — der
 * Server prüft die Signatur (246b) und dass der Anrufer der Gründer des Hauses
 * ist, dem der Bann gehört (1286).
 */
export async function revokeSpaceBan(
  id: string,
  revokedBy: string,
  auth: SpaceBanAuth,
): Promise<{ ok: true } | { ok: false; error: SpaceBanFailure }> {
  try {
    const timestamp = Date.now();
    const canonical = `space-ban-revoke|${auth.callerId}|${id}|${timestamp}`;
    const signature = await signData(auth.signingKey, canonical);
    const res = await fetch(`${BASE}/space-ban/${encodeURIComponent(id)}/revoke`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, 'x-aregoland-id': auth.callerId },
      body: JSON.stringify({ revoked_by: revokedBy, signature, timestamp, revoked_by_public_key_jwk: auth.publicKeyJwk }),
    });
    return res.ok ? { ok: true } : { ok: false, error: await failureOf(res) };
  } catch {
    return { ok: false, error: 'failed' };
  }
}

/**
 * 3299: the notice a banned person gets where he looks for the house — the
 * invite lookup, the join request (403 `space_banned`) and the directory
 * (`ban` on the row) carry the same two fields. `null` = this answer is no
 * ban notice.
 */
export interface SpaceBanNotice {
  bannedUntil: string | null;
  objectionContact: string | null;
}

export function spaceBanNoticeFrom(data: unknown): SpaceBanNotice | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { error?: unknown; banned_until?: unknown; objection_contact?: unknown };
  if (d.error !== undefined && d.error !== 'space_banned') return null;
  const until = typeof d.banned_until === 'string' && Number.isFinite(Date.parse(d.banned_until)) ? d.banned_until : null;
  const contact = typeof d.objection_contact === 'string' && d.objection_contact.trim() ? d.objection_contact.trim() : null;
  return { bannedUntil: until, objectionContact: contact };
}

/** The day a ban ends, in the app language (0.1.84). */
export function formatSpaceBanDay(iso: string): string {
  return new Date(iso).toLocaleDateString(appLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/**
 * The words of the notice (Aras 3217 Q113 point 3/4): the fact, the end if
 * there is one, and where objections go — the house's own contact, or, if it
 * gave none, that the house can be reached by its own contact. No reason, no
 * name of who banned. We do not judge and run no appeal, so the sentence
 * sends the reader to the house, not to us.
 */
export function spaceBanNoticeText(t: TFunction, notice: SpaceBanNotice): string {
  const fact = notice.bannedUntil
    ? t('spaces.banNoticeUntil', { date: formatSpaceBanDay(notice.bannedUntil) })
    : t('spaces.banNotice');
  const objection = notice.objectionContact
    ? t('spaces.banNoticeContact', { contact: notice.objectionContact })
    : t('spaces.banNoticeNoContact');
  return `${fact} ${objection}`;
}
