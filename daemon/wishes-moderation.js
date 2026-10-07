// 2702y — what a moderating node reads and decides, over the records it keeps
// (daemon/wishes.js). A port of the app's own rules and moderation
// (src/app/lib/space-wishes-rules.ts, space-wishes-moderation.ts and the
// writers in space-wishes.ts): the same numbers, the same ladder, the same
// order — so a decision taken at the node does what the same decision does in
// the app. tests/space-wishes-node.smoke.mjs holds the two side by side.
//
// Pure: every function takes the records it reads (`recs(kind)`), nothing here
// writes.

export const WISH_RULE_DEFAULTS = Object.freeze({
  spamPoints: 1,
  insultPoints: 2,
  windowDays: 90,
  ladder: [{ from: 2, days: 1 }, { from: 4, days: 7 }, { from: 6, days: 30 }],
  banSuggestAt: 10,
  categories: ['Allgemein', 'Idee', 'Fehler', 'Sonstiges'],
});
export const MAX_LOCK_DAYS = 3650;
const DAY_MS = 86_400_000;

/** The house's rules: the founder's record, or the defaults (`readWishRules`). */
export function readRules(recs) {
  const r = recs('rules')[0];
  if (!r) return { ...WISH_RULE_DEFAULTS, ladder: WISH_RULE_DEFAULTS.ladder.map((s) => ({ ...s })), categories: [...WISH_RULE_DEFAULTS.categories] };
  return {
    spamPoints: r.spamPoints, insultPoints: r.insultPoints, windowDays: r.windowDays,
    ladder: r.ladder.map((s) => ({ ...s })), banSuggestAt: r.banSuggestAt,
    categories: [...(r.categories ?? WISH_RULE_DEFAULTS.categories)],
  };
}

export const pointsFor = (offence, rules) => (offence === 'spam' ? rules.spamPoints : rules.insultPoints);

export function lockDaysFor(points, rules) {
  let days = 0;
  for (const s of rules.ladder) if (points >= s.from) days = s.days;
  return days;
}

export const banSuggested = (points, rules) => rules.banSuggestAt !== null && points >= rules.banSuggestAt;

/** A person's points that count at `now` (`personWishPoints`). */
export function personPoints(recs, personId, now) {
  const entries = recs('decision')
    .filter((d) => d.personId === personId && d.outcome === 'violation' && !d.revoked && !!d.expiresAt && Date.parse(d.expiresAt) > now)
    .map((d) => ({ targetId: d.targetId, offence: d.offence, points: d.points, decidedAt: d.decidedAt, expiresAt: d.expiresAt }))
    .sort((a, b) => a.decidedAt.localeCompare(b.decidedAt));
  return { total: entries.reduce((n, e) => n + e.points, 0), entries };
}

/** The running lock of a person at `now`, or null (`activeWishLock`). */
export function activeLock(recs, personId, now) {
  const l = recs('lock').find((x) => x.personId === personId);
  return l && !l.lifted && Date.parse(l.until) > now ? l : null;
}

/** What „Verstoß“ for this offence would result in (`previewWishDecision`). */
export function preview(recs, personId, offence, now) {
  const rules = readRules(recs);
  const current = personPoints(recs, personId, now).total;
  const add = pointsFor(offence, rules);
  const total = current + add;
  const lockDays = lockDaysFor(total, rules);
  return { current, add, total, lockDays, until: lockDays > 0 ? new Date(now + lockDays * DAY_MS).toISOString() : null, banSuggest: banSuggested(total, rules) };
}

/** The author of a wish, sub-point or comment as the node holds it. */
export function targetAuthor(recs, targetId, targetKind) {
  return recs(targetKind).find((r) => r.id === targetId)?.authorId ?? null;
}

/** The reports queue: one entry per reported item, open first, then oldest (`wishReportQueue`). */
export function reportQueue(recs) {
  const decisions = new Map(recs('decision').map((d) => [d.targetId, d]));
  const byTarget = new Map();
  for (const r of recs('report')) byTarget.set(r.targetId, [...(byTarget.get(r.targetId) ?? []), r]);
  const out = [];
  for (const [targetId, reports] of byTarget) {
    const decision = decisions.get(targetId) ?? null;
    const tally = new Map();
    for (const r of reports) tally.set(r.offence, (tally.get(r.offence) ?? 0) + 1);
    const latest = reports.reduce((m, r) => (r.createdAt > m ? r.createdAt : m), '');
    out.push({
      targetId,
      targetKind: reports[0].targetKind,
      count: new Set(reports.map((r) => r.reporterId)).size,
      reporters: [...new Set(reports.map((r) => r.reporterId))],
      offences: [...tally.entries()].sort((a, b) => b[1] - a[1]).map(([o]) => o),
      firstAt: reports.reduce((m, r) => (r.createdAt < m ? r.createdAt : m), reports[0].createdAt),
      decision,
      open: !decision || latest > decision.decidedAt,
    });
  }
  return out.sort((a, b) => Number(b.open) - Number(a.open) || a.firstAt.localeCompare(b.firstAt));
}

/** Everyone with counting points or a running lock, locked first (`wishSanctionPeople`). */
export function sanctionPeople(recs, now) {
  const ids = new Set();
  for (const d of recs('decision')) ids.add(d.personId);
  for (const l of recs('lock')) ids.add(l.personId);
  const rules = readRules(recs);
  const out = [];
  for (const personId of ids) {
    const { total, entries } = personPoints(recs, personId, now);
    const lock = activeLock(recs, personId, now);
    if (total === 0 && !lock) continue;
    const note = lock ? recs('lockNote').find((n) => n.personId === personId && n.lockSetAt === lock.setAt) : null;
    out.push({
      personId, points: total, entries, lockedUntil: lock?.until ?? null, lockReason: note?.reason ?? null,
      suggestedDays: Math.max(1, lockDaysFor(total, rules)), banSuggest: banSuggested(total, rules),
    });
  }
  return out.sort((a, b) => Number(!!b.lockedUntil) - Number(!!a.lockedUntil) || b.points - a.points);
}

/** Who hears of an answer on these items: authors and voters (`verdictAudience`). */
export function verdictAudience(recs, itemIds) {
  const ids = new Set(itemIds);
  const out = new Set();
  for (const w of recs('wish')) if (ids.has(w.id)) out.add(w.authorId);
  for (const p of recs('point')) if (ids.has(p.id)) out.add(p.authorId);
  // 3004: „egal“ stands in the ballot's `egal` list (older dev ballots: inside `votes`).
  for (const b of recs('ballot')) if (itemIds.some((id) => ['ja', 'egal', 'nein'].includes(b.votes?.[id]) || (Array.isArray(b.egal) && b.egal.includes(id)))) out.add(b.voterId);
  return [...out];
}
