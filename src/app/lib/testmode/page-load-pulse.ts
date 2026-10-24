/**
 * The pulse of the page-load measuring (3772, `page-load.ts`): a worker on its
 * own thread posts its clock to the page every 200 ms. How long a pulse waits
 * before the page takes it is the time the page's main thread was not free.
 * With it goes how long the worker's own clock took since its last pulse
 * (3794): a busy page does not slow the worker, so a pulse that came seconds
 * late on the worker's own clock says the system held the whole page.
 */
const PULSE_MS = 200;
let last = Date.now();
setInterval(() => {
  const t = Date.now();
  postMessage([t, t - last]);
  last = t;
}, PULSE_MS);
