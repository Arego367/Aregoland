// 3510bz — removing a device whose houses would not move must never keep a
// lost or stolen phone linked (lander, from the landing read of 3510bh).
// `removalAfterSeatMoves` decides on the screen's behalf:
//   * every house moved → go
//   * a house failed for want of a network → retry (the move will work in a
//     moment; after the removal it could not be signed any more)
//   * a house refused → ask; with „Trotzdem entfernen" → go
//
// Run: `npx tsx tests/device-remove-seat-moves.smoke.mjs`.
const { removalAfterSeatMoves } = await import("../src/app/lib/space-member-continue.ts");

let ok = 0, fail = 0;
const expect = (c, label) => { if (c) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };

expect(removalAfterSeatMoves({ ok: true, failed: [], unreachable: [] }) === "go", "every house moved: the removal goes on");
expect(removalAfterSeatMoves({ ok: false, failed: ["Haus A"], unreachable: ["Haus A"] }) === "retry", "no network: try again in a moment");
expect(removalAfterSeatMoves({ ok: false, failed: ["Haus A"], unreachable: ["Haus A"] }, true) === "retry",
  "no network: not even „anyway“ — the move will work in a moment, and not after the removal");
expect(removalAfterSeatMoves({ ok: false, failed: ["Haus B"], unreachable: [] }) === "ask", "a house refused: the person is asked");
expect(removalAfterSeatMoves({ ok: false, failed: ["Haus B"], unreachable: [] }, true) === "go",
  "… and „Trotzdem entfernen“ removes the device — a lost phone never stays linked");
expect(removalAfterSeatMoves({ ok: false, failed: ["Haus A", "Haus B"], unreachable: ["Haus A"] }) === "retry",
  "one without network, one refused: retry first");

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
