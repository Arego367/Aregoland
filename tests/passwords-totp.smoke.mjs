// Passwort-Tresor (597) — one-time codes, key formats and the Google transfer.
//
// Guards:
//   • HOTP against the RFC 4226 test vectors (counter 0–9).
//   • TOTP against the RFC 6238 test vectors, SHA-1/256/512, 8 digits.
//   • base32 round trip; typed keys with spaces/hyphens/lower case accepted,
//     a character outside the alphabet refused (not skipped).
//   • otpauth:// parsing (label „Issuer:account", issuer param, defaults,
//     hotp refused, unsupported digits refused) and building back.
//   • otpauth-migration:// (Google Authenticator „Konten übertragen"): a
//     hand-built protobuf with a TOTP and a HOTP account, batch 1 of 2;
//     the collector counts parts and starts over on a new batch.
//   • The password generator: length, sets, refusal when nothing is chosen.
//
// Runs as:  npx tsx tests/passwords-totp.smoke.mjs

import { hotp, totp, splitCode, totpSecondsLeft } from "../src/app/lib/passwords/totp.ts";
import { base32Decode, base32Encode, normalizeBase32 } from "../src/app/lib/passwords/base32.ts";
import {
  parseOtpauthUri,
  buildOtpauthUri,
  parseMigrationUri,
  MigrationCollector,
} from "../src/app/lib/passwords/otpauth.ts";
import { generatePassword, GENERATOR_DEFAULTS } from "../src/app/lib/passwords/generator.ts";
import { whenCards } from "../src/app/lib/core/app-core.ts";

// 3828c: the link readers and the generator run in the core's cards module (card 0.134.5).
await whenCards();

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log("  ✓ " + msg);
  else {
    failed++;
    console.log("  ✗ " + msg);
  }
}
const ascii = (s) => new TextEncoder().encode(s);

// RFC 4226 Appendix D
const HOTP_VECTORS = ["755224", "287082", "359152", "969429", "338314", "254676", "287922", "162583", "399871", "520489"];
for (let c = 0; c < 10; c++) {
  ok((await hotp(ascii("12345678901234567890"), c)) === HOTP_VECTORS[c], `HOTP counter ${c}`);
}

// RFC 6238 Appendix B
const SECRETS = {
  SHA1: ascii("12345678901234567890"),
  SHA256: ascii("12345678901234567890123456789012"),
  SHA512: ascii("1234567890123456789012345678901234567890123456789012345678901234"),
};
const TOTP_VECTORS = [
  [59, "94287082", "46119246", "90693936"],
  [1111111109, "07081804", "68084774", "25091201"],
  [1111111111, "14050471", "67062674", "99943326"],
  [1234567890, "89005924", "91819424", "93441116"],
  [2000000000, "69279037", "90698825", "38618901"],
  [20000000000, "65353130", "77737706", "47863826"],
];
for (const [t, s1, s256, s512] of TOTP_VECTORS) {
  for (const [alg, want] of [["SHA1", s1], ["SHA256", s256], ["SHA512", s512]]) {
    const got = await totp(SECRETS[alg], t * 1000, { algorithm: alg, digits: 8, period: 30 });
    ok(got === want, `TOTP ${alg} t=${t} → ${want} (got ${got})`);
  }
}
ok(splitCode("482913") === "482 913" && splitCode("48291371") === "4829 1371", "codes split in halves");
ok(totpSecondsLeft(0, 30) === 30 && totpSecondsLeft(29_500, 30) === 1 && totpSecondsLeft(45_000, 60) === 15, "seconds left");

// base32
const rnd = crypto.getRandomValues(new Uint8Array(20));
ok(base32Encode(base32Decode(base32Encode(rnd))) === base32Encode(rnd), "base32 round trip");
ok(base32Encode(ascii("12345678901234567890")) === "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", "base32 of the RFC secret");
ok(normalizeBase32("jbsw y3dp-ehpk 3pxp==") === "JBSWY3DPEHPK3PXP", "typed key: spaces, hyphens, case, padding");
ok(normalizeBase32("JBSW1Y3DP") === null, "a 1 is refused, not skipped");
ok(normalizeBase32("   ") === null, "empty refused");

// otpauth://
const a = parseOtpauthUri("otpauth://totp/GitHub:aras%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub");
ok(a.ok && a.account.issuer === "GitHub" && a.account.account === "aras@example.com", "label + issuer");
ok(a.ok && a.account.digits === 6 && a.account.period === 30 && a.account.algorithm === "SHA1", "defaults");
const b = parseOtpauthUri("otpauth://totp/Posteo%3Ame?secret=jbswy3dpehpk3pxp&algorithm=SHA256&digits=8&period=60");
ok(b.ok && b.account.issuer === "Posteo" && b.account.algorithm === "SHA256" && b.account.digits === 8 && b.account.period === 60, "issuer from label, params");
ok(parseOtpauthUri("otpauth://hotp/X?secret=JBSWY3DPEHPK3PXP&counter=1").reason === "counter_based", "hotp refused");
ok(parseOtpauthUri("otpauth://totp/X?secret=JBSWY3DPEHPK3PXP&digits=7").reason === "unsupported", "7 digits refused");
ok(parseOtpauthUri("otpauth://totp/X").reason === "no_secret", "no secret");
ok(parseOtpauthUri("https://example.com").reason === "not_otp", "not an otp code");
const back = parseOtpauthUri(buildOtpauthUri(b.account));
ok(back.ok && JSON.stringify(back.account) === JSON.stringify(b.account), "build → parse round trip");

// otpauth-migration:// — build a protobuf by hand
function varint(n) {
  const out = [];
  while (n >= 0x80) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
}
const field = (num, wire, payload) => [...varint(num * 8 + wire), ...payload];
const lenField = (num, bytes) => field(num, 2, [...varint(bytes.length), ...bytes]);
function otpParams({ secret, name, issuer, alg, digits, type }) {
  return [
    ...lenField(1, [...secret]),
    ...lenField(2, [...ascii(name)]),
    ...(issuer ? lenField(3, [...ascii(issuer)]) : []),
    ...field(4, 0, varint(alg)),
    ...field(5, 0, varint(digits)),
    ...field(6, 0, varint(type)),
  ];
}
function migrationUri(params, index, size, id) {
  const bytes = [
    ...params.flatMap((p) => lenField(1, otpParams(p))),
    ...field(2, 0, varint(1)),
    ...field(3, 0, varint(size)),
    ...field(4, 0, varint(index)),
    ...field(5, 0, varint(id)),
  ];
  const b64 = btoa(String.fromCharCode(...bytes));
  return `otpauth-migration://offline?data=${encodeURIComponent(b64)}`;
}
const secret = ascii("12345678901234567890");
const part0 = parseMigrationUri(
  migrationUri(
    [
      { secret, name: "aras@example.com", issuer: "GitHub", alg: 1, digits: 1, type: 2 },
      { secret, name: "Old:counter", issuer: "", alg: 1, digits: 1, type: 1 },
    ],
    0,
    2,
    77,
  ),
);
ok(part0 && part0.accounts.length === 1 && part0.refused.length === 1, "TOTP taken, HOTP refused");
ok(part0 && part0.accounts[0].secret === "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", "secret re-encoded as base32");
ok(part0 && part0.accounts[0].issuer === "GitHub" && part0.accounts[0].account === "aras@example.com", "issuer + account");
ok(part0 && part0.refused[0].reason === "counter_based", "refusal reason");
ok(part0 && part0.batchSize === 2 && part0.batchIndex === 0 && part0.batchId === 77, "batch fields");
const part1 = parseMigrationUri(
  migrationUri([{ secret, name: "Posteo:me", issuer: "", alg: 2, digits: 2, type: 2 }], 1, 2, 77),
);
ok(part1 && part1.accounts[0].issuer === "Posteo" && part1.accounts[0].algorithm === "SHA256" && part1.accounts[0].digits === 8, "issuer from name, SHA256, 8 digits");
const col = new MigrationCollector();
ok(col.add(part0) && !col.complete && col.read === 1 && col.total === 2, "1 of 2 read");
ok(!col.add(part0), "same part again is not new");
ok(col.add(part1) && col.complete && col.accounts.length === 2, "2 of 2 complete");
const other = parseMigrationUri(migrationUri([{ secret, name: "x", issuer: "", alg: 1, digits: 1, type: 2 }], 0, 1, 99));
col.add(other);
ok(col.read === 1 && col.complete && col.accounts.length === 1, "a new batch starts over");
ok(parseMigrationUri("otpauth-migration://offline?data=%%%") === null, "garbage refused");
ok(parseMigrationUri("otpauth-migration://offline?data=" + encodeURIComponent(btoa("\x0a\xff"))) === null, "truncated protobuf refused");

// generator
for (const len of [8, 20, 128]) {
  const p = generatePassword({ ...GENERATOR_DEFAULTS, length: len });
  ok(p && p.length === len && /[a-z]/.test(p) && /[A-Z]/.test(p) && /[0-9]/.test(p) && /[^a-zA-Z0-9]/.test(p), `length ${len}, every set present`);
}
ok(/^[0-9]+$/.test(generatePassword({ length: 12, lower: false, upper: false, digits: true, symbols: false, avoidAmbiguous: false })), "digits only");
ok(Array.from({ length: 50 }, () => generatePassword({ ...GENERATOR_DEFAULTS, length: 64, avoidAmbiguous: true })).every((p) => !/[0O1lI]/.test(p)), "confusables left out on request");
ok(generatePassword({ ...GENERATOR_DEFAULTS, lower: false, upper: false, digits: false, symbols: false }) === null, "nothing chosen → refused");
ok(generatePassword({ ...GENERATOR_DEFAULTS, length: 7 }) === null && generatePassword({ ...GENERATOR_DEFAULTS, length: 129 }) === null, "length outside 8–128 refused");

if (failed) {
  console.log(`\n✗ ${failed} failed`);
  process.exit(1);
}
console.log("\n✓ passwords-totp smoke green");
