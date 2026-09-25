// The wire-tag table of the pair line (2148i, slice S1 of the door form 2148h).
//
// THE HOLD IS THE COMPILER: `encryptForConn`/`encryptForRelay` take an
// `OutboundKey`, and `OUTBOUND_P2P` is a `Record` over it — a new tag without a
// row does not build (`tsc`, phase 1 of the deploy gate). This run is the
// second source beside it, and it holds what the compiler does not see:
//
//   1  every call of the primitive in `p2p-manager.ts` names a key — derived
//      from the SOURCE, not from a list here: a literal that is a row of the
//      table, or one of the two named forwarding parameters. A new tag literal
//      without a row goes red here too (tsx does not type-check).
//   1c inside the manager, every data-channel send sends the primitive's
//      result — the half the lint bolt (2148j) cannot see, because it allows
//      the whole file. Read through the TypeScript parser (2373): a bracketed
//      or cast `send` counts as a send too.
//   2  the table and the union are the same set: every tag of `WireTag` has a
//      row, every row is a tag or an alias, and every row is used by a call
//      site — a stale row would be an answer for a send that does not exist.
//   3  every row answers both questions: a door row that exists and has its
//      `offline` and `expiry` columns; „never" with its reason; a queue with
//      its name, its end (or the cover sheet finding it) and its reason.
//   4  NOTHING NEW ON THE WIRE (**P18**). For every key the real primitive of
//      the real manager builds the frame, on all three paths — the compact
//      frame, the legacy Signal text, the legacy ECDH text — and it is
//      compared with the frame built from the tag the call site passed BEFORE
//      2148i. That "before" stands in this file, not in `WIRE_TAG_OF_ALIAS`:
//      the untagged text wrote no tag, the circle file and the resume reply
//      wrote `file`. The Signal session is a stand-in with an identity cipher,
//      so the bytes the manager hands to it are visible; the ECDH path uses a
//      real AES key and is decrypted.
//
// Runs as:  npx tsx tests/wire-tags.smoke.mjs

import { readFileSync } from "node:fs";
import { ts, parse, findAll, lineOf } from "./harness/source-reader.mjs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const { OUTBOUND_P2P } = await import("../src/app/lib/outbound-p2p.ts");
const { wireAppType } = await import("../src/app/lib/wire-tags.ts");
const { DELIVERY_RULES } = await import("../src/app/lib/delivery-pipeline.ts");
const { packPlaintext, encodeFrame, COMPACT_WIRE_VERSION } = await import("../src/app/lib/wire-frame.ts");
const { decryptMessage } = await import("../src/app/lib/p2p-crypto.ts");
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

// ── Reading the source ──────────────────────────────────────────────────────

/** The source without comments; strings and template literals stay intact. */
function stripComments(src) {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i], n = src[i + 1];
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") {
      // Keep the newlines, so a reported line is the line in the file.
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) { if (src[i] === "\n") out += "\n"; i++; }
      i += 2; continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      const q = c; out += c; i++;
      while (i < src.length && src[i] !== q) { if (src[i] === "\\") { out += src[i++]; } out += src[i++]; }
      out += src[i++] ?? ""; continue;
    }
    out += c; i++;
  }
  return out;
}

/** The top-level arguments of the call whose `(` is at `open`. */
function argsAt(code, open) {
  const args = [];
  let depth = 0, start = open + 1, i = open;
  for (; i < code.length; i++) {
    const c = code[i];
    if (c === "'" || c === '"' || c === "`") { const q = c; i++; while (i < code.length && code[i] !== q) { if (code[i] === "\\") i++; i++; } continue; }
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") { depth--; if (depth === 0) { args.push(code.slice(start, i).trim()); break; } }
    else if (c === "," && depth === 1) { args.push(code.slice(start, i).trim()); start = i + 1; }
  }
  return args.filter((a) => a.length > 0);
}

function callsOf(code, name) {
  const re = new RegExp(`\\b${name}\\(`, "g");
  const out = [];
  for (let m; (m = re.exec(code)); ) {
    const before = code.slice(Math.max(0, m.index - 30), m.index);
    if (/(async|private)\s+$/.test(before)) continue; // the declaration itself
    out.push({ at: code.slice(0, m.index).split("\n").length, args: argsAt(code, m.index + name.length) });
  }
  return out;
}

const literal = (a) => { const m = /^'([^']*)'$|^"([^"]*)"$/.exec(a); return m ? (m[1] ?? m[2]) : null; };

const manager = stripComments(readFileSync(new URL("../src/app/lib/p2p-manager.ts", import.meta.url), "utf8"));
const keys = new Set(Object.keys(OUTBOUND_P2P));

/**
 * The two parameters that forward a key instead of naming one, and why each is
 * allowed: the primitive handing its key to the text format, and the chunk
 * helper whose callers name the key (checked in 1b).
 */
const FORWARDING = new Map([
  ["tag", "encryptForConn hands its key to encryptForRelay"],
  ["key", "streamFileChunks — its callers name the key"],
]);

// ── 1: every call site names a key ─────────────────────────────────────────
const used = new Set();
{
  const calls = [...callsOf(manager, "this.encryptForConn"), ...callsOf(manager, "this.encryptForRelay")];
  warnPoint(calls.length >= 70, `anchor: the primitive is called at least 70 times (${calls.length}) — otherwise the reading is broken, not the code`);
  for (const c of calls) {
    const k = c.args[2];
    if (k === undefined) { warnPoint(false, `line ${c.at}: a call without a key`); continue; }
    const lit = literal(k);
    if (lit !== null) {
      if (!keys.has(lit)) warnPoint(false, `line ${c.at}: the key „${lit}" has no row in OUTBOUND_P2P`);
      used.add(lit);
    } else if (!FORWARDING.has(k)) {
      warnPoint(false, `line ${c.at}: the key is „${k}" — neither a literal nor a named forwarding parameter`);
    }
  }
  warnPoint(calls.every((c) => c.args[2] !== undefined && (keys.has(literal(c.args[2]) ?? "") || FORWARDING.has(c.args[2]))),
     "every call of encryptForConn/encryptForRelay names a key with a row, or forwards one");

  // 1b: the chunk helper — its callers name the key.
  const chunks = callsOf(manager, "this.streamFileChunks");
  warnPoint(chunks.length === 2, `anchor: the chunk helper has its two callers (${chunks.length})`);
  for (const c of chunks) {
    const lit = literal(c.args[4] ?? "");
    warnPoint(lit !== null && keys.has(lit), `line ${c.at}: the chunk helper is called with a key that has a row (${c.args[4]})`);
    if (lit) used.add(lit);
  }
  warnPoint(used.has("untagged:message") && used.has("untagged:group-message") && used.has("file:group") && used.has("file:resume"),
     "anchor: the four aliases are found at their call sites");
}

// ── 1c: inside the manager, every channel send sends a sealed frame ────────
//
// The lint bolt (2148j) keeps `….channel.send(` out of every other module;
// inside `p2p-manager.ts` it cannot tell a sealed frame from a raw one. Here:
// the argument of every data-channel send is the primitive's result — inline,
// or a variable assigned from it in the same function. A raw send would go
// past the wire-tag table without a row.
//
// 2373: read through the TypeScript parser, not a regex. The regex knew only
// `….channel.send(` and `ch!.send(`, so `(c.channel as any)["send"](payload)`
// passed. Now EVERY call of a `send` member (dotted or bracketed, through any
// cast or parenthesis) on anything but the manager itself counts, and its
// argument must be `await this.encryptForConn/Relay(…)` itself, or an
// identifier whose every initialised binding and assignment in the enclosing
// function is exactly that (a `raw || await …` does not count; a bare
// `let sealed: string;` is no write).
{
  const sf = parse("src/app/lib/p2p-manager.ts");
  const peel = (e) => { while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e) || ts.isSatisfiesExpression?.(e))) e = e.expression; return e; };
  const sendMember = (e) => {
    e = peel(e);
    if (ts.isPropertyAccessExpression(e) && e.name.text === "send") return e;
    if (ts.isElementAccessExpression(e) && ts.isStringLiteralLike(peel(e.argumentExpression)) && peel(e.argumentExpression).text === "send") return e;
    return null;
  };
  const isSeal = (e) => {
    e = peel(e);
    if (!e || !ts.isAwaitExpression(e)) return false;
    const call = peel(e.expression);
    if (!ts.isCallExpression(call)) return false;
    const callee = peel(call.expression);
    return ts.isPropertyAccessExpression(callee) && callee.expression.kind === ts.SyntaxKind.ThisKeyword
      && /^encryptFor(Conn|Relay)$/.test(callee.name.text);
  };
  const enclosingFn = (n) => { let p = n.parent; while (p && !(ts.isFunctionLike(p) && p.body)) p = p.parent; return p; };
  const sends = findAll(sf, (n) => ts.isCallExpression(n) && !!sendMember(n.expression)
    && peel(sendMember(n.expression).expression).kind !== ts.SyntaxKind.ThisKeyword);
  const raw = [];
  for (const s of sends) {
    const arg = s.arguments[0];
    if (arg && isSeal(arg)) continue;
    const id = arg && peel(arg);
    let sealed = false;
    if (id && ts.isIdentifier(id)) {
      const fn = enclosingFn(s);
      const writes = fn ? findAll(fn, (n) =>
        (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === id.text && !!n.initializer)
        || (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(peel(n.left)) && peel(n.left).text === id.text)) : [];
      sealed = writes.length > 0 && writes.every((w) => isSeal(ts.isVariableDeclaration(w) ? w.initializer : w.right));
    }
    if (!sealed) raw.push(`line ${lineOf(s)}: ${s.getText(sf).replace(/\s+/g, " ").slice(0, 90)}`);
  }
  warnPoint(sends.length >= 70, `anchor: the manager's data-channel sends are found (${sends.length})`);
  warnPoint(raw.length === 0, `every data-channel send in the manager sends a frame sealed by the primitive (${raw.join(" | ") || "no raw send"})`);
}

// ── 2: table, union and call sites are the same set ────────────────────────
{
  const src = stripComments(readFileSync(new URL("../src/app/lib/wire-tags.ts", import.meta.url), "utf8"));
  const union = /export type WireTag\s*=([^;]*);/.exec(src)?.[1] ?? "";
  const tags = [...union.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const aliasBlock = /WIRE_TAG_OF_ALIAS\s*=\s*\{([^}]*)\}/.exec(src)?.[1] ?? "";
  const aliases = [...aliasBlock.matchAll(/"([^"]+)"\s*:/g)].map((m) => m[1]);
  warnPoint(tags.length >= 60 && aliases.length === 4, `anchor: the union has its tags (${tags.length}) and the four aliases (${aliases.length})`);
  const missing = tags.filter((t) => !keys.has(t));
  warnPoint(missing.length === 0, `every tag of the union has a row (${missing.join(", ") || "none missing"})`);
  const stray = [...keys].filter((k) => !tags.includes(k) && !aliases.includes(k));
  warnPoint(stray.length === 0, `every row is a tag or an alias (${stray.join(", ") || "none stray"})`);
  const dead = [...keys].filter((k) => !used.has(k));
  warnPoint(dead.length === 0, `every row is used by a call site (${dead.join(", ") || "none unused"})`);
}

// ── 3: every row answers both questions ────────────────────────────────────
{
  const OPEN = new Set(["2150"]);
  for (const [k, r] of Object.entries(OUTBOUND_P2P)) {
    let fine = false;
    if ("row" in r) {
      const d = DELIVERY_RULES[r.row];
      fine = !!d && typeof d.offline?.then === "string" && typeof d.expiry?.ends === "string";
    } else if (r.waits === "never") {
      fine = typeof r.why === "string" && r.why.length > 30;
    } else if (r.waits === "own-queue") {
      const e = r.ends;
      const endFine = e?.ends === "not-found"
        ? OPEN.has(e.openAt) && e.why.length > 30
        : ["deadline", "nothing-waits", "event"].includes(e?.ends) && typeof e.why === "string";
      fine = r.queue.length > 0 && r.why.length > 10 && endFine;
    }
    if (!fine) ok(false, `${k}: the row does not answer both questions (${JSON.stringify(r).slice(0, 120)})`);
  }
  ok(Object.values(OUTBOUND_P2P).every((r) => "row" in r || r.waits === "never" || r.waits === "own-queue"),
     `all ${keys.size} rows are one of the three forms`);
  for (const k of ["call", "group_call_key"]) {
    ok(OUTBOUND_P2P[k]?.waits === "never", `${k}: the call path never waits, and says why — no Level-2 bolt there (2148h §2)`);
  }
}

// ── 4: nothing new on the wire ──────────────────────────────────────────────
{
  /** What the call site passed BEFORE 2148i — the wire contract. */
  const BEFORE = { "untagged:message": undefined, "untagged:group-message": undefined, "file:group": "file", "file:resume": "file" };
  const before = (k) => (k in BEFORE ? BEFORE[k] : k);

  const bin = (u8) => Array.from(u8, (b) => String.fromCharCode(b)).join("");
  const fromBin = (s) => Uint8Array.from(s, (ch) => ch.charCodeAt(0));
  const identityCipher = { cipher: { encrypt: async (buf) => ({ type: 1, body: bin(new Uint8Array(buf)) }) } };
  const sessionKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);

  const m = new P2PManager();
  const text = JSON.stringify({ _t: "probe", data: "SGVsbG8gV29ybGQhIFRoaXMgaXMgYmFzZTY0IGRhdGEgZm9yIHRoZSBwcm9iZQ==", ü: "ä" });
  let compactSame = 0, signalSame = 0, ecdhSame = 0;
  for (const k of keys) {
    const old = before(k);
    ok(wireAppType(k) === old, `${k}: writes „${old ?? "(no tag)"}" as before`);

    const compact = await m.encryptForConn({ signalSession: identityCipher, peerCompactWire: COMPACT_WIRE_VERSION }, text, k);
    const expected = encodeFrame(1, packPlaintext(text, old));
    if (compact instanceof Uint8Array && compact.length === expected.length && compact.every((b, i) => b === expected[i])) compactSame++;
    else ok(false, `${k}: the compact frame differs from the one built with „${old ?? "(no tag)"}"`);

    const legacy = JSON.parse(await m.encryptForConn({ signalSession: identityCipher, peerCompactWire: 0 }, text, k));
    const inner = new TextDecoder().decode(fromBin(legacy.body));
    const want = old ? JSON.stringify({ _st: old, _sp: text }) : text;
    if (legacy.t === "sig" && inner === want) signalSame++;
    else ok(false, `${k}: the legacy Signal text differs (${inner.slice(0, 60)})`);

    const ecdh = JSON.parse(await m.encryptForConn({ sessionKey }, text, k));
    const fields = Object.keys(ecdh).sort().join(",");
    const plain = await decryptMessage(sessionKey, ecdh.ct);
    if (plain === text && (old ? fields === "ct,t" && ecdh.t === old : fields === "ct")) ecdhSame++;
    else ok(false, `${k}: the legacy ECDH text differs (${fields}, t=${ecdh.t})`);
  }
  ok(compactSame === keys.size, `compact frame byte-identical to the old tag, for all ${keys.size} keys (${compactSame})`);
  ok(signalSame === keys.size, `legacy Signal text identical, for all ${keys.size} keys (${signalSame})`);
  ok(ecdhSame === keys.size, `legacy ECDH text identical and decryptable, for all ${keys.size} keys (${ecdhSame})`);
  // Counter-check: the comparison can see a difference at all.
  const wrong = await m.encryptForConn({ signalSession: identityCipher, peerCompactWire: COMPACT_WIRE_VERSION }, text, "file:group");
  const other = encodeFrame(1, packPlaintext(text, undefined));
  ok(!(wrong.length === other.length && wrong.every((b, i) => b === other[i])),
     "counter-check: a frame with the tag and one without are told apart");
}

if (failed) {
  console.error(`\n${failed} Fehler`);
  process.exit(1);
}
console.log("\nAlle Pruefungen gruen");
