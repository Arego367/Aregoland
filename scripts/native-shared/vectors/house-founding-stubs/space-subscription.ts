// The house founding writer's stand-in for `auth/space-subscription.ts` (4009z), as its siblings.
export * from '../../../../src/app/auth/space-subscription.ts';
import * as real from '../../../../src/app/auth/space-subscription.ts';
type W = { call: (f: string, args: unknown[]) => unknown };
const w = () => (globalThis as { __founding?: W }).__founding;
export function makeInitialSpacePayState(...args: unknown[]): any { const c = w(); return c ? c.call('makeInitialSpacePayState', args) : (real.makeInitialSpacePayState as (...a: unknown[]) => unknown)(...args); }
