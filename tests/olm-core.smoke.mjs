// Smoke test: the 1:1 core on vodozemac as WebAssembly (3534c).
//
// Loads the module the web app ships (src/app/lib/core/wasm/, committed — the
// gate builds without Rust) and drives it like two devices would:
//
//   * Bob publishes a fallback key, Alice opens a session on it; the first
//     message is a pre-key message (type 0) that names Alice's identity key,
//     Bob opens the session from it and reads the text. Then both directions
//     with normal messages (type 1).
//   * A pre-key message opened with another identity key than the learned one
//     is refused — the sender binding of space sync depends on it.
//   * Account and session pickles round-trip under their 32-byte key; another
//     key, or a key of the wrong length, is refused (the stored state is only
//     as safe as that key).
//   * A message with one flipped byte is refused; an Ed25519 signature holds
//     only for its own text and key.
//   * `scripts/check-core-wasm.mjs` (run by `pnpm build`) passes the committed
//     copy and names a .wasm with one changed byte.
//
// That the committed copy is exactly what core/ builds is the other half:
// `scripts/core-wasm.sh --check`, seat build kind `wasm`.
//
// Runs as:  npx tsx tests/olm-core.smoke.mjs
// Mutant:   tests/mutants/tests/olm-core.smoke.mjs.patch (manifest check blind)

import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WASM_DIR = path.join(ROOT, 'src/app/lib/core/wasm');

const glue = await import(path.join(WASM_DIR, 'aregoland_core.js'));
glue.initSync({ module: readFileSync(path.join(WASM_DIR, 'aregoland_core_bg.wasm')) });
const { OlmAccount, OlmSession, preKeyIdentityKey, verifyEd25519 } = glue;
const { checkCoreWasm } = await import(path.join(ROOT, 'scripts/check-core-wasm.mjs'));

let cases = 0;
let red = 0;
function holds(name, ok, got) {
  cases++;
  if (ok) return;
  red++;
  console.log(`RED  ${name}: ${typeof got === 'string' ? got : JSON.stringify(got)}`);
}
function throws(fn) {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}
const enc = (s) => new TextEncoder().encode(s);
const dec = (b) => new TextDecoder().decode(b);
const KEY = new Uint8Array(32).fill(7);

// ── a session, both directions ──
const alice = new OlmAccount();
const bob = new OlmAccount();
const bobFallback = bob.generateFallbackKey();
holds('fallback key present', typeof bobFallback === 'string' && bob.fallbackKey() === bobFallback, bob.fallbackKey());

const a = alice.createOutboundSession(bob.curve25519Key(), bobFallback);
const first = a.encrypt(enc('Hallo Bob'));
holds('first message is a pre-key message', first.messageType === 0, first.messageType);
holds('pre-key message names the sender', preKeyIdentityKey(first.body) === alice.curve25519Key(), preKeyIdentityKey(first.body));

const inbound = bob.createInboundSession(alice.curve25519Key(), first.body);
holds('Bob reads the first message', dec(inbound.plaintext) === 'Hallo Bob', dec(inbound.plaintext));
const b = inbound.takeSession();
holds('session taken once', b && inbound.takeSession() === undefined, 'second take');
holds('pre-key message matches its session', b.matchesPreKey(first.body), false);
holds('same session id both sides', a.sessionId() === b.sessionId(), [a.sessionId(), b.sessionId()]);

const reply = b.encrypt(enc('Hallo Alice'));
holds('reply is a normal message', reply.messageType === 1, reply.messageType);
holds('Alice reads the reply', dec(a.decrypt(reply.messageType, reply.body)) === 'Hallo Alice', 'reply');
const next = a.encrypt(enc('weiter'));
holds('later messages are normal', next.messageType === 1, next.messageType);
holds('Bob reads the next one', dec(b.decrypt(next.messageType, next.body)) === 'weiter', 'next');

// ── identity binding ──
const mallory = new OlmAccount();
const carol = new OlmAccount();
const carolFallback = carol.generateFallbackKey();
const fromAlice = alice.createOutboundSession(carol.curve25519Key(), carolFallback).encrypt(enc('x'));
holds('pre-key message with another identity refused', throws(() => carol.createInboundSession(mallory.curve25519Key(), fromAlice.body)), 'accepted');

// ── tamper ──
// (`.body` hands out a fresh copy on every read — flip a held one.)
const tampered = a.encrypt(enc('echt'));
const tamperedBody = tampered.body;
tamperedBody[tamperedBody.length - 1] ^= 1;
holds('flipped byte refused', throws(() => b.decrypt(tampered.messageType, tamperedBody)), 'decrypted');

// ── pickles ──
const ap = alice.pickle(KEY);
holds('account pickle round trip', OlmAccount.fromPickle(ap, KEY).curve25519Key() === alice.curve25519Key(), 'other key');
holds('account pickle wrong key refused', throws(() => OlmAccount.fromPickle(ap, new Uint8Array(32).fill(8))), 'opened');
holds('pickle key of 31 bytes refused', throws(() => alice.pickle(new Uint8Array(31))), 'pickled');
const bp = b.pickle(KEY);
const b2 = OlmSession.fromPickle(bp, KEY);
const after = a.encrypt(enc('nach dem Laden'));
holds('session pickle keeps the ratchet', dec(b2.decrypt(after.messageType, after.body)) === 'nach dem Laden', 'after load');
holds('session pickle wrong key refused', throws(() => OlmSession.fromPickle(bp, new Uint8Array(32))), 'opened');

// ── signatures ──
const sig = alice.sign(enc('bundle'));
holds('signature holds', verifyEd25519(alice.ed25519Key(), enc('bundle'), sig), false);
holds('signature on other text fails', !verifyEd25519(alice.ed25519Key(), enc('bundle!'), sig), true);
holds('signature under other key fails', !verifyEd25519(bob.ed25519Key(), enc('bundle'), sig), true);
holds('garbage key fails, no throw', verifyEd25519('nope', enc('bundle'), sig) === false, true);

// ── the build's manifest check ──
holds('committed copy matches its manifest', checkCoreWasm().length === 0, checkCoreWasm());
const scratch = mkdtempSync(path.join(tmpdir(), 'olm-core-'));
try {
  for (const f of readdirSync(WASM_DIR)) copyFileSync(path.join(WASM_DIR, f), path.join(scratch, f));
  const w = path.join(scratch, 'aregoland_core_bg.wasm');
  const bytes = readFileSync(w);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(w, bytes);
  const findings = checkCoreWasm(scratch);
  holds('changed .wasm named by the manifest check', findings.some((f) => f.startsWith('aregoland_core_bg.wasm:')), findings);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

console.log(red ? `${red}/${cases} red` : `${cases}/${cases} green`);
process.exit(red ? 1 : 0);
