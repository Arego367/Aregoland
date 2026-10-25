// Wallet files into the vault (597bg) — `lib/passwords/pkpass.ts` and the
// deflate path of `lib/zip-reader.ts`.
//
// Guards:
//   • an event ticket: name, local day/time from `semantics.eventStartDate`
//     (else `relevantDate`), venue, seat from `semantics.seats` (else fields);
//   • a store card with Code 128 becomes a card; QR is preferred when a pass
//     carries several codes;
//   • only PDF417/Aztec → refused as a whole („code_not_shown"); no code →
//     „no_code"; not a zip / no pass.json → „not_a_pass";
//   • `pass.json` deflated (as Apple and every issuer packs it) and stored both
//     read; a BOM is tolerated; an entry announcing more than the cap is refused;
//   • a `.pkpasses` bundle: same event → one ticket with a code per seat;
//     different events → „mixed_bundle"; one bad pass refuses the bundle.
//
// Runs as:  npx tsx tests/vault-pkpass.smoke.mjs

process.env.TZ = "Europe/Berlin";
import { deflateRawSync } from "node:zlib";

const { readWalletFile, readPassJson } = await import("../src/app/lib/passwords/pkpass.ts");
// 3828d: the rules run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

let fail = 0;
function ok(cond, msg) {
  if (cond) console.log(`  ✓ ${msg}`);
  else { fail++; console.log(`  ✗ ${msg}`); }
}

// ── a tiny zip writer (store or deflate), enough for the test ────────────────
function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function zip(files, { deflate = true, lieSize = null } = {}) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === "string" ? Buffer.from(content) : Buffer.from(content);
    const packed = deflate ? deflateRawSync(data) : data;
    const nameB = Buffer.from(name);
    const size = lieSize ?? data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt32LE(crc32(data), 14); lh.writeUInt32LE(packed.length, 18); lh.writeUInt32LE(size, 22);
    lh.writeUInt16LE(nameB.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(crc32(data), 16); ch.writeUInt32LE(packed.length, 20); ch.writeUInt32LE(size, 24);
    ch.writeUInt16LE(nameB.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameB, packed);
    centrals.push(ch, nameB);
    offset += 30 + nameB.length + packed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}
const pkpass = (pass, opts) => zip({ "pass.json": JSON.stringify(pass), "icon.png": "png" }, opts);

// ── an event ticket with semantics ───────────────────────────────────────────
const coldplay = {
  formatVersion: 1, description: "Konzertticket", organizationName: "Ticketshop",
  barcodes: [{ format: "PKBarcodeFormatPDF417", message: "P-1" }, { format: "PKBarcodeFormatQR", message: "CP-QR-1" }],
  semantics: { eventName: "Coldplay", eventStartDate: "2026-11-14T20:00:00+01:00", venueName: "Olympiastadion Berlin", seats: [{ seatSection: "Block C", seatRow: "Reihe 12", seatNumber: "Platz 7" }] },
  eventTicket: { primaryFields: [{ key: "event", label: "Event", value: "Coldplay Live" }] },
};
let r = await readWalletFile(pkpass(coldplay));
ok(r.ok && r.kind === "ticket", "an eventTicket becomes a ticket");
ok(r.ticket.name === "Coldplay" && r.ticket.date === "2026-11-14" && r.ticket.time === "20:00", "name from semantics, local day and time");
ok(r.ticket.place === "Olympiastadion Berlin" && r.ticket.seats[0].seat === "Block C · Reihe 12 · Platz 7", "venue and seat from semantics");
ok(r.ticket.seats[0].code.format === "qr" && r.ticket.seats[0].code.value === "CP-QR-1", "QR is taken over PDF417");

// ── without semantics: relevantDate and fields ───────────────────────────────
r = readPassJson({
  barcode: { format: "PKBarcodeFormatQR", message: "HB-1" }, relevantDate: "2026-11-22T12:30:00Z",
  eventTicket: {
    primaryFields: [{ key: "match", value: "Hertha BSC – FC Augsburg" }],
    secondaryFields: [{ key: "venue", label: "Ort", value: "Olympiastadion" }, { key: "block", label: "Block", value: "Ost" }],
    auxiliaryFields: [{ key: "row", label: "Reihe", value: "4" }, { key: "date", value: "22.11." }],
  },
});
ok(r.ok && r.ticket.name === "Hertha BSC – FC Augsburg" && r.ticket.date === "2026-11-22" && r.ticket.time === "13:30", "old single barcode, relevantDate in local time, name from the first field");
ok(r.ticket.place === "Olympiastadion" && r.ticket.seats[0].seat === "Block Ost · Reihe 4", "venue and seat from fields");

// ── a store card ─────────────────────────────────────────────────────────────
r = await readWalletFile(pkpass({ organizationName: "Stadtbücherei", storeCard: {}, barcodes: [{ format: "PKBarcodeFormatCode128", message: "0004417220" }] }, { deflate: false }));
ok(r.ok && r.kind === "card" && r.card.name === "Stadtbücherei" && r.card.code.format === "code128" && r.card.code.value === "0004417220", "a stored (not deflated) storeCard with Code 128 becomes a card");
r = readPassJson({ organizationName: "X", storeCard: {}, barcodes: [{ format: "PKBarcodeFormatCode128", message: "Müller" }] });
ok(!r.ok && r.reason === "code_not_shown", "Code 128 our encoder cannot draw is refused");

// ── refusals ─────────────────────────────────────────────────────────────────
r = await readWalletFile(pkpass({ organizationName: "DB", boardingPass: {}, barcodes: [{ format: "PKBarcodeFormatAztec", message: "x" }, { format: "PKBarcodeFormatPDF417", message: "y" }] }));
ok(!r.ok && r.reason === "code_not_shown", "only Aztec/PDF417 → refused as a whole");
r = await readWalletFile(pkpass({ organizationName: "X", storeCard: {} }));
ok(!r.ok && r.reason === "no_code", "no code → no_code");
ok((await readWalletFile(new TextEncoder().encode("not a zip"))).reason === "not_a_pass", "not a zip → not_a_pass");
ok((await readWalletFile(zip({ "other.json": "{}" }))).reason === "not_a_pass", "a zip without pass.json → not_a_pass");
ok((await readWalletFile(zip({ "pass.json": "{nope" }))).reason === "not_a_pass", "broken JSON → not_a_pass");
ok((await readWalletFile(pkpass(coldplay, { lieSize: 900 * 1024 }))).reason === "not_a_pass", "pass.json announcing more than the cap → refused");
// 3384j: the other lie — a small announced size over a deflate stream that unpacks past the cap; only the streaming count stops it.
ok((await readWalletFile(pkpass({ ...coldplay, pad: "x".repeat(900 * 1024) }, { lieSize: 100 }))).reason === "not_a_pass", "pass.json announcing little but unpacking past the cap → refused");
r = await readWalletFile(zip({ "pass.json": "﻿" + JSON.stringify(coldplay) }));
ok(r.ok && r.kind === "ticket", "a BOM before the JSON is tolerated");

// ── bundles ──────────────────────────────────────────────────────────────────
const seat2 = { ...coldplay, barcodes: [{ format: "PKBarcodeFormatQR", message: "CP-QR-2" }], semantics: { ...coldplay.semantics, seats: [{ seatSection: "Block C", seatRow: "Reihe 12", seatNumber: "Platz 8" }] } };
r = await readWalletFile(zip({ "a.pkpass": pkpass(coldplay), "b.pkpass": pkpass(seat2) }, { deflate: false }));
ok(r.ok && r.kind === "ticket" && r.ticket.seats.length === 2 && r.ticket.seats[1].code.value === "CP-QR-2" && r.ticket.seats[1].seat.endsWith("Platz 8"), "a bundle for one event → one ticket, a code per seat");
const other = { ...coldplay, semantics: { ...coldplay.semantics, eventName: "Kino" } };
r = await readWalletFile(zip({ "a.pkpass": pkpass(coldplay), "b.pkpass": pkpass(other) }, { deflate: false }));
ok(!r.ok && r.reason === "mixed_bundle", "a bundle for different things → mixed_bundle, nothing dropped silently");
r = await readWalletFile(zip({ "a.pkpass": pkpass(coldplay), "b.pkpass": pkpass({ eventTicket: {}, barcodes: [{ format: "PKBarcodeFormatAztec", message: "z" }] }) }, { deflate: false }));
ok(!r.ok && r.reason === "code_not_shown", "one pass we cannot show refuses the bundle");

if (fail) {
  console.log(`\nvault-pkpass: ${fail} check(s) red`);
  process.exit(1);
}
console.log("\nvault-pkpass: all checks green");
