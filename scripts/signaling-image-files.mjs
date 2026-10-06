#!/usr/bin/env node
// What the signaling image really holds — read from signaling-server/Dockerfile
// itself, never from a second list (cover sheet 2986p).
//
// scripts/build-start-check.sh starts the signaling server from exactly these
// files, so that „starts" means the thing we ship. Before 2986p it started
// server.js in the full checkout, where a module the Dockerfile's COPY line
// forgot is still present: acae6d58 (user-stats.js, 06.10.2026) and the
// 09.09.2026 transfer-approval.js case both built and started green and then
// crash-looped in the container (ERR_MODULE_NOT_FOUND).
//
// Output (exit 0): first line the entry file from CMD, then one source file of
// the build context per line, relative to signaling-server/.
// Exit 1 with the reason on stderr when the Dockerfile cannot be read this way
// — no CMD, no COPY from the build context, a COPY this cannot mirror (a
// directory, a wildcard, a target other than the work folder). The caller
// refuses then; it never falls back to the checkout.
//
//   node scripts/signaling-image-files.mjs [<dockerfile>]
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";

const datei = process.argv[2] || join(dirname(new URL(import.meta.url).pathname), "..", "signaling-server", "Dockerfile");
const kontext = dirname(datei);
const nein = (grund) => {
  console.error(`signaling image: ${grund} (${datei})`);
  process.exit(1);
};

let text;
try {
  text = readFileSync(datei, "utf8");
} catch (e) {
  nein(`Dockerfile not readable: ${e.message}`);
}

// Instructions only: comment lines out, continuation lines joined.
const anweisungen = [];
let offen = "";
for (const zeile of text.split("\n")) {
  if (/^\s*#/.test(zeile)) continue;
  const z = offen + zeile.trim();
  if (z.endsWith("\\")) { offen = z.slice(0, -1) + " "; continue; }
  offen = "";
  if (z) anweisungen.push(z);
}
// Only the last stage is the image that runs.
const ab = anweisungen.findLastIndex((z) => /^FROM\s/i.test(z));
const stufe = anweisungen.slice(ab + 1);

const cmd = stufe.findLast((z) => /^CMD\s/i.test(z));
if (!cmd) nein("no CMD in the final stage — the entry file cannot be read");
let teile;
try {
  teile = JSON.parse(cmd.replace(/^CMD\s+/i, ""));
} catch {
  nein(`CMD is not in exec form: ${cmd}`);
}
if (!Array.isArray(teile) || teile[0] !== "node" || typeof teile[1] !== "string" || !/^[\w.-]+\.m?js$/.test(teile[1])) {
  nein(`CMD does not name a start file as ["node", "<file>"]: ${cmd}`);
}
const einstieg = teile[1];

const dateien = [];
for (const z of stufe) {
  if (!/^COPY\s/i.test(z) || /--from=/.test(z)) continue;
  const stuecke = z.split(/\s+/).slice(1).filter((s) => !s.startsWith("--"));
  const ziel = stuecke.pop();
  if (ziel !== "./" && ziel !== ".") nein(`COPY into ${ziel}, not the work folder — cannot mirror: ${z}`);
  for (const s of stuecke) {
    if (/[*?[]/.test(s) || s.includes("/") || s === "." || s === "..") nein(`COPY source ${s} is not a plain file name — cannot mirror: ${z}`);
    let st;
    try {
      st = statSync(join(kontext, s));
    } catch {
      nein(`COPY names ${s}, which is not in signaling-server/ — the image build itself would fail`);
    }
    if (!st.isFile()) nein(`COPY source ${s} is not a file — cannot mirror: ${z}`);
    dateien.push(s);
  }
}
if (dateien.length === 0) nein("no COPY from the build context in the final stage — the file list cannot be read");
if (!dateien.includes(einstieg)) nein(`the entry file ${einstieg} is not in any COPY line — the container has nothing to start`);

console.log([einstieg, ...new Set(dateien)].join("\n"));
