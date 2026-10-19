// 3400 — a report about a house's public page, the app's side
// (src/app/lib/page-report.ts) against the node's own code (daemon/public-page.js).
//
// Held here:
//   • The node's signature over its page verifies with the app's check — the
//     same canonical bytes on both sides; a changed page or a foreign key does not.
//   • The seven reasons are the node's seven, in the same order.
//   • What the app sends the node is taken by the node as it is (house, a
//     Bereich, „Rechtliches“), copyright name and good faith only with copyright,
//     never anything about who reports.
//   • The fingerprint is stable, changes with every word that counts, and
//     ignores what is not part of the copy.
//   • The hand-over into the app (`#melden=…`) comes back as it went, and a
//     broken one reads as nothing.
//   • „So sah es aus“ quotes the reported Bereich.
//
// Run:  npx tsx tests/page-report.smoke.mjs

import { createRequire } from "node:module";
import { createPublicPage, readPageReport, REPORT_REASONS } from "../daemon/public-page.js";
import { sealFor } from "../daemon/wishes-crypto.js";
import { importPrivateKey } from "../daemon/identity.js";

// The daemon's own sqlite, as tests/space-wishes-node.smoke.mjs takes it.
const Database = createRequire(new URL("../daemon/package.json", import.meta.url))("better-sqlite3");

const {
  PAGE_REPORT_REASONS, verifyNodeProof, pageQuote, pageReportFingerprint, pageReportCanonical,
  nodeReportBody, encodeHandover, decodeHandover, platformPagePart, pageReportLines,
} = await import("../src/app/lib/page-report.ts");

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

const { subtle } = globalThis.crypto;
async function keyPair() {
  const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  return { pub: await subtle.exportKey("jwk", kp.publicKey), priv: await subtle.exportKey("jwk", kp.privateKey) };
}

const NODE_ID = "node-page-report";
const SPACE_ID = "space-page-report";
const node = await keyPair();
const page = createPublicPage({
  db: new Database(":memory:"), nodeId: NODE_ID, spaceId: SPACE_ID,
  privateKeyJwk: node.priv, publicKeyJwk: node.pub, signKey: await importPrivateKey(node.priv),
  send: () => true,
});
await page.handleFrame({
  type: "node_site", space_id: SPACE_ID, from_founder: true,
  enc: await sealFor(NODE_ID, node.pub, {
    kind: "public-site", op: "publish", space_id: SPACE_ID, ts: "2026-10-18T10:00:00Z",
    page: {
      slug: "muster",
      space: { name: "Muster e. V.", description: "Wir turnen.", language: "de", tags: [] },
      blocks: {
        impressum: { name: "Max Muster", address: "Weg 1", contact: "max@example.org" },
        willkommen: { heading: "Hallo", text: "Schön, dass du da bist." },
        links: { items: [{ title: "Verband", url: "https://verband.example.org" }] },
        termine: {},
        "recht:datenschutz": { text: "Wir speichern nichts." },
      },
      events: [{ post_id: "post-a1", title: "Sommerfest", event_date: "2026-11-01", public: true }],
    },
    report_to: [],
  }),
});
const data = JSON.parse((await page.servedPage()).body);

ok(PAGE_REPORT_REASONS.join() === REPORT_REASONS.join(), "the app's seven reasons are the node's, in the same order");

ok(await verifyNodeProof(data), "the node's signature over the page verifies in the app");
ok(!(await verifyNodeProof({ ...data, space: { ...data.space, name: "Anders" } })), "a changed page does not verify");
const other = await keyPair();
ok(!(await verifyNodeProof({ ...data, node_proof: { ...data.node_proof, key_jwk: { kty: "EC", crv: "P-256", x: other.pub.x, y: other.pub.y } } })), "another key does not verify");
ok(!(await verifyNodeProof({ ...data, node_proof: null })), "no signature: not verified");

ok(pageQuote(data, { kind: "block", id: "willkommen", title: "Hallo" }) === "Hallo\nSchön, dass du da bist.", "the quote is the reported Bereich's words");
ok(pageQuote(data, { kind: "block", id: "termine", title: "Termine" }).includes("Sommerfest"), "the events Bereich quotes its events");
ok(pageQuote(data, { kind: "block", id: "recht", title: "Rechtliches" }).includes("Wir speichern nichts."), "„Rechtliches“ quotes Impressum and legal texts");
ok(pageQuote(data, { kind: "house", id: null, title: null }) === "Muster e. V.\nWir turnen.", "the house quotes name and description");

const report = {
  snapshot: { url: "https://muster.example.org/", host: "muster.example.org", slug: "muster", house: "Muster e. V.", seenAt: Date.parse("2026-10-18T12:00:00.400Z"), data },
  target: { kind: "block", id: "links", title: "Links" },
  reasons: ["copyright", "spam"],
  note: "Das Foto ist meins.",
  name: "Erika",
  goodFaith: true,
  contact: "erika@example.org",
};

// The node takes what the app sends.
const body = nodeReportBody(report);
const p = page.page();
const read = readPageReport(JSON.parse(JSON.stringify(body)), p);
ok(read.ok && read.value.target.id === "links" && read.value.reasons.join() === "spam,copyright", "the node takes the app's report (reasons in the node's order)");
ok(read.ok && read.value.name === "Erika" && read.value.good_faith === true && read.value.contact === "erika@example.org", "name, good faith and contact go with copyright");
const noCopy = nodeReportBody({ ...report, reasons: ["spam"] });
ok(!("name" in noCopy) && noCopy.good_faith === false, "without copyright no name and no good faith go");
ok(readPageReport(nodeReportBody({ ...report, target: { kind: "block", id: "recht", title: "Rechtliches" } }), p).ok, "„Rechtliches“ is a Bereich the node takes");
ok(!JSON.stringify(body).match(/AL-|deviceId|al_id/), "nothing about who reports goes to the founder");

// Fingerprint.
const f1 = await pageReportFingerprint(report);
ok(/^[0-9a-f]{64}$/.test(f1) && f1 === await pageReportFingerprint({ ...report }), "the fingerprint is stable");
ok(f1 === await pageReportFingerprint({ ...report, snapshot: { ...report.snapshot, seenAt: Date.parse("2026-10-18T12:00:00.900Z") } }), "milliseconds below the second do not count");
ok(f1 !== await pageReportFingerprint({ ...report, note: "Das Foto ist meins!" }), "a changed note changes it");
ok(f1 !== await pageReportFingerprint({ ...report, snapshot: { ...report.snapshot, data: { ...data, space: { ...data.space, name: "X" } } } }), "a changed page changes it");
ok(f1 === await pageReportFingerprint({ ...report, reasons: ["spam", "copyright", "spam"] }), "reasons count once, in a fixed order");
ok(JSON.parse(await pageReportCanonical(report)).node.id === NODE_ID, "the canonical form names the node that served the page");

// Hand-over.
const frag = await encodeHandover(report);
ok(frag.startsWith("melden=") && !/[+/=]/.test(frag.slice(7)), "the hand-over is a fragment in base64url");
const back = await decodeHandover("#" + frag);
ok(back && await pageReportFingerprint(back) === f1, "the hand-over comes back as it went (same fingerprint)");
ok(back && await verifyNodeProof(back.snapshot.data), "the page in the hand-over still verifies");
ok((await decodeHandover("#melden=kaputt")) === null && (await decodeHandover("#recht")) === null, "a broken or foreign fragment reads as nothing");

// To us.
const part = platformPagePart(report);
ok(part.space_id === SPACE_ID && part.node_id === NODE_ID && part.quote.includes("Verband"), "the platform part names house, node and what was seen");
const lines = pageReportLines(report, { fingerprint: f1, stampedAt: null, nodeOk: true });
ok(lines.some((l) => l.includes(f1)) && lines.some((l) => l.includes("aregoland.eu/echtheit")), "the readable copy carries the fingerprint and where to check it");

// 3405j: „In der App öffnen" / „App öffnen" — the dev app on the dev host, the live app everywhere else.
const { aregolandAppAddress } = await import("../src/app/lib/page-report-net.ts");
ok(aregolandAppAddress("dev.aregoland.de", "https://dev.aregoland.de") === "https://dev.aregoland.de", "on dev the handover stays on dev");
ok(aregolandAppAddress("aregoland.eu", "https://aregoland.eu") === "https://app.aregoland.eu", "on live it goes to the live app");
ok(aregolandAppAddress("verein.example.org", "https://verein.example.org") === "https://app.aregoland.eu", "a house's own host cannot point it at itself");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
