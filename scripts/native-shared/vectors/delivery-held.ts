/**
 * The held end of a waiting entry beyond `delivery-rules.json` (4454e, card 0
 * part `delivery`): written by the web's own `delivery-pipeline.ts` —
 * `heldTriesUntil` and `tryingEndedFor` over kinds whose row an absence holds
 * and does not hold, an unknown kind, with and without a target, with no
 * deadline, a deadline inside a contact's shared absence and one after it,
 * and counts below, at and above the cap; `tryingEndedFor` at moments before,
 * inside and after the held end.
 *
 * With each case what the contact card answers for it (`absenceHoldUntil`
 * over the person's shared absences) — the answer the platform hands the core
 * when the core asks for it. The time zone is pinned to Europe/Berlin: an
 * absence's days end at local midnight. Since 4454e both are adapters over
 * the core; the committed file is the web's behaviour from before
 * (`core/tests/vectors_delivery_rules_face.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const P2 = 'AL-PEER-0002';
const P3 = 'AL-PEER-0003';
const T0 = FIXED_NOW; // 2026-10-21T12:00:00Z
const DAY = 86_400_000;

export async function build() {
  const hadTz = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  const env = installEnv('delivery-held-vectors-4454');
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const p = await import('../../../src/app/lib/delivery-pipeline');
    const shared = await import('../../../src/app/lib/shared-contact-profiles');
    const { absenceHoldUntil } = await import('../../../src/app/lib/contact-absence');
    const { absencesOfPerson } = await import('../../../src/app/lib/contact-absence-store');
    // P2 is away from the 22nd to the 30th and again from the 31st to 2 November (they join up).
    shared.saveSharedContactProfile(P2, {
      displayName: 'X',
      absences: [{ id: 'a', from: '2026-10-22', until: '2026-10-30', text: 'Weg' }, { id: 'b', from: '2026-10-31', until: '2026-11-02', text: 'Noch weg' }],
    } as never, new Date(T0).toISOString());
    const cases = [];
    for (const kind of ['message', 'file', 'task', 'calendar', 'call', null] as const) {
      for (const target of [P2, P3, '']) {
        for (const triesUntil of [null, T0 + 2 * DAY, T0 + 20 * DAY, T0 - DAY]) {
          for (const attempts of [0, 7, 8, 9]) {
            const held = p.heldTriesUntil(kind as never, target, triesUntil, attempts);
            const hold = target && typeof triesUntil === 'number' ? absenceHoldUntil(absencesOfPerson(target), triesUntil) : null;
            const ended = [T0, T0 + 5 * DAY, T0 + 13 * DAY, T0 + 30 * DAY].map((now) => p.tryingEndedFor(kind as never, target, triesUntil, attempts, now));
            cases.push({ kind, target, triesUntil, attempts, held: held ?? null, hold, ended });
          }
        }
      }
    }
    return { about: 'the held end beyond delivery-rules.json (4454e, card 0 part `delivery`): heldTriesUntil and tryingEndedFor with a shared absence', now: [T0, T0 + 5 * DAY, T0 + 13 * DAY, T0 + 30 * DAY], cases };
  } finally {
    env.restore();
    if (hadTz === undefined) delete process.env.TZ; else process.env.TZ = hadTz;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.cases.some((c) => typeof c.held === 'number' && typeof c.triesUntil === 'number' && c.held > c.triesUntil)) bad.push('delivery-held: no deadline was ever held by an absence');
  return bad;
}
