/**
 * 6832: on `window` — the main line (signaling-mux.ts) reached the server again
 * after an outage; lines waiting out a pause go at once (persistent-socket.ts).
 * A module of its own without imports: the browser extension carries the main
 * line, and must not pull in the app's core and its languages with this name.
 */
export const SERVER_BACK_EVENT = 'aregoland:server-back';
