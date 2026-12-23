/**
 * Stand-in for `src/app/lib/identity-proof-state.ts` in the extension (6785, see
 * README.md). `signaling-mux.ts` listens for the event of the app's „Jetzt
 * ausweisen" button; the extension has no such notice and signs without a touch,
 * so the event never comes. The app's file asks the core for the notice's state.
 */

export const IDENTITY_REPROVE_EVENT = "aregoland-identity-reprove";
