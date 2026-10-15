/**
 * THE DEVELOPMENT PHASE — one switch for everything that may only stand while
 * Aregoland is being built and tested (2166, Aras).
 *
 * What hangs on it today (card 2.3.6, „Nach der Entwicklungsphase"):
 *   • every diagnostics recording (each `DIAG_PROBES` entry and the call
 *     diagnostics) is ON where the person never chose — `isProbeEnabled`,
 *     `isCallDiagnosticsEnabled`;
 *   • „Automatisch senden" exists, is ON where the person never chose, and
 *     sends the recordings once a day to the developers —
 *     diagnostics-auto-send.ts;
 *   • the Diagnose page shows the honest notice about both, and the hints that
 *     say „nichts geht von allein" give way to the ones that name the send.
 *
 * Ending the phase is setting this to `false` — and then working through the
 * list in card 0 („Nach der Entwicklungsphase"), which names what else must
 * change (privacy text 2.3.7, the server route, the docs). Nothing that is
 * only allowed during the phase may hang on anything else.
 */
export const DEVELOPMENT_PHASE: boolean = true;
