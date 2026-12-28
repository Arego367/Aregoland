/**
 * The scenario catalog (3461e). It names no scenario: every file in
 * `scenario/` is one (7171), so two new scenarios share no file and land
 * side by side. A new function adds its scenario (plan 3461a point 6) as
 *
 *  - `scenario/<id>.ts` — what it DOES on the web and its German texts:
 *    `export default scenarioOf({ id, texts: { title, steps }, timeoutMs, run })`;
 *  - `core/src/testmode/rows/<id>.rs` — its row in the core's table: what it
 *    needs, its card sections and its steps (3642bl).
 *
 * Both are found by their file name; nothing is entered in a list. A helper
 * used by several scenarios stands in `scenario-shared.ts`. The order is the
 * id's, here and in the core.
 */

import type { Scenario } from '@/app/lib/testmode/scenarios';

const FILES = import.meta.glob<Scenario>('./scenario/*.ts', { eager: true, import: 'default' });

export const SCENARIO_CATALOG: readonly Scenario[] = Object.values(FILES).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
