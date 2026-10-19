// 3400bz — a page with NO node signature is not a forged page.
//
// Pages our server still serves (dev's /haus/<kürzel>, aregoland.eu's until
// the house pages move to their nodes, 3400v) carry no `node_proof`. The kept
// report, its PDF lines and the check page must say „ohne Unterschrift“ for
// them — never „stimmt nicht“, which is kept for a signature that is there
// and does not hold (src/app/lib/page-report.ts `verifyNodeProof`).
//
// Held here:
//   • no `node_proof` → null (unsigned), a malformed one → false (wrong);
//   • the report's lines name the unsigned page as such.
//
// Run:  npx tsx tests/page-report-unsigned.smoke.mjs

const { verifyNodeProof, pageReportLines } = await import("../src/app/lib/page-report.ts");

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

const page = { slug: "muster", space: { id: "space-1", name: "Muster" }, site: { blocks: {} }, events: [], downloads: [] };

ok(await verifyNodeProof({ ...page }) === null, "a page without a signature is unsigned (null), not wrong");
ok(await verifyNodeProof({ ...page, node_proof: null }) === null, "… also when node_proof is null");
ok(await verifyNodeProof({ ...page, node_proof: { v: 2, node_id: "n", signature: "AA", key_jwk: { kty: "EC", crv: "P-256", x: "a", y: "b" } } }) === false,
  "a signature that is there but does not fit is wrong (false)");
ok(await verifyNodeProof({ ...page, node_proof: { v: 1, node_id: "n", signature: "AAAA", key_jwk: { kty: "EC", crv: "P-256", x: "a", y: "b" } } }) === false,
  "a broken key is wrong (false), never unsigned");

const report = {
  v: 1, kind: "page",
  snapshot: { url: "https://dev.aregoland.eu/haus/muster", host: "dev.aregoland.eu", slug: "muster", seenAt: 1760000000000, data: page },
  target: { kind: "house", id: "", title: "Muster" }, reasons: ["spam"], note: "", contact: "", name: "", goodFaith: false, quote: "",
};
let lines = [];
try { lines = pageReportLines(report, { fingerprint: "f".repeat(64), stampedAt: null, nodeOk: null }); } catch (err) { console.error(err); }
ok(lines.some((l) => l === "Unterschrift des Knotens: keine – die Seite kam nicht von einem Knoten"), "the report's lines say the page came unsigned");
ok(!lines.some((l) => l.includes("stimmt nicht")), "… and never „stimmt nicht“");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
