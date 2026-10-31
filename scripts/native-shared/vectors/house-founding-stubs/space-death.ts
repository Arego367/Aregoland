// The house founding writer's stand-in for `space-death.ts` (4009z): everything as it is; while the writer runs a case (`__founding`), the calls below are recorded and answered by the case. Only `house-founding.ts` loads it (a resolve hook); the app never.
export * from '../../../../src/app/lib/space-death.ts';
import * as real from '../../../../src/app/lib/space-death.ts';
type W = { call: (f: string, args: unknown[]) => unknown };
const w = () => (globalThis as { __founding?: W }).__founding;
export function createSpaceDeath(...args: unknown[]): any { const c = w(); return c ? c.call('createSpaceDeath', args) : (real.createSpaceDeath as (...a: unknown[]) => unknown)(...args); }
export function recordSpaceDeath(...args: unknown[]): any { const c = w(); return c ? c.call('recordSpaceDeath', args) : (real.recordSpaceDeath as (...a: unknown[]) => unknown)(...args); }
export function isSpaceDead(...args: unknown[]): any { const c = w(); return c ? c.call('isSpaceDead', args) : (real.isSpaceDead as (...a: unknown[]) => unknown)(...args); }
export function rememberClosedSpace(...args: unknown[]): any { const c = w(); return c ? c.call('rememberClosedSpace', args) : (real.rememberClosedSpace as (...a: unknown[]) => unknown)(...args); }
export function setPurgePending(...args: unknown[]): any { const c = w(); return c ? c.call('setPurgePending', args) : (real.setPurgePending as (...a: unknown[]) => unknown)(...args); }
