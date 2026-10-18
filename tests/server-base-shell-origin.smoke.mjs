// 3406o — where the app talks to, per page origin.
//
// The WebKit shell (Linux, macOS) serves the bundle at `tauri://localhost`:
// hostname `localhost`, like a developer machine. Before 3406o the app took
// it for one, spoke to its own local bundle (`tauri://localhost/code`,
// `ws://localhost/ws-signal`) and never came online on Linux. The scheme
// decides, not the name.
//
// Mutant (tests/mutants/tests/server-base-shell-origin.smoke.mjs.patch): the
// `tauri:` rule is gone — the Linux shell goes red.
//
// Run:  npx tsx tests/server-base-shell-origin.smoke.mjs

let failed = 0;
const ok = (label, cond, extra) => {
  console.log((cond ? "✓ " : "✗ ") + label + (cond || extra === undefined ? "" : `  (${JSON.stringify(extra)})`));
  if (!cond) failed++;
};

globalThis.window = globalThis;
const at = (href, tauri) => {
  const u = new URL(href);
  globalThis.location = {
    href, protocol: u.protocol, hostname: u.hostname, host: u.host,
    // WHATWG gives a custom scheme the opaque origin "null".
    origin: u.origin,
  };
  if (tauri) globalThis.__TAURI_INTERNALS__ = {};
  else delete globalThis.__TAURI_INTERNALS__;
};

const sb = await import("../src/app/lib/server-base.ts");

console.log("\n— Linux/macOS shell (tauri://localhost)");
at("tauri://localhost/", true);
ok("counts as the embedded shell", sb.isEmbeddedShell() === true);
ok("WebSocket goes to the server", sb.wsUrl("/ws-signal") === "wss://app.aregoland.eu/ws-signal", sb.wsUrl("/ws-signal"));
ok("a relative call is bent to the server", sb.rewriteForBackend("/code") === "https://app.aregoland.eu/code", sb.rewriteForBackend("/code"));
ok("bundle assets stay local", sb.rewriteForBackend("/assets/x.js") === "/assets/x.js");

console.log("\n— Windows shell (http://tauri.localhost)");
at("http://tauri.localhost/", true);
ok("counts as the embedded shell", sb.isEmbeddedShell() === true);
ok("WebSocket goes to the server", sb.wsUrl("/ws-signal") === "wss://app.aregoland.eu/ws-signal");

console.log("\n— developer machine (tauri dev on http://localhost:5173)");
at("http://localhost:5173/", true);
ok("talks to its own origin", sb.isEmbeddedShell() === false && sb.wsUrl("/ws-signal") === "ws://localhost:5173/ws-signal");

console.log("\n— browser on dev");
at("https://dev.aregoland.eu/", false);
ok("talks to its own origin", sb.isEmbeddedShell() === false && sb.apiUrl("/code") === "https://dev.aregoland.eu/code");

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
