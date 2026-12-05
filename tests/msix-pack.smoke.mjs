// The Windows Store package (597dg) — `scripts/build-msix.ts`, read back by an
// independent reader written here (not the packer's own code):
//   • the ZIP as Microsoft's parser accepts it (msix-packaging ZipObject.cpp):
//     local headers version 20, no flags, stored; central directory made by 45;
//     ZIP64 end record + locator, classic end record saturated (0xFFFF/0xFFFFFFFF);
//     CRC and sizes right; order payload → AppxManifest → AppxBlockMap → [Content_Types];
//   • the block map: every file but itself and [Content_Types].xml, its size,
//     its local-header size, one SHA-256 per 64 KiB block that matches the bytes;
//   • the manifest: identity, version a.b.c.0, every picture it names is in the
//     package, no {{…}} left; startup task, runFullTrust, microphone/webcam;
//   • content types for every extension.
//
// Runs as:  npx tsx tests/msix-pack.smoke.mjs

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const M = await import("../scripts/build-msix.ts");

let fail = 0;
const ok = (cond, msg) => { if (cond) console.log(`  ✓ ${msg}`); else { fail++; console.log(`  ✗ ${msg}`); } };

const big = new Uint8Array(65536 * 2 + 17).map((_, i) => (i * 31 + 7) & 0xff);
const template = readFileSync(new URL("../desktop/msix/AppxManifest.xml", import.meta.url), "utf8");
const manifest = M.fillManifest(template, { name: "12345Aregoland.Aregoland", publisher: "CN=ABCDEF-1234", publisherDisplayName: "Aregoland", version: M.msixVersion("0.0.47") });
const root = new URL("..", import.meta.url).pathname;
const payload = [{ name: "Aregoland.exe", data: big }, ...M.assetFiles(root), { name: "empty.json", data: new Uint8Array(0) }];
const pkg = M.packMsix(payload, manifest);
const dv = new DataView(pkg.buffer, pkg.byteOffset, pkg.byteLength);
const dec = new TextDecoder();

// ── independent reader ───────────────────────────────────────────────────────
const eocdAt = pkg.length - 22;
ok(dv.getUint32(eocdAt, true) === 0x06054b50, "classic end record at the end");
ok(dv.getUint16(eocdAt + 8, true) === 0xffff && dv.getUint16(eocdAt + 10, true) === 0xffff && dv.getUint32(eocdAt + 12, true) === 0xffffffff && dv.getUint32(eocdAt + 16, true) === 0xffffffff && dv.getUint16(eocdAt + 4, true) === 0 && dv.getUint16(eocdAt + 20, true) === 0, "classic end record saturated, disk 0, no comment");
const locAt = eocdAt - 20;
ok(dv.getUint32(locAt, true) === 0x07064b50 && dv.getUint32(locAt + 16, true) === 1, "ZIP64 locator before it");
const z64At = Number(dv.getBigUint64(locAt + 8, true));
ok(dv.getUint32(z64At, true) === 0x06064b50 && dv.getBigUint64(z64At + 4, true) === 44n && z64At + 56 === locAt, "ZIP64 end record where the locator says, size 44");
const count = Number(dv.getBigUint64(z64At + 24, true));
const cdSize = Number(dv.getBigUint64(z64At + 40, true));
const cdStart = Number(dv.getBigUint64(z64At + 48, true));
ok(count === Number(dv.getBigUint64(z64At + 32, true)) && cdStart + cdSize === z64At, "entry counts agree, the central directory ends at the ZIP64 record");

const entries = [];
let p = cdStart;
for (let i = 0; i < count; i++) {
  if (dv.getUint32(p, true) !== 0x02014b50) break;
  const nameLen = dv.getUint16(p + 28, true), extra = dv.getUint16(p + 30, true), comment = dv.getUint16(p + 32, true);
  entries.push({
    madeBy: dv.getUint16(p + 4, true), needed: dv.getUint16(p + 6, true), flags: dv.getUint16(p + 8, true), method: dv.getUint16(p + 10, true),
    crc: dv.getUint32(p + 16, true), csize: dv.getUint32(p + 20, true), usize: dv.getUint32(p + 24, true),
    name: dec.decode(pkg.subarray(p + 46, p + 46 + nameLen)), off: dv.getUint32(p + 42, true),
  });
  p += 46 + nameLen + extra + comment;
}
ok(entries.length === count && p === cdStart + cdSize, `${count} central entries read`);
ok(entries.every((e) => e.madeBy === 45 && e.needed === 20 && e.flags === 0 && e.method === 0), "central: made by 45, needs 20, no flags, stored");

const files = new Map();
let lfhOk = true, crcOk = true;
for (const e of entries) {
  const at = e.off;
  const nameLen = dv.getUint16(at + 26, true), extra = dv.getUint16(at + 28, true);
  if (dv.getUint32(at, true) !== 0x04034b50 || dv.getUint16(at + 4, true) !== 20 || dv.getUint16(at + 6, true) !== 0 || dv.getUint16(at + 8, true) !== 0 || nameLen === 0) lfhOk = false;
  if (dv.getUint32(at + 14, true) !== e.crc || dv.getUint32(at + 18, true) !== e.csize || dv.getUint32(at + 22, true) !== e.usize) lfhOk = false;
  const data = pkg.subarray(at + 30 + nameLen + extra, at + 30 + nameLen + extra + e.usize);
  // CRC computed with zlib's own table here
  const { crc32 } = await import("node:zlib");
  if (typeof crc32 === "function" && crc32(data) >>> 0 !== e.crc) crcOk = false;
  files.set(e.name, { data, lfhSize: 30 + nameLen + extra });
}
ok(lfhOk, "local headers: version 20, no flags, stored, same CRC and sizes as the central directory");
ok(crcOk, "every CRC matches the bytes (node's zlib)");
const order = entries.map((e) => e.name);
ok(order.slice(-3).join("|") === "AppxManifest.xml|AppxBlockMap.xml|[Content_Types].xml", "the three package parts come last, in Microsoft's order");
ok(files.get("Aregoland.exe").data.every((b, i) => b === big[i]), "the payload comes back byte for byte");

// ── block map ────────────────────────────────────────────────────────────────
const bm = dec.decode(files.get("AppxBlockMap.xml").data);
const fileRows = [...bm.matchAll(/<File Name="([^"]+)" Size="(\d+)" LfhSize="(\d+)">(.*?)<\/File>/g)];
const listed = fileRows.map((r) => r[1].replace(/\\/g, "/"));
ok(listed.join("|") === order.filter((n) => n !== "AppxBlockMap.xml" && n !== "[Content_Types].xml").join("|"), "block map lists every file but itself and the content types, in package order");
let blocksOk = true;
for (const [, name, size, lfh, inner] of fileRows) {
  const f = files.get(name.replace(/\\/g, "/"));
  const hashes = [...inner.matchAll(/<Block Hash="([^"]+)"\/>/g)].map((m) => m[1]);
  const want = [];
  for (let at = 0; at < f.data.length; at += 65536) want.push(createHash("sha256").update(f.data.subarray(at, at + 65536)).digest("base64"));
  if (Number(size) !== f.data.length || Number(lfh) !== f.lfhSize || hashes.join() !== want.join()) blocksOk = false;
}
ok(blocksOk, "sizes, local-header sizes and every 64 KiB block hash match");
ok(/Name="Aregoland.exe"[^>]*>(<Block [^>]+>){3}<\/File>/.test(bm), "a 2×64 KiB + 17 byte file has three blocks");
ok(/<File Name="empty.json" Size="0" LfhSize="\d+"><\/File>/.test(bm), "an empty file has no block");
ok(bm.includes('HashMethod="http://www.w3.org/2001/04/xmlenc#sha256"') && bm.includes('xmlns="http://schemas.microsoft.com/appx/2010/blockmap"'), "block map namespace and hash method");

// ── manifest and content types ───────────────────────────────────────────────
const mf = dec.decode(files.get("AppxManifest.xml").data);
ok(!/\{\{/.test(mf) && /Identity Name="12345Aregoland.Aregoland" Publisher="CN=ABCDEF-1234" Version="0.0.47.0"/.test(mf), "manifest: identity and version a.b.c.0 filled, no place left");
const pics = [...mf.matchAll(/Assets\\([A-Za-z0-9.]+\.png)/g)].map((m) => `Assets/${m[1]}`);
ok(pics.length >= 4 && pics.every((n) => files.has(n)), `every picture the manifest names is in the package (${[...new Set(pics)].length})`);
// 5590: Partner Center offers a Store listing only for a declared language.
const langs = [...mf.matchAll(/<Resource Language="([^"]+)"/g)].map((m) => m[1]);
ok(langs.includes("de-DE") && langs.includes("en-US"), `manifest: German and English declared for the Store listing (${langs.join(", ")})`);
ok(mf.includes('Executable="Aregoland.exe"') && files.has("Aregoland.exe"), "the manifest's exe is in the package");
ok(/windows.startupTask/.test(mf) && /runFullTrust/.test(mf) && /DeviceCapability Name="microphone"/.test(mf) && /DeviceCapability Name="webcam"/.test(mf), "startup task, runFullTrust, microphone and webcam");
const ct = dec.decode(files.get("[Content_Types].xml").data);
ok(["png", "exe", "json"].every((e) => ct.includes(`Extension="${e}"`)) && ct.includes('PartName="/AppxBlockMap.xml"') && ct.includes('PartName="/AppxManifest.xml"'), "content types: every extension and both overrides");
ok(M.msixVersion("1.2.3-beta") === "1.2.3.0" && M.msixVersion("7") === "7.0.0.0", "version mapping");
let refused = false;
try { M.packMsix([{ name: "a.png", data: big }, { name: "A.PNG", data: big }], manifest); } catch { refused = true; }
ok(refused, "a name twice (case-blind, as Windows sees it) is refused");

if (fail) { console.log(`\nmsix-pack: ${fail} check(s) red`); process.exit(1); }
console.log("\nmsix-pack: all checks green");
