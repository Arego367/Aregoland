/**
 * The pulse of the page-load measuring (3772, `page-load.ts`): a worker on its
 * own thread posts its clock to the page every 200 ms. How long a pulse waits
 * before the page takes it is the time the page's main thread was not free —
 * a busy page lets pulses queue up, a page whose timers the system only holds
 * back (the Mac's ~10 s timer steps) takes each one at once.
 */
const PULSE_MS = 200;
setInterval(() => { postMessage(Date.now()); }, PULSE_MS);
