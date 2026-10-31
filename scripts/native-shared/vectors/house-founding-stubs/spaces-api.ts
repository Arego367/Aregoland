// The house founding writer's stand-in for `spaces-api.ts` (4009z): everything as it is; while the writer runs a case (`__founding`), the calls below are recorded and answered by the case. Only `house-founding.ts` loads it (a resolve hook); the app never.
export * from '../../../../src/app/lib/spaces-api.ts';
import * as real from '../../../../src/app/lib/spaces-api.ts';
type W = { call: (f: string, args: unknown[]) => unknown };
const w = () => (globalThis as { __founding?: W }).__founding;
export function unregisterPublicSpace(...args: unknown[]): any { const c = w(); return c ? c.call('unregisterPublicSpace', args) : (real.unregisterPublicSpace as (...a: unknown[]) => unknown)(...args); }
