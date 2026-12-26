/**
 * The open „Mein Profil" form follows the stored profile (7096).
 *
 * The form holds a copy of the profile while the page is open. When the stored
 * profile changes meanwhile (saved or deleted on another own device, set by a
 * guardian, deleted further down on the same page), that copy is old, and
 * „Speichern" used to write it back whole: a deleted profile returned on every
 * device and at the contacts, and a newer value of the other device was lost.
 *
 * So the form is brought up to date field by field. `base` is what was stored
 * when the form last matched the store: what the person has not touched since
 * takes the stored value, what they typed themselves stays.
 */

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const idOf = (v: unknown): string | null => {
  const id = (v as { id?: unknown } | null)?.id;
  return typeof id === "string" && id ? id : null;
};

/**
 * The stored list, without what the person took out of the form and with what
 * they added or changed there. An entry with an id keeps its place and stands
 * once; the person's own version of it wins. An own entry the stored list does
 * not have stands behind the entry it follows in the form.
 */
function followList(base: unknown[], form: unknown[], stored: unknown[]): unknown[] {
  const has = (list: unknown[], v: unknown) => list.some((x) => same(x, v));
  const own = form.filter((v) => !has(base, v));
  const placed = new Set<unknown>();
  const out: unknown[] = [];
  for (const v of stored) {
    const id = idOf(v);
    const mine = id === null ? undefined : own.find((o) => idOf(o) === id);
    if (mine !== undefined) { out.push(mine); placed.add(mine); continue; }
    // Untouched, or new from elsewhere: it stays. Taken out in the form: it goes.
    const takenOut = id === null
      ? has(base, v) && !has(form, v)
      : base.some((b) => idOf(b) === id) && !form.some((f) => idOf(f) === id);
    if (!takenOut) out.push(v);
  }
  let at = 0;
  for (const v of form) {
    const here = out.findIndex((x) => same(x, v));
    if (here >= 0) at = here + 1;
    else if (own.includes(v) && !placed.has(v)) out.splice(at++, 0, v);
  }
  return out;
}

/** The form brought up to the stored profile; the person's own changes stay. */
export function followStoredProfile<T extends object>(base: T, form: T, stored: T): T {
  const out = { ...form };
  for (const key of Object.keys(stored) as (keyof T)[]) {
    const [b, f, s] = [base[key], form[key], stored[key]];
    if (same(s, b)) continue; // nothing new in the store: the form stays as it is
    if (same(f, b)) out[key] = s;
    else if (Array.isArray(b) && Array.isArray(f) && Array.isArray(s)) out[key] = followList(b, f, s) as T[keyof T];
  }
  return out;
}

/** Where the entry at `idx` of the old list stands in the new one; `null` when it is gone. */
export function followIndex(before: readonly unknown[], after: readonly unknown[], idx: number): number | null {
  const id = idOf(before[idx]);
  const at = after.findIndex((v) => (id !== null ? idOf(v) === id : same(v, before[idx])));
  return at < 0 ? null : at;
}
