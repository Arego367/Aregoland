/**
 * The time-blocks writer's stand-in for `calendar-sync.ts`,
 * `reminder-scheduler.ts` and `notif-permission-ask.ts` (4460e): what
 * `time-blocks-store.ts` asks of them — the change stamp (as the real one:
 * the record spread with `updatedAt` now), the sending to the own devices,
 * the reminders' cancel and plan, the notification permission ask — is
 * recorded in order (`__blockRig`). Only the writer `time-blocks.ts` loads it
 * (through a resolve hook); the app never.
 */
type Rig = { calls: unknown[] };
const rig = (): Rig => {
  const g = (globalThis as { __blockRig?: Rig }).__blockRig;
  if (!g) throw new Error('time-blocks-rig: no writer');
  return g;
};
const idOf = (b: unknown) => (b && typeof b === 'object' ? (b as { id?: unknown }).id : b);

export function stampUpdatedAt<T extends object>(obj: T): T {
  rig().calls.push(['stamp', idOf(obj)]);
  return { ...obj, updatedAt: new Date().toISOString() };
}
export function broadcastBlockUpsert(block: unknown, mode: unknown = 'update'): void {
  rig().calls.push(['upsert', JSON.stringify(block), mode]);
}
export function broadcastBlockRemove(id: unknown): void {
  rig().calls.push(['remove', id]);
}
export function cancelBlockReminder(id: unknown): Promise<void> {
  rig().calls.push(['cancel', id]);
  return Promise.resolve();
}
export function scheduleBlockReminder(block: unknown): Promise<void> {
  rig().calls.push(['schedule', idOf(block)]);
  return Promise.resolve();
}
export function askNotificationPermissionOnUse(): void {
  rig().calls.push(['askPermission']);
}
