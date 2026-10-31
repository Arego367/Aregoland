// The house founding writer's stand-in for `space-death-sync.ts` (4009z): everything as it is; while the writer runs a case (`__founding`), the calls below are recorded and answered by the case. Only `house-founding.ts` loads it (a resolve hook); the app never.
export * from '../../../../src/app/lib/space-death-sync.ts';
import * as real from '../../../../src/app/lib/space-death-sync.ts';
type W = { call: (f: string, args: unknown[]) => unknown };
const w = () => (globalThis as { __founding?: W }).__founding;
export function broadcastSpaceDeath(...args: unknown[]): any { const c = w(); return c ? c.call('broadcastSpaceDeath', args) : (real.broadcastSpaceDeath as (...a: unknown[]) => unknown)(...args); }
export function flushSpacePurges(...args: unknown[]): any { const c = w(); return c ? c.call('flushSpacePurges', args) : (real.flushSpacePurges as (...a: unknown[]) => unknown)(...args); }
