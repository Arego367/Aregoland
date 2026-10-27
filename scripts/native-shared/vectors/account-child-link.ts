/**
 * Child-link code vectors (N2, 3642o, card 2 rest part 2, 3906b): the code a
 * guardian shows under „Kind hinzufügen" and a child scans or types, written
 * by the web app's own functions —
 *
 *   * the payload `AG1k:<guardian device id>.<one-time part>` (599i, 1357),
 *     `createChildLinkPayload`;
 *   * its reader `decodeChildLinkPayload` over every form a scan or a typed
 *     code can take: the stamp in any case (1357j), both id forms in any case
 *     and their canons (lower hex, upper `AC-…`), the one-time part's shape,
 *     the full 96-bit width (2942d), the old codes without a one-time part
 *     (1357: refused), other stamps, white space, Unicode look-alikes, case
 *     mappings that grow (`ß`, `ﬀ`), over-long input;
 *   * the one-time part's shape `isChildLinkTicket`;
 *   * the string the child signs and the server checks, `childLinkSignedData`.
 *
 * Since 3906b these functions are adapters over the core's account card
 * (part `childLink`, start module): the committed file is the web app's
 * behaviour from before the switch, which the core must keep
 * (`core/tests/vectors_account_child_link.rs`).
 */
import { installEnv } from './env';

const ID = '0123456789abcdef01234567';
const T = '0a1b2c3d4e5f';
const LEGACY = 'AC-0123-4567-89AB-CDEF-0123-4567';

const DECODE: string[] = [
  `AG1k:${ID}.${T}`,
  `  AG1k:${ID}.${T}\n`,
  `AG1K:${ID}.${T}`, `ag1k:${ID}.${T}`, `aG1k:${ID}.${T}`, `Ag1K:${ID}.${T}`,
  `AG1k:${ID.toUpperCase()}.${T.toUpperCase()}`,
  `AG1k: ${ID} . ${T} `, `AG1k:\u00a0${ID}.${T}\u3000`, `\ufeffAG1k:${ID}.${T}`, `AG1k:${ID}.${T}\u0085`,
  `AG1k:${LEGACY}.${T}`, `AG1k:${LEGACY.toLowerCase()}.${T}`, `AG1k:AC-01-23.${T}`,
  `AG1k:AC-0123456789ABCDEF01234567.${T}`,
  `AG1k:0123456789ab.${T}`, `AG1k:${ID}0.${T}`, `AG1k:${ID.slice(1)}.${T}`,
  `AG1k:${ID}`, `AG1k:${ID}.`, `AG1k:.${T}`, `AG1k:${ID}.${T}.x`, `AG1k:${ID}..${T}`, `AG1k:`, 'AG1k', '',
  `AG1k:${ID}.${T}0`, `AG1k:${ID}.${T.slice(1)}`, `AG1k:${ID}.0a1b2c3d4e5g`, `AG1k:${ID}.0a1b 2c3d4e5f`,
  `AG1c:${ID}.${T}`, `AG1d:${ID}.${T}`, `AG1x:${ID}.${T}`, `AG2k:${ID}.${T}`, `AG1kk:${ID}.${T}`, `AG1:k${ID}.${T}`,
  ID, `${ID}.${T}`, `ADP1:${ID}`,
  // Unicode: full-width digits, the Kelvin sign, a dotless i, case mappings that grow.
  `AG1k:\uff10123456789abcdef01234567.${T}`, `AG1\u212a:${ID}.${T}`, `AG1k:${ID}.0a1b2c3d4e5\u212a`,
  `AG1k:ac-\ufb00\ufb00-0123-4567-89ab-cdef-0123.${T}`, `AG1k:ac-0123-4567-89ab-cdef-0123-\u00df\u00df.${T}`,
  `AG1k:\u0130${ID.slice(1)}.${T}`, `AG1k:${ID}.\u0130a1b2c3d4e5f`,
  `AG1k:${ID}\ud800.${T}`, `AG1k:${ID}.${T}\udc00`,
  `AG1k:${'a'.repeat(20_000)}.${T}`, `AG1k:${ID}.${'0'.repeat(20_000)}`, `AG1k:${'.'.repeat(5_000)}`,
];

const TICKETS: unknown[] = [T, T.toUpperCase(), '', 'ab', `${T}0`, '0a1b2c3d4e5g', ` ${T}`, 5, null, true, [T], { t: T }, '\uff10a1b2c3d4e5f'];

const CREATE: Array<[string, string]> = [[ID, T], [LEGACY, T], ['', ''], [ID, 'x.y'], ['a.b', T], ['\u00fc', '\ud83d\ude00']];

const SIGNED: Array<[string, string, string, string]> = [
  ['fedcba9876543210fedcba98', ID, '2026-10-27T08:00:00.000Z', T],
  ['', '', '', ''],
  ['c', 'p', '2026-01-01T00:00:00Z', 'ü\u2028'],
];

export async function build() {
  const env = installEnv('account-child-link-vectors-3906');
  try {
    const I = await import('../../../src/app/auth/identity');
    const P = await import('../../../src/app/lib/child-link-pending');
    const decode = DECODE.map((scanned) => {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = I.decodeChildLinkPayload(scanned); } catch { error = 'threw'; }
      return { scanned, ret, error };
    });
    const tickets = TICKETS.map((value) => ({ value, ret: I.isChildLinkTicket(value) }));
    const create = CREATE.map(([deviceId, ticket]) => ({
      deviceId, ticket, ret: I.createChildLinkPayload({ deviceId } as never, ticket),
    }));
    const signed = SIGNED.map(([childId, parentId, timestamp, ticket]) => ({
      childId, parentId, timestamp, ticket, ret: P.childLinkSignedData(childId, parentId, timestamp, ticket),
    }));
    // Every code the guardian makes reads back as what it carries.
    const roundTrip = CREATE.map(([deviceId, ticket]) => {
      const code = I.createChildLinkPayload({ deviceId } as never, ticket);
      return { code, ret: I.decodeChildLinkPayload(code) };
    });
    return { about: 'the child-link code: payload, reader, one-time part, signed string (card 2, 3906b)', decode, tickets, create, signed, roundTrip };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.decode.some((d) => d.ret !== null)) problems.push('account-child-link: no code was read');
  if (!doc.decode.some((d) => d.ret === null)) problems.push('account-child-link: no code was refused');
  if (!doc.roundTrip.some((r) => r.ret !== null)) problems.push('account-child-link: no made code reads back');
  return problems;
}
