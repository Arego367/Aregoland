// 2955by / 3006a — „Guardian is not in this house“ only where the device
// KNOWS the guardian.
//
// The child-protection box under a marked child in the member list ended with
// „Verwalter ist nicht in diesem Haus“ whenever no guardian name was known.
// But the guardian entry (`aregoland_child_in_space`) lies only on the device
// that marked the child; on every other member's device there is no entry at
// all, and the sentence claimed an absence that device could not see. Since
// 2955by the line needs: no name AND a guardian entry AND the guardian not a
// member.
//
// The real derivation in SpacesScreen.tsx `renderMember` (guardianEntry →
// guardianMember → guardianName) and the real conditions of the two lines are
// cut out and run (harness level 3).
//
// HOLDS:
//   G1  no guardian entry on this device → no „not in this house“ line
//   G2  entry, guardian a member → the hint names them, no „unknown“ line
//   G3  entry with a stored name, guardian not a member → hint with the name
//   G4  entry without a name, guardian not a member → the „unknown“ line
//   G5  child not marked → no entry is looked up at all
//   G6  guardian marked the child from a second device → still found as a member (3006a)
//
// Run:  npx tsx tests/kid-guardian-unknown-line.smoke.mjs

import { parse, findAll, ts, drive } from "./harness/source-reader.mjs";
import { memberHasDevice } from "../src/app/lib/spaces-domain.ts";

let passed = 0;
let failed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const sf = parse("src/app/components/SpacesScreen.tsx");
const init = (name) => {
  const d = findAll(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText(sf) === name && !!n.initializer);
  return d.length === 1 ? d[0].initializer.getText(sf) : "";
};
/** The condition left of `&& (<jsx using key>)`. */
const condFor = (key) => {
  const b = findAll(sf, (n) => ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    && ts.isParenthesizedExpression(n.right) && n.right.getText(sf).includes(key)
    && !n.left.getText(sf).includes(key));
  // The innermost one: its right side is the JSX of that line.
  b.sort((x, y) => x.getWidth(sf) - y.getWidth(sf));
  return b[0] ? b[0].left.getText(sf) : "";
};

const ENTRY = init("guardianEntry");
const MEMBER = init("guardianMember");
const NAME = init("guardianName");
const UNKNOWN = condFor("kidProtect.guardianUnknown");
const HINT = condFor("kidProtect.guardianHint");
ok(!!ENTRY && !!MEMBER && !!NAME && !!UNKNOWN && !!HINT, "G0 derivation and both line conditions found");

/** What the box shows for one child, as seen from one device. */
function view({ isKidMarked = true, entry = null, members = [] }) {
  const looked = [];
  const scope = {
    isKidMarked,
    member: { deviceId: "KID" },
    selectedSpace: { id: "s1", members },
    getVerwalterForKindInRoom: (spaceId, childId) => { looked.push([spaceId, childId]); return entry; },
    memberDisplayName: (m) => m.displayName,
    memberHasDevice,
  };
  scope.guardianEntry = drive(ENTRY, scope, { strict: true }).value;
  scope.guardianMember = drive(MEMBER, scope, { strict: true }).value;
  scope.guardianName = drive(NAME, scope, { strict: true }).value;
  return {
    hint: !!drive(HINT, scope, { strict: true }).value ? scope.guardianName : null,
    unknown: !!drive(UNKNOWN, scope, { strict: true }).value,
    looked,
  };
}

// G1 — another member's device: no entry here.
{
  const v = view({ entry: null, members: [{ deviceId: "KID" }, { deviceId: "OTHER", displayName: "Olaf" }] });
  ok(!v.unknown && v.hint === null, "G1 no guardian entry on this device → no „not in this house“ line, no hint");
}
// G2
{
  const v = view({ entry: { parentId: "P1", parentName: "" }, members: [{ deviceId: "P1", displayName: "Petra" }] });
  ok(v.hint === "Petra" && !v.unknown, "G2 guardian is a member → hint with their name, no „unknown“ line");
}
// G3
{
  const v = view({ entry: { parentId: "P1", parentName: "Paul" }, members: [{ deviceId: "KID" }] });
  ok(v.hint === "Paul" && !v.unknown, "G3 entry with a name, guardian outside → hint with the stored name");
}
// G4
{
  const v = view({ entry: { parentId: "P1" }, members: [{ deviceId: "KID" }] });
  ok(v.unknown && v.hint === null, "G4 entry without a name, guardian outside → the „unknown“ line");
}
// G6 — 3006a: the guardian marked the child from their second device; the
// member row is filed under the first one and lists the second in memberDevices.
{
  const v = view({ entry: { parentId: "P2", parentName: "" },
    members: [{ deviceId: "KID" }, { deviceId: "P1", displayName: "Petra", memberDevices: { devices: [{ deviceId: "P2" }] } }] });
  ok(v.hint === "Petra" && !v.unknown, "G6 guardian marked from a second device → still found as a member");
}
// G5
{
  const v = view({ isKidMarked: false, entry: { parentId: "P1" } });
  ok(v.looked.length === 0 && !v.unknown, "G5 a child that is not marked looks nothing up and says nothing");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
