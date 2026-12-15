/**
 * Packs the Windows app as an MSIX for the Microsoft Store (597dg) — our own
 * packer, no third-party tool: an MSIX is a ZIP with three extra parts.
 *
 *   payload           Aregoland.exe (the cargo build's aregoland-desktop.exe) and
 *                     the pictures of desktop/msix/Assets/
 *   AppxManifest.xml  desktop/msix/AppxManifest.xml with its double-brace places filled
 *   AppxBlockMap.xml  per file: its size, its local-header size and the SHA-256
 *                     of every 64 KiB block — Windows checks each block on install
 *   [Content_Types].xml  the content type per extension (OPC)
 *
 * The package is UNSIGNED: Microsoft signs it when the Store takes it. The ZIP
 * is written as Microsoft's own packer writes it (msix-packaging, ZipObject.cpp):
 * every file STORED (no compression — then a block needs no compressed size),
 * local headers version 20 without data descriptor, central directory „made by"
 * 45, and always the ZIP64 end records with the classic end record saturated.
 * `tests/msix-pack.smoke.mjs` reads a package back with an independent reader.
 *
 * Run (after `cargo tauri build --no-bundle … --target x86_64-pc-windows-msvc`):
 *   npx tsx scripts/build-msix.ts <exe> <out.msix>
 * The identity comes from the environment, as Partner Center names it:
 *   AREGOLAND_MSIX_IDENTITY_NAME, AREGOLAND_MSIX_PUBLISHER, AREGOLAND_MSIX_PUBLISHER_DISPLAY_NAME
 * Without them the package carries placeholders that install for a test
 * (`Add-AppxPackage -AllowUnsigned`) but the Store refuses — the script says so.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export interface MsixFile {
  /** Path inside the package with `/`, e.g. `Assets/StoreLogo.png`. */
  name: string;
  data: Uint8Array;
}

export interface MsixIdentity {
  name: string;
  publisher: string;
  publisherDisplayName: string;
  /** a.b.c.0 */
  version: string;
}

const BLOCK = 65536;

// ── CRC-32 (own table; the build host's node may predate zlib.crc32) ─────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ── the three package parts ──────────────────────────────────────────────────

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** `0.0.47` → `0.0.47.0`; the fourth part belongs to the Store. */
export function msixVersion(appVersion: string): string {
  const parts = appVersion.split(/[.+-]/).slice(0, 3).map((p) => String(Number.parseInt(p, 10) || 0));
  while (parts.length < 3) parts.push("0");
  return [...parts, "0"].join(".");
}

export function fillManifest(template: string, id: MsixIdentity): string {
  const values: Record<string, string> = {
    IDENTITY_NAME: id.name,
    PUBLISHER: id.publisher,
    PUBLISHER_DISPLAY_NAME: id.publisherDisplayName,
    VERSION: id.version,
  };
  const out = template.replace(/\{\{([A-Z_]+)\}\}/g, (_, k: string) => {
    if (!(k in values)) throw new Error(`AppxManifest: unknown place {{${k}}}`);
    return xmlEscape(values[k]);
  });
  return out;
}

const LFH_FIXED = 30;

function lfhSize(name: string): number {
  return LFH_FIXED + new TextEncoder().encode(name).length;
}

export function blockMap(files: MsixFile[]): string {
  const rows = files.map((f) => {
    const blocks: string[] = [];
    for (let at = 0; at < f.data.length; at += BLOCK) {
      const hash = createHash("sha256").update(f.data.subarray(at, Math.min(at + BLOCK, f.data.length))).digest("base64");
      blocks.push(`<Block Hash="${hash}"/>`);
    }
    const name = xmlEscape(f.name.replace(/\//g, "\\"));
    return `<File Name="${name}" Size="${f.data.length}" LfhSize="${lfhSize(f.name)}">${blocks.join("")}</File>`;
  });
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="no"?>\r\n` +
    `<BlockMap xmlns="http://schemas.microsoft.com/appx/2010/blockmap" HashMethod="http://www.w3.org/2001/04/xmlenc#sha256">` +
    rows.join("") +
    `</BlockMap>`
  );
}

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  exe: "application/x-msdownload",
  dll: "application/x-msdownload",
  json: "application/json",
  xml: "application/vnd.ms-appx.manifest+xml",
};

export function contentTypes(files: MsixFile[]): string {
  const exts = [...new Set(files.map((f) => f.name.split(".").pop()!.toLowerCase()))].filter((e) => e !== "xml").sort();
  const defaults = exts.map((e) => `<Default Extension="${e}" ContentType="${CONTENT_TYPES[e] ?? "application/octet-stream"}"/>`);
  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    defaults.join("") +
    `<Override PartName="/AppxManifest.xml" ContentType="application/vnd.ms-appx.manifest+xml"/>` +
    `<Override PartName="/AppxBlockMap.xml" ContentType="application/vnd.ms-appx.blockmap+xml"/>` +
    `</Types>`
  );
}

// ── the ZIP, as msix-packaging writes it ─────────────────────────────────────

/** 2026-01-01 00:00 as DOS date/time — fixed, so the same input gives the same package. */
const DOS_TIME = 0;
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

export function packMsix(payload: MsixFile[], manifestXml: string): Uint8Array {
  const enc = new TextEncoder();
  const names = new Set<string>();
  for (const f of payload) {
    if (!f.name || f.name.startsWith("/") || f.name.includes("\\")) throw new Error(`bad package path: ${f.name}`);
    if (names.has(f.name.toLowerCase())) throw new Error(`twice in the package: ${f.name}`);
    names.add(f.name.toLowerCase());
  }
  const manifest: MsixFile = { name: "AppxManifest.xml", data: enc.encode(manifestXml) };
  const mapped = [...payload].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).concat(manifest);
  const all = mapped.concat(
    { name: "AppxBlockMap.xml", data: enc.encode(blockMap(mapped)) },
    { name: "[Content_Types].xml", data: enc.encode(contentTypes(mapped)) },
  );

  const chunks: Uint8Array[] = [];
  let offset = 0;
  const central: Uint8Array[] = [];
  for (const f of all) {
    if (f.data.length >= 0xffffffff) throw new Error(`${f.name}: too large for this packer`);
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data);
    const lfh = new DataView(new ArrayBuffer(LFH_FIXED));
    lfh.setUint32(0, 0x04034b50, true);
    lfh.setUint16(4, 20, true); // version needed
    lfh.setUint16(6, 0, true); // flags
    lfh.setUint16(8, 0, true); // stored
    lfh.setUint16(10, DOS_TIME, true);
    lfh.setUint16(12, DOS_DATE, true);
    lfh.setUint32(14, crc, true);
    lfh.setUint32(18, f.data.length, true);
    lfh.setUint32(22, f.data.length, true);
    lfh.setUint16(26, nameBytes.length, true);
    lfh.setUint16(28, 0, true);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 45, true); // made by
    cd.setUint16(6, 20, true); // needed
    cd.setUint16(8, 0, true);
    cd.setUint16(10, 0, true);
    cd.setUint16(12, DOS_TIME, true);
    cd.setUint16(14, DOS_DATE, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, f.data.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, nameBytes.length, true);
    cd.setUint16(30, 0, true);
    cd.setUint16(32, 0, true);
    cd.setUint16(34, 0, true);
    cd.setUint16(36, 0, true);
    cd.setUint32(38, 0, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameBytes);
    chunks.push(new Uint8Array(lfh.buffer), nameBytes, f.data);
    offset += LFH_FIXED + nameBytes.length + f.data.length;
  }
  const cdStart = offset;
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  chunks.push(...central);
  offset += cdSize;

  const z64 = new DataView(new ArrayBuffer(56));
  z64.setUint32(0, 0x06064b50, true);
  z64.setBigUint64(4, 44n, true); // size of the rest
  z64.setUint16(12, 45, true);
  z64.setUint16(14, 45, true);
  z64.setUint32(16, 0, true);
  z64.setUint32(20, 0, true);
  z64.setBigUint64(24, BigInt(all.length), true);
  z64.setBigUint64(32, BigInt(all.length), true);
  z64.setBigUint64(40, BigInt(cdSize), true);
  z64.setBigUint64(48, BigInt(cdStart), true);
  const loc = new DataView(new ArrayBuffer(20));
  loc.setUint32(0, 0x07064b50, true);
  loc.setUint32(4, 0, true);
  loc.setBigUint64(8, BigInt(offset), true);
  loc.setUint32(16, 1, true);
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(4, 0, true);
  eocd.setUint16(6, 0, true);
  eocd.setUint16(8, 0xffff, true);
  eocd.setUint16(10, 0xffff, true);
  eocd.setUint32(12, 0xffffffff, true);
  eocd.setUint32(16, 0xffffffff, true);
  eocd.setUint16(20, 0, true);
  chunks.push(new Uint8Array(z64.buffer), new Uint8Array(loc.buffer), new Uint8Array(eocd.buffer));

  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

// ── command line ─────────────────────────────────────────────────────────────

/** What the Store package holds besides the exe (the pictures, in their folder). */
export function assetFiles(root: string): MsixFile[] {
  const dir = join(root, "desktop/msix/Assets");
  return readdirSync(dir)
    .filter((n) => n.endsWith(".png"))
    .map((n) => ({ name: `Assets/${n}`, data: new Uint8Array(readFileSync(join(dir, n))) }));
}

/**
 * The Windows app's visible version: `.windows` of the committed versions.json,
 * as desktop/release.sh takes it for the NSIS installer. Not tauri.conf.json —
 * its committed `version` is not the source (release.sh only sets it for the
 * length of a build) and stood at 0.0.47 while Windows was at 0.0.62, so every
 * Store package said 0.0.47.0 and Partner Center refused it as an update (5590).
 */
export function windowsVersion(root: string): string {
  const v = (JSON.parse(readFileSync(join(root, "versions.json"), "utf8")) as { windows?: unknown }).windows;
  if (typeof v !== "string" || !/^\d+\.\d+\.\d+$/.test(v)) {
    throw new Error(`versions.json → .windows is '${String(v)}', expected a.b.c`);
  }
  return v;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [exe, out] = process.argv.slice(2);
  if (!exe || !out) {
    console.error("usage: npx tsx scripts/build-msix.ts <exe> <out.msix>");
    process.exit(2);
  }
  const ROOT = resolve(import.meta.dirname, "..");
  const appVersion = windowsVersion(ROOT);
  const env = process.env;
  const identity: MsixIdentity = {
    name: env.AREGOLAND_MSIX_IDENTITY_NAME || "Aregoland.Test",
    // An unsigned package installs outside the Store (`Add-AppxPackage -AllowUnsigned`)
    // only when its publisher carries Microsoft's „unsigned" OID.
    publisher: env.AREGOLAND_MSIX_PUBLISHER || "CN=Aregoland Test, OID.2.25.311729368913984317654407730594956997722=1",
    publisherDisplayName: env.AREGOLAND_MSIX_PUBLISHER_DISPLAY_NAME || "Aregoland",
    version: msixVersion(appVersion),
  };
  if (!env.AREGOLAND_MSIX_IDENTITY_NAME || !env.AREGOLAND_MSIX_PUBLISHER) {
    console.warn("[msix] no Partner Center identity in the environment — test identity; the Store refuses this package");
  }
  const manifest = fillManifest(readFileSync(join(ROOT, "desktop/msix/AppxManifest.xml"), "utf8"), identity);
  const payload = [{ name: "Aregoland.exe", data: new Uint8Array(readFileSync(exe)) }, ...assetFiles(ROOT)];
  writeFileSync(out, packMsix(payload, manifest));
  console.log(`[msix] ${out} (${identity.name} ${identity.version})`);
}
