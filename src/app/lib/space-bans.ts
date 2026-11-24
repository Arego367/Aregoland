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
import { appLocale } from '@/app/lib/clock-format';
import { signData, type SigningKey } from '@/app/auth/crypto';
import { houseRoles, houseServer, houseServerSync, houseText, type HouseSyncRules } from '@/app/lib/core/house-core';

const BASE = (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

/**
 * 4010a: the ban calls run on the core (`core/src/cards/house/server/bans.rs`,
 * card 6 6.141 part 3a). The core builds each signed string and request and
 * reads each answer; the web keeps the key and the network.
 */
/**
 * `fetch` as the core's server ops ask it (`{method, path, headers, body}`
 * against the server base): the answer `{status, text}`, `null` when the
 * line threw (4010a; this module and the admission
 * ticket are the ones the send door lets send).
 */
export function houseFetchRule(base: string): (text: string) => Promise<{ status: number; text: string } | null> {
  return async (text: string) => {
    const req = JSON.parse(text) as { method: string; path: string; headers: [string, string][]; body: string | null };
    try {
      const res = await fetch(`${base}${req.path}`, {
        method: req.method,
        headers: Object.fromEntries(req.headers),
        ...(req.body === null ? {} : { body: req.body }),
      });
      // A stand-in answer may carry only `json()` (the smokes' fetch).
      const body = typeof res.text === 'function' ? await res.text() : JSON.stringify(await res.json());
      return { status: res.status, text: body };
    } catch {
      return null;
    }
  };
}

function banArgs(auth: SpaceBanAuth): Record<string, string | undefined> {
  return { at: houseText(Date.now()), callerId: houseText(auth.callerId), key: houseText(auth.publicKeyJwk) };
}

function banRules(auth: SpaceBanAuth): HouseSyncRules {
  return {
    sign: async (canonical: string) => {
      try {
        return await signData(auth.signingKey, canonical);
      } catch {
        return null;
      }
    },
    fetch: houseFetchRule(BASE),
  };
}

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
  const out = houseServerSync<string | null>('spaceBanSetCanonical', { callerId: houseText(callerId), input: houseText(input), timestamp: houseText(timestamp) });
  // `null`: encodeURIComponent threw on the contact (a lone surrogate).
  if (out === null) throw new URIError('URI malformed');
  return out;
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
  // 4012x: nobody bans himself (the server refuses it too, `target_is_self`) —
  // 5202av: the core's rule (`banRefusesSelf`, `few_rules.rs`).
  if (houseRoles<boolean>('banRefusesSelf', { target: houseText(input.device_id), callerId: houseText(auth.callerId) })) return Promise.resolve({ error: 'failed' });
  return houseServer('setSpaceBan', { ...banArgs(auth), input: houseText(input) }, banRules(auth));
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
  return houseServer('listSpaceBansForSpace', { ...banArgs(auth), spaceId: houseText(spaceId), opts: houseText(opts) }, banRules(auth));
}

/**
 * Aktive Banns für die eigene Aregoland-ID — sowohl direkt verknüpft als auch
 * über den EUDI-Hash gespiegelt. Wird in der „Aktive Sperren"-Sektion in den
 * Einstellungen gerendert (Card 2.4.32). Signierte Abfrage (246b): die
 * Einträge bekommt nur der Betroffene selbst (callerId == deviceId), ohne
 * `id` und `set_by` (1286). `null` = nicht abrufbar, nicht „keine" (2945).
 */
export async function listSpaceBansForUser(deviceId: string, auth: SpaceBanAuth): Promise<SpaceBanForAffected[] | null> {
  return houseServer('listSpaceBansForUser', { ...banArgs(auth), deviceId: houseText(deviceId) }, banRules(auth));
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
  return houseServer('revokeSpaceBan', { ...banArgs(auth), id: houseText(id), revokedBy: houseText(revokedBy) }, banRules(auth));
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
  return houseServerSync<SpaceBanNotice | null>('spaceBanNoticeFrom', { data: houseText(data) });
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
