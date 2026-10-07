// 2952kq / 3006a — an invite that arrives from OUTSIDE (web link `?invite=`,
// the general QR scanner) and is refused says WHY, instead of „Code ungültig“
// or nothing.
//
// The refusal reasons (age wall, guardian missing, expired, house closed, no
// founder) used to land only in `inviteScanError`, a line of the scanner view.
// A link hand-off lands on the house LIST, where that line is not shown — so
// the person saw „invalid“ (or, for a `true` refusal, nothing). Since 2952kq
// every refusal goes through `refuseInvite`, which also keeps the reason in
// `lastInviteRefusalRef`, and the hand-off effect shows that reason.
//
// The real closures are cut out of SpacesScreen.tsx and run (harness level 3):
//   refuseInvite, processInvitePayload, joinFromCode and the hand-off effect,
//   wired to each other exactly as in the component.
//
// HOLDS:
//   I1  refuseInvite keeps the reason beside the scanner line
//   I2  age wall (joinFromCode → true + reason): the link shows that reason
//   I3  guardian missing (joinGate blocked): the link shows that reason
//   I4  expired invite (processInvitePayload → false + reason): the reason,
//       not „invalid“
//   I5  closed house: its reason
//   I6  a code with no reason still says „invalid“ — also when an EARLIER
//       hand-off left a reason behind (the ref is reset per hand-off)
//   I7  a joined code says nothing; every hand-off is marked consumed
//
// Run:  npx tsx tests/invite-link-refusal-reason.smoke.mjs

import { parse, findAll, ts, drive, settle } from "./harness/source-reader.mjs";

let passed = 0;
let failed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const FILE = "src/app/components/SpacesScreen.tsx";
const sf = parse(FILE);
/** The function handed to `useCallback` for `const <name> = useCallback(…)`. */
const callbackOf = (name) => {
  const d = findAll(sf, (n) => ts.isVariableDeclaration(n) && n.name.getText(sf) === name
    && n.initializer && ts.isCallExpression(n.initializer) && n.initializer.expression.getText(sf) === "useCallback")[0];
  return d ? d.initializer.arguments[0].getText(sf) : "";
};
const effectText = findAll(sf, (n) => ts.isCallExpression(n) && n.expression.getText(sf) === "useEffect"
  && n.arguments[0]?.getText(sf).includes("lastInviteRefusalRef.current = \"\"")
  && n.arguments[0]?.getText(sf).includes("initialInvite"))[0]?.arguments[0].getText(sf) ?? "";

ok(!!callbackOf("refuseInvite") && !!callbackOf("processInvitePayload") && !!callbackOf("joinFromCode") && !!effectText,
  "I0 the four pieces are found in SpacesScreen.tsx");

const t = (k) => `T(${k})`;

/** One component instance: its state setters recorded, its closures wired. */
function instance({ walled = false, joinGate = "open", redeem = async () => false, dead = () => false } = {}) {
  const rec = { scanError: [], linkError: [], consumed: 0 };
  const lastInviteRefusalRef = { current: "" };
  const refuseInvite = drive(callbackOf("refuseInvite"), {
    lastInviteRefusalRef, setInviteScanError: (m) => rec.scanError.push(m),
  }, { strict: true }).value;
  const processInvitePayload = drive(callbackOf("processInvitePayload"), {
    refuseInvite, t, isSpaceDead: dead, spaces: [],
  }).value;
  const joinFromCode = drive(callbackOf("joinFromCode"), {
    parseAregoCode: () => null, houseJoinWalled: () => walled, refuseInvite, t, joinGate,
    spaceJoinBlockedKey: () => "spaces.joinBlockedNoGuardian", redeemInviteCode: redeem, processInvitePayload,
  }, { strict: true }).value;
  const handOff = async (initialInvite) => {
    const effect = drive(effectText, {
      initialInvite, lastInviteRefusalRef, joinFromCode, t,
      setInviteLinkError: (m) => rec.linkError.push(m), onInviteConsumed: () => { rec.consumed++; },
    }, { strict: true }).value;
    effect();
    await settle();
  };
  return { rec, refuseInvite, lastInviteRefusalRef, handOff };
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64");

// I1
{
  const i = instance();
  i.refuseInvite("why");
  ok(i.lastInviteRefusalRef.current === "why" && i.rec.scanError.at(-1) === "why", "I1 refuseInvite keeps the reason and sets the scanner line");
}
// I2
{
  const i = instance({ walled: true });
  await i.handOff("CODE1");
  ok(i.rec.linkError.length === 1 && i.rec.linkError[0] === "T(verifyWall.socialBlocked)", "I2 age wall: the link says the wall's reason");
}
// I3
{
  const i = instance({ joinGate: "blocked" });
  await i.handOff("CODE1");
  ok(i.rec.linkError.at(-1) === "T(spaces.joinBlockedNoGuardian)", "I3 guardian missing: the link says so");
}
// I4
{
  const i = instance();
  await i.handOff(b64({ type: "space-invite", spaceId: "s1", exp: Date.now() - 1000, founderId: "f1" }));
  ok(i.rec.linkError.length === 1 && i.rec.linkError[0] === "T(spaces.inviteExpired)", "I4 expired invite: „expired“, not „invalid“");
}
// I5
{
  const i = instance({ dead: (id) => id === "s1" });
  await i.handOff(b64({ type: "space-invite", spaceId: "s1", founderId: "f1" }));
  ok(i.rec.linkError.at(-1) === "T(spaces.deadTitle)", "I5 closed house: its reason");
}
// I6
{
  const i = instance();
  await i.handOff("garbage-no-reason");
  ok(i.rec.linkError.at(-1) === "T(spaces.inviteCodeInvalid)", "I6a a code with no reason says „invalid“");
  i.lastInviteRefusalRef.current = "stale reason from before";
  await i.handOff("garbage-no-reason");
  ok(i.rec.linkError.at(-1) === "T(spaces.inviteCodeInvalid)", "I6b a reason left from an earlier attempt is not shown again");
}
// I7
{
  const i = instance({ redeem: async () => true });
  await i.handOff("GOODCODE");
  ok(i.rec.linkError.length === 0 && i.rec.consumed === 1, "I7 a joined code says nothing and is consumed once");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
