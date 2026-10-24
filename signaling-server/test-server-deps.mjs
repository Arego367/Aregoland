// Test helper: a smoke that STARTS server.js needs the server's own packages
// (better-sqlite3 above all) installed in signaling-server/node_modules.
//
// Without them the child dies at its first import, and the smoke reported
// whatever it was waiting for next (a port that never opened, a fetch that
// failed) — nothing that named the cause (3715d, a clean copy without the
// server's packages). This says it, and skips: a missing package is no verdict
// on the code. Where the server runs (dev, the build server) the packages are
// installed, so there the smoke runs in full.
//
// Smokes that `import Database from 'better-sqlite3'` themselves need no call:
// their import fails at once with the package's name in it.

import { createRequire } from 'node:module';

const require = createRequire(new URL('./server.js', import.meta.url));

/** Exits 0 with a SKIP line when server.js could not start for want of its packages. */
export function skipWithoutServerDeps(smokeName) {
  try {
    require.resolve('better-sqlite3');
  } catch {
    console.log(`SKIP ${smokeName}: better-sqlite3 is not installed in signaling-server/ — this smoke starts server.js.`);
    console.log('     Install the server\'s packages first: (cd signaling-server && npm ci)');
    process.exit(0);
  }
}
