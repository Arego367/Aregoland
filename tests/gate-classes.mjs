#!/usr/bin/env node
// Which red stops the gate — block or warn (cover sheet 2457e/f).
//
// THE RULE (A28): only behaviour stops the delivery. Which run blocks and which
// warns is decided in CC's catalogue `Doku/Work/App-Checks.md` (column Gate)
// and travels into this tree as `tests/gate-classes.json`. CC's writer
// (bin/app-gate-classes.mjs) went with 2608u; the file is now kept by the seat
// whose change moves a run — it deletes a test, it drops the run's entry in
// the same commit (2912bb; `stale` below, red in Phase 0 through the
// self-test). This reader resolves it for THIS tree:
//
//   · a run blocks only when the file marks it `block` AND its file is
//     byte-identical to the version that was promoted (the git blob hash in
//     the file). A test changed in this commit warns in this commit — in the
//     bolt and in the deploy gate — until CC has seen it green on the build
//     server against `main` and red on its mutant `tests/mutants/<run>.patch`,
//     and recorded the new hash (2457e, A28: what is new warns first);
//   · a run the file does not name is new and warns (the gate says so);
//   · a run the catalogue marks `warn` warns: it reads source text or config,
//     not behaviour.
//
// NO FILE, NO SPLIT (P16): if the file cannot be read this exits 3, and the
// gate blocks on every red and says why. A reader that guessed would turn a
// red into a warning nobody decided.
//
// Plain Node, no import from node_modules: the gate calls it before and after
// `pnpm install`, and in a tree whose packages are broken.
//
// Runs as:
//   node tests/gate-classes.mjs table          one line per run in the file:
//                                              name TAB gate TAB needs TAB why TAB blob
//   node tests/gate-classes.mjs stale          the runs the file names whose test
//                                              file is gone, one per line; exit 1
//                                              if there is one (2912bb)
//   node tests/gate-classes.mjs pw-red <report.json>
//                                              the spec files a Playwright JSON
//                                              report has red (unexpected), one per line
// Self-test: node tests/gate-classes-selftest.mjs (Phase 0).
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const argRoot = process.argv.indexOf("--root");
const ROOT = argRoot > 0 ? resolve(process.argv[argRoot + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATEI = "tests/gate-classes.json";

export function blobHash(buf) {
  return createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");
}

export function dateiLesen(text) {
  let d;
  try {
    d = JSON.parse(text);
  } catch {
    return null;
  }
  if (d?.art !== "aregoland-gate-classes" || d?.fassung !== 1 || !d.laeufe || typeof d.laeufe !== "object") return null;
  for (const [n, e] of Object.entries(d.laeufe)) {
    if (/[\t\n]/.test(n) || !e || (e.gate !== "block" && e.gate !== "warn") || typeof e.needs !== "string") return null;
  }
  return d.laeufe;
}

/** One run, resolved against the tree at `root`. */
export function aufloesen(name, e, root) {
  const pfad = join(root, name);
  const istDatei = /\//.test(name) && existsSync(pfad);
  const blob = istDatei ? blobHash(readFileSync(pfad)) : "-";
  if (e.gate === "warn") return { gate: "warn", warum: "the catalogue marks it warn (source text, not behaviour)", blob };
  if (!e.blob) return { gate: "block", warum: "approved", blob };
  if (blob === e.blob) return { gate: "block", warum: "approved", blob };
  if (!istDatei) return { gate: "warn", warum: "its file is gone", blob };
  return {
    gate: "warn",
    warum: "changed since it was promoted — warns until CC has seen it green on the build server and red on its mutant (2457e)",
    blob,
  };
}

/**
 * The runs the file names whose test file is not in the tree at `root` — what
 * a deleted test leaves behind (2912bb). A name without a slash is a step of
 * the gate („pnpm lint", „(node_modules …)"), not a file, and is never stale.
 */
export function verwaist(laeufe, root) {
  return Object.keys(laeufe).filter((n) => /\//.test(n) && !/^\(/.test(n) && !existsSync(join(root, n))).sort();
}

/** The spec files a Playwright JSON report has red — `unexpected` after all retries. */
export function pwRot(bericht, testDir = "tests") {
  const rot = new Set();
  const gehe = (suite, datei) => {
    const f = suite.file ?? datei;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        if (t.status === "unexpected") rot.add(`${testDir}/${spec.file ?? f}`);
      }
    }
    for (const s of suite.suites ?? []) gehe(s, f);
  };
  for (const s of bericht.suites ?? []) gehe(s, s.file);
  return [...rot].sort();
}

const istHaupt = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (istHaupt) {
  const befehl = process.argv[2];
  if (befehl === "table") {
    const pfad = join(ROOT, DATEI);
    const laeufe = existsSync(pfad) ? dateiLesen(readFileSync(pfad, "utf8")) : null;
    if (!laeufe) {
      console.error(`[gate-classes] ${DATEI} missing or not readable`);
      process.exit(3);
    }
    const aus = [];
    for (const [n, e] of Object.entries(laeufe)) {
      const r = aufloesen(n, e, ROOT);
      aus.push([n, r.gate, e.needs, r.warum, r.blob].join("\t"));
    }
    process.stdout.write(aus.join("\n") + "\n");
  } else if (befehl === "stale") {
    const pfad = join(ROOT, DATEI);
    const laeufe = existsSync(pfad) ? dateiLesen(readFileSync(pfad, "utf8")) : null;
    if (!laeufe) {
      console.error(`[gate-classes] ${DATEI} missing or not readable`);
      process.exit(3);
    }
    const weg = verwaist(laeufe, ROOT);
    if (weg.length) process.stdout.write(weg.join("\n") + "\n");
    process.exit(weg.length ? 1 : 0);
  } else if (befehl === "pw-red") {
    const bericht = process.argv[3];
    if (!bericht || !existsSync(bericht)) {
      console.error(`[gate-classes] no Playwright report at ${bericht}`);
      process.exit(3);
    }
    let b;
    try {
      b = JSON.parse(readFileSync(bericht, "utf8"));
    } catch {
      console.error(`[gate-classes] the Playwright report ${bericht} is not JSON`);
      process.exit(3);
    }
    const rot = pwRot(b);
    if (rot.length) process.stdout.write(rot.join("\n") + "\n");
  } else {
    console.error("usage: node tests/gate-classes.mjs table | stale | pw-red <report.json>");
    process.exit(2);
  }
}
