// Smoke test for 3005n — an admin's role assignment either reaches everyone or
// is refused on his own screen; it never stays a local-only role.
//
// Seen on dev: the founder made Prüf-B admin, B gave Prüf-C the plain role
// „Helfer“. B's list showed „Prüf-C · Helfer“, the founder and C kept „Gast“.
// B could sign no grant: the founder's device issues the role delegation in
// the background and it rode only with the next sync that happened to go
// (`maintainRoleDelegations`, no version bump). `attachRoleGrant` then returned
// the list unsigned, the handlers wrote the role anyway, every receiver kept
// the old one (grandfather).
//
// Now (1) the founder's device sends a fresh delegation straight to the
// delegate, and (2) a delegate without a signed grant writes nothing and is
// told why. The handlers live in the screen component, so this reads the
// wiring from the source.
//
// Run: `npx tsx tests/role-grant-delegate-wiring.smoke.mjs`.

import { readFileSync } from 'node:fs';

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}

const src = readFileSync(new URL('../src/app/components/SpacesScreen.tsx', import.meta.url), 'utf8');
const body = (start, end) => {
  const a = src.indexOf(start);
  return a < 0 ? '' : src.slice(a, src.indexOf(end, a + start.length));
};

// (1) The founder pushes a fresh delegation to the delegate.
const maintain = body('const maintainRoleDelegations = async', '\n  };\n');
ok(maintain.length > 0, 'maintainRoleDelegations found');
const pushAt = maintain.indexOf('sendSpaceSyncTo(id, after[idx])');
ok(pushAt > maintain.indexOf('saveSpaces(after)') && pushAt > 0, 'fresh delegation is sent straight to the delegate after saving [core]');
ok(/for \(const d of fresh\)/.test(maintain), 'each freshly issued delegation is pushed');

// (2) No signed grant → no local-only role change, in every assigning handler.
for (const [name, start] of [
  ['applyRoleChange', 'const applyRoleChange = async'],
  ['handleAddMemberToRole', 'const handleAddMemberToRole = async'],
  ['handleRemoveMemberFromRole', 'const handleRemoveMemberFromRole = async'],
]) {
  const h = body(start, '\n  };\n');
  const a = h.indexOf('await attachRoleGrant(');
  const g = h.indexOf('if (delegateGrantMissing(');
  const w = h.indexOf('writeMemberRoleDelta(');
  ok(a > 0 && g > a && w > g, `${name}: the grant check stands between signing and writing [core]`);
}
const helper = body('const delegateGrantMissing = ', '\n  };\n');
ok(/identity\.deviceId === space\.founderId/.test(helper), 'the founder path is untouched');
ok(/before !== after/.test(helper), 'unsigned = the same list came back');
ok(/t\('spaces\.roleGrantNotYet'\)/.test(helper), 'the delegate is told why');

const de = JSON.parse(readFileSync(new URL('../src/i18n/locales/de.json', import.meta.url), 'utf8'));
ok(typeof de.spaces?.roleGrantNotYet === 'string' && de.spaces.roleGrantNotYet.length > 0, 'the German text exists');

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
