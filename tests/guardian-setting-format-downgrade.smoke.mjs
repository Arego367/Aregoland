// `format` decides WHICH check runs — and is the one field no signature covers
// (1979ai, S17). This guard makes the fix impossible to forget on the day it
// becomes reachable.
//
// The measured hole (1979ai, main fd27fd78): one package, three runs, the only
// difference the `format` field of the FRAME — value signature, sealed value
// and head byte-identical in all three.
//
//   frame says `format: 2`  -> nothing applied, safe state, kept, no ack
//   frame says `format: 1`  -> value APPLIED and ACKNOWLEDGED
//   field deleted           -> value APPLIED and ACKNOWLEDGED
//
// `admitGuardianSetting` only looks at the frozen head when `format` is GREATER
// than `GUARDIAN_SETTING_FORMAT`. A frame claiming the known format is never
// measured against its own head, so whoever passes the package on (it travels
// as open JSON through `relayToInbox`, only the value is sealed) can turn the
// number back and make an old app run old rules over a value built for new ones.
//
// WHY THIS IS A GUARD AND NOT A FIX. Today `GUARDIAN_SETTING_FORMAT` is 1, no
// app sends a 2, so there is nothing to turn back — measured-unreachable.
// Putting `format` into the value signature NOW would invalidate every delivery
// held in flight, which is exactly the 1855a break that 1979f was built against.
// So the rule stands at the constant, and this file goes red the day somebody
// raises the number without carrying the rule out.
//
// Assurances:
//   1) As long as the format is 1, the hole is unreachable — and the rule is
//      written where the raise happens (measured in the source, not assumed).
//   2) From format 2 on, `guardianSettingSignedData` must SEPARATE formats:
//      two calls differing only in the format must give different strings.
//   3) Calibration: the check in 2) really catches a function that ignores the
//      format — proven against a stand-in that does, so a green 2) is worth
//      something even while 2) is dormant.
//
// Run:  npx tsx tests/guardian-setting-format-downgrade.smoke.mjs

import { readFileSync } from "node:fs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const { GUARDIAN_SETTING_FORMAT, guardianSettingSignedData, guardianSettingHeadSignedData } =
  await import("../src/app/lib/guardian-grant-signing.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

const KIND = "aabbccddeeff001122334455";
const KAT = "visible_spaces";
const TS = "2026-09-23T10:00:00.000Z";
const SEAL = "PWCv1:sealed-value";

// ── 1) While the format is 1 the hole is unreachable, and the rule is written ─
{
  ok(Number.isInteger(GUARDIAN_SETTING_FORMAT) && GUARDIAN_SETTING_FORMAT >= 1,
    `GUARDIAN_SETTING_FORMAT is a whole number >= 1 (it is ${GUARDIAN_SETTING_FORMAT})`);

  const quelle = readFileSync(new URL("../src/app/lib/guardian-grant-signing.ts", import.meta.url), "utf8");
  warnPoint(quelle.includes("GUARDIAN_SETTING_FORMAT"), "precondition: the constant was really read from the source");
  warnPoint(quelle.includes("1979ai"),
    "the rule for the day of the raise stands AT the constant — whoever raises it reads it");

  // The head has covered the format since 1979f. That is not the gap; the gap is
  // that it is only consulted above the known format. Shown here so the guard
  // states what already holds instead of implying it does not.
  const kopfA = guardianSettingHeadSignedData([KIND], 1, KAT, TS);
  const kopfB = guardianSettingHeadSignedData([KIND], 2, KAT, TS);
  ok(kopfA !== kopfB, "the frozen HEAD already separates formats (it is the value signature that does not)");
}

// ── 2) From format 2 on, the value signature has to separate formats ─────────
{
  const gedeckt = () => {
    // Called with a format as the extra argument. A function that does not take
    // one simply ignores it and gives the same string twice.
    const a = guardianSettingSignedData(KIND, KAT, TS, "", SEAL, 1);
    const b = guardianSettingSignedData(KIND, KAT, TS, "", SEAL, 2);
    return a !== b;
  };

  if (GUARDIAN_SETTING_FORMAT >= 2) {
    ok(gedeckt(),
      `format is ${GUARDIAN_SETTING_FORMAT}: `
      + "`guardianSettingSignedData` MUST take the format into the signed string "
      + "(1979ai) — otherwise a format-2 package turned back to 1 applies under old rules");
  } else {
    ok(!gedeckt(),
      "format is 1: the value signature does not carry the format yet, and that is right — "
      + "changing it now would invalidate every delivery held in flight (the 1855a break)");
    console.log("   (dormant: assurance 2 starts biting the moment GUARDIAN_SETTING_FORMAT reaches 2)");
  }
}

// ── 3) Calibration: the check in 2) can really go red ────────────────────────
{
  // A stand-in shaped exactly like today's function — it ignores the format.
  const ohneFormat = (childId, kategorie, timestamp, fskLevel, payloadEncrypted) =>
    childId + "guardian_setting" + kategorie + "|" + timestamp + "|" + fskLevel + "|" + payloadEncrypted;
  // And one that carries it, as the day of the raise requires.
  const mitFormat = (childId, kategorie, timestamp, fskLevel, payloadEncrypted, format) =>
    childId + "guardian_setting|" + format + "|" + kategorie + "|" + timestamp + "|" + fskLevel + "|" + payloadEncrypted;

  const trennt = (fn) => fn(KIND, KAT, TS, "", SEAL, 1) !== fn(KIND, KAT, TS, "", SEAL, 2);
  ok(!trennt(ohneFormat), "calibration: a function that ignores the format is caught (does not separate)");
  ok(trennt(mitFormat), "calibration: a function that carries it passes — so the check is not simply always false");
}

console.log(failed ? `\n${failed} FEHLER` : "\nALL PASS");
process.exit(failed ? 1 : 0);
