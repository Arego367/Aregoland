/**
 * 6435: who drives the delivery part's actions. The page-load measure
 * (`testmode/page-load.ts`) watches them: kind's page read the delivery queue
 * ~10 times a second for hours (one stamp read per queue action), and the
 * result named the queue but never the code asking — its caller frames were
 * the core's own wrappers. Free of imports, so the measure can hold it
 * without loading the core.
 */
export type DeliveryActWatch = (op: string) => void;

let watch: DeliveryActWatch | null = null;

/** The measure's watcher, or `null` to end it. */
export function setDeliveryActWatch(fn: DeliveryActWatch | null): void {
  watch = fn;
}

/** One action on the delivery part is about to run (its `op`). */
export function noteDeliveryAct(op: unknown): void {
  if (watch) watch(String(op));
}
