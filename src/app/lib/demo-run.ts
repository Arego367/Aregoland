/**
 * Does this tab run the demo (card 0.59)?
 *
 * Set by `src/demo/demo-isolation.ts` once every door stands, and by nothing
 * else — so `true` means "the separation stands", not merely "the address says
 * ?demo". App code asks it only where the isolation cannot reach: a full-page
 * navigation (`location.href = …`) cannot be patched from JavaScript, and
 * leaving the page ends the demo in this tab — Google's redirect back to `/`
 * would boot the real app with the real account (3193, P5-6). Beside that, a
 * notice only the demo shows where its way cannot end as in the real app
 * (5527cd: „Server verbinden" founds no house without a server).
 *
 * No imports and nothing at load: the demo boot pulls this in before its
 * isolation stands.
 */
let demoRun = false;

/** Only `installDemoIsolation` calls this. */
export function markDemoRun(): void {
  demoRun = true;
}

export function isDemoRun(): boolean {
  return demoRun;
}
