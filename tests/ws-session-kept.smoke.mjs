// Smoke-Test 4117 — a phone woken while locked still proves its line.
//
// The keystore key signs only on an unlocked phone (3712). A push wakes a
// locked phone; before 4117 it could not make the session proof, the server
// refused every room join, and a contact on a single phone got nothing (photos
// in a group never reached Mia). Now the last session proof is kept with its
// non-extractable session key (`ownership-proof.ts`), and a failed signature
// falls back to it — still bound fresh to the line's nonce.
//
//   1. A software identity signs: the proof is kept (IndexedDB `aregoland-ws-session`).
//   2. The same identity on a "locked" keystore key (the signature fails) gets
//      the kept proof — same session signature, binding over the NEW nonce,
//      verifiable with the kept session key.
//   3. A second join of the same wave takes the kept proof without asking the key again.
//   4. A kept proof older than the server takes (7 days) → no proof.
//   5. A kept proof of another key → no proof.
//   6. 3536v (diagnose #159): each failed signature says in the connection
//      probe why, and what the kept path found — used, too old, another key,
//      or none kept.
//
// Run:  npx tsx tests/ws-session-kept.smoke.mjs
let failed = 0;
const ok = (label, cond, extra) => {
  console.log((cond ? "✓ " : "✗ ") + label + (cond || extra === undefined ? "" : `  (${JSON.stringify(extra)})`));
  if (!cond) failed++;
};

// IndexedDB with one keyPath store per database; values kept by reference (a CryptoKey stays one).
const dbs = new Map();
globalThis.indexedDB = {
  open(name) {
    const req = {};
    queueMicrotask(() => {
      const fresh = !dbs.has(name);
      if (fresh) dbs.set(name, new Map());
      const stores = dbs.get(name);
      const storeOf = (s) => {
        const def = stores.get(s);
        const r = (fn) => { const q = {}; queueMicrotask(() => { try { q.result = fn(); q.onsuccess?.(); } catch (e) { q.error = e; q.onerror?.(); } }); return q; };
        return {
          put: (v) => r(() => { def.rows.set(v[def.keyPath], { ...v }); }),
          get: (k) => r(() => (def.rows.has(k) ? { ...def.rows.get(k) } : undefined)),
        };
      };
      req.result = {
        objectStoreNames: { contains: (s) => stores.has(s) },
        createObjectStore: (s, opts) => { stores.set(s, { keyPath: opts?.keyPath, rows: new Map() }); },
        transaction: () => {
          const tx = { objectStore: storeOf };
          setTimeout(() => tx.oncomplete?.(), 5);
          return tx;
        },
        close() {},
      };
      if (fresh) req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

// A line that answers `auth_challenge_request` with its nonce.
globalThis.WebSocket = class { static OPEN = 1; };
let nonceCount = 0;
function line() {
  const listeners = new Map();
  const nonce = `nonce-${++nonceCount}`;
  return {
    nonce,
    readyState: 1,
    addEventListener: (t, f) => listeners.set(t, f),
    removeEventListener: (t) => listeners.delete(t),
    send(data) {
      if (JSON.parse(data).type === "auth_challenge_request") {
        queueMicrotask(() => listeners.get("message")?.({ data: JSON.stringify({ type: "auth_challenge", nonce }) }));
      }
    },
  };
}

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const diag = await import("../src/app/lib/diagnostics.ts");
diag.setProbeEnabled("connection", true);
const { getLineProof, resetOwnershipProof } = await import("../src/app/auth/ownership-proof.ts");
const { subtle } = globalThis.crypto;

const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKeyJwk = await subtle.exportKey("jwk", pair.publicKey);
const privateKeyJwk = await subtle.exportKey("jwk", pair.privateKey);
const deviceId = "AC-4117-0000-0000-0000-0000-0001";
const software = { deviceId, displayName: "Mia", publicKeyJwk, privateKeyJwk, keyType: "jwk" };
// The same identity whose key cannot sign now (a locked phone: no native bridge here, the signature throws).
const locked = { deviceId, displayName: "Mia", publicKeyJwk, keyType: "android-keystore", keystoreAlias: "aregoland-test" };

async function bindingHolds(proof, nonce) {
  const key = await subtle.importKey("jwk", { ...proof.session_jwk, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  const raw = Uint8Array.from(atob(proof.binding), (c) => c.charCodeAt(0));
  return subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, raw,
    new TextEncoder().encode(`aregoland/ws-bind/v1|${deviceId}|${nonce}|join|`));
}
const settle = () => new Promise((r) => setTimeout(r, 30));

// 1
const l1 = line();
const first = await getLineProof(l1, software, "join");
await settle();
ok("1 a software identity signs a proof", !!first && first.auth_v === 3, first);
ok("1 the proof is kept", dbs.get("aregoland-ws-session")?.get("proofs")?.rows.get(deviceId)?.signature === first?.signature);

// 2
resetOwnershipProof();
const l2 = line();
const second = await getLineProof(l2, locked, "join");
ok("2 a locked key still proves with the kept proof", !!second, second);
ok("2 same session signature as the kept one", second?.signature === first?.signature && second?.timestamp === first?.timestamp);
ok("2 the binding is over the NEW line's nonce", !!second && (await bindingHolds(second, l2.nonce)) && !(await bindingHolds(second, l1.nonce)));

// 3
const l3 = line();
const third = await getLineProof(l3, locked, "join");
ok("3 the rest of the wave takes the kept proof", third?.signature === first?.signature && (await bindingHolds(third, l3.nonce)));

// 4
const row = dbs.get("aregoland-ws-session").get("proofs").rows.get(deviceId);
const keptTs = row.timestamp;
row.timestamp = String(Date.now() - 7 * 24 * 60 * 60 * 1000 - 60_000);
resetOwnershipProof();
ok("4 a kept proof past seven days → no proof", (await getLineProof(line(), locked, "join")) === null);
row.timestamp = keptTs;

// 5
const other = await subtle.exportKey("jwk", (await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])).publicKey);
resetOwnershipProof();
ok("5 a kept proof of another key → no proof", (await getLineProof(line(), { ...locked, publicKeyJwk: other }, "join")) === null);
resetOwnershipProof();
ok("5 the right key again → the kept proof", !!(await getLineProof(line(), locked, "join")));

// 6
resetOwnershipProof();
dbs.get("aregoland-ws-session").get("proofs").rows.delete(deviceId);
ok("6 nothing kept → no proof", (await getLineProof(line(), locked, "join")) === null);
const text = diag.getProbeText("connection", "smoke");
ok("6 the failed signature names its error", /Unterschrift nicht möglich\s+fehler=Error/.test(text), text.slice(-600));
ok("6 a used kept proof says so with its age", /Nachweis aus der Ablage\s+benutzt alter=\d+ min/.test(text));
ok("6 a kept proof too old says so", /Nachweis aus der Ablage\s+abgelegt, zu alt alter=\d+ h/.test(text));
ok("6 a kept proof of another key says so", /Nachweis aus der Ablage\s+abgelegt für einen anderen Schlüssel/.test(text));
ok("6 none kept says so", /Nachweis aus der Ablage\s+keiner abgelegt/.test(text));

console.log(failed ? `\n${failed} FAILED` : "\nALL PASS");
process.exit(failed ? 1 : 0);
