// The „Verlauf anfragen" card (4.85) only for contacts older than this device.
//
// A contact made on this device has an empty chat too — the card must not
// claim „Neues Gerät? … hat eure gemeinsamen Nachrichten noch" there.
//
// Run:  npx tsx tests/history-restore-offer.smoke.mjs

import { mayLackSharedHistory } from "../src/app/lib/history-restore-offer.ts";

let failed = 0;
function check(name, cond) {
  if (cond) console.log(`  ok  ${name}`);
  else { failed++; console.error(`  FAIL ${name}`); }
}

const device = "2026-10-01T10:00:00.000Z";
check("contact made on this device (after it was set up) -> no offer",
  mayLackSharedHistory("2026-10-06T08:00:00.000Z", device) === false);
check("contact made in the same instant -> no offer",
  mayLackSharedHistory(device, device) === false);
check("contact older than this device (came via mirror/pairing) -> offer",
  mayLackSharedHistory("2025-03-01T09:00:00.000Z", device) === true);
check("unknown contact stamp -> offer stays (old behaviour)",
  mayLackSharedHistory(undefined, device) === true);
check("unknown device stamp -> offer stays (old behaviour)",
  mayLackSharedHistory("2025-03-01T09:00:00.000Z", "") === true);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("history-restore-offer: all ok");
