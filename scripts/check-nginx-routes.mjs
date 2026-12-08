// Build check 6068 — every server route is reachable through nginx.
//
// The app server's nginx passes the API on only where
// deploy/nginx/snippets/aregoland-api-locations.conf has a `location` for it;
// everything else falls into `location /` and answers 404 before signaling
// ever sees it. POST /recovery-copy/requests (5356bf) was added to the server
// without a location: every app start logged a 404 (diagnose reports
// #372-#377, task 6068), and /recovery-copy/request|fetch|cancel,
// /space-founder-continue and /space-member-continue/verify were dead the
// same way.
//
// Checked: every literal path the dispatcher in signaling-server/server.js
// matches (`req.url === '/x'`, `req.url.startsWith('/x')`, `pathname === …`,
// and the leading literal of `/^\/x\/…/.test(req.url)`) is taken by some
// location of the snippet (`=` exact, prefix, `^~` prefix, `~`/`~*` regex).
//
// A route that must stay unreachable from outside goes into INTERNAL below,
// with the reason.
//
// CROSS-CHECKED: removing `location /recovery-copy/` from the snippet turns
// this red with the four /recovery-copy/* routes.
//
// Run: node scripts/check-nginx-routes.mjs

import { readFileSync } from "node:fs";
import { join } from "node:path";

const repo = new URL("..", import.meta.url).pathname;
const server = readFileSync(join(repo, "signaling-server/server.js"), "utf8");
const conf = readFileSync(join(repo, "deploy/nginx/snippets/aregoland-api-locations.conf"), "utf8");

/** Routes the server knows that are on purpose not passed on by nginx. */
const INTERNAL = new Map([
  // (none today)
]);

const routes = new Set();
const literal = /(?:req\.url|pathname|urlPath|reqPath|path|url)\s*(?:===|\.startsWith\()\s*'(\/[A-Za-z0-9_./-]*)'/g;
for (const m of server.matchAll(literal)) routes.add(m[1]);
const regexRoute = /\/\^((?:\\\/[A-Za-z0-9_-]+)+)[^/\n]*\/\.test\((?:req\.url|pathname)\)/g;
for (const m of server.matchAll(regexRoute)) routes.add(m[1].replace(/\\\//g, "/"));
routes.delete("/");

const locations = [...conf.matchAll(/^\s*location\s+(=|\^~|~\*|~)?\s*("[^"]+"|\S+)\s*\{/gm)].map((m) => ({
  mod: m[1] || "",
  path: m[2].replace(/^"|"$/g, ""),
}));
if (locations.length < 20) {
  console.error(`check-nginx-routes: only ${locations.length} locations read from the snippet — the parser is broken`);
  process.exit(1);
}
if (routes.size < 50) {
  console.error(`check-nginx-routes: only ${routes.size} routes read from server.js — the parser is broken`);
  process.exit(1);
}

function taken(route) {
  return locations.some(({ mod, path }) => {
    if (mod === "=") return route === path;
    if (mod === "~" || mod === "~*") return new RegExp(path, mod === "~*" ? "i" : "").test(route);
    return route.startsWith(path);
  });
}

const missing = [...routes].filter((r) => !INTERNAL.has(r) && !taken(r)).sort();
if (missing.length) {
  console.error("check-nginx-routes: these server routes have no nginx location and answer 404 from outside:");
  for (const r of missing) console.error(`  ${r}`);
  console.error("Add a location in deploy/nginx/snippets/aregoland-api-locations.conf (or list it in INTERNAL with the reason).");
  process.exit(1);
}
console.log(`check-nginx-routes: ${routes.size} server routes, all reachable through nginx`);
