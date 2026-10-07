// Guard for the read path of the CI reporters: lesen() / read_json() in
// .forgejo/scripts/report-failure.py (tasks 2986m, 2986v; review 3006a).
//
// The report token is scoped to issues (no read:repository); the code repo is
// readable anonymously. So every read goes out WITHOUT the token first, and the
// token is tried only when the anonymous read is refused (401/403/404 — a repo
// that went private answers 404 anonymously). If the token is refused as well
// (401/403), the ANONYMOUS answer stands: delivery-check.py and
// worktree-foreign.py read an anonymous 404 on a commit as "does not exist",
// and a token 403 must not turn that into "unclear". Before 2986v the token's
// 403 replaced the 404, and every run wrote a 403 into the log.
//
// The real script is loaded by python3 and lesen()/read_json() are called
// against a stub HTTP server in this process, which records whether each
// request carried the token.
//
// Checks:
//   1. Anonymous 200: one request, no token sent, 200 returned.
//   2. Anonymous 403, token 200: second request carries the token, its 200 wins.
//   3. Anonymous 404, token 403: the anonymous 404 stays (the 2986v case).
//   4. Anonymous 404, token 401: the anonymous 404 stays.
//   5. Anonymous 401, token 403: the anonymous 401 stays.
//   6. Anonymous 404, token 404: the token's answer is taken (not a refusal).
//   7. Anonymous 403, no token configured: one request, 403 returned.
//   8. Anonymous 400: not a refusal, the token is never tried.
//   9. read_json(): anonymous 200 JSON parsed; refused both ways → None;
//      anonymous 403 + token 200 JSON parsed.
//
// Runs as:  node tests/report-failure-read-token.smoke.mjs

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../.forgejo/scripts/report-failure.py', import.meta.url));

let passed = 0;
let failed = 0;
function ok(cond, msg, extra = '') {
  if (cond) { passed++; console.log(`  ok   ${msg}`); }
  else { failed++; console.error(`  FAIL ${msg}${extra ? `\n       ${extra}` : ''}`); }
}

// ── Stub server: /<anonStatus>/<tokenStatus>/... ────────────────────────────
// The path says what to answer without and with the token; every request is
// recorded with whether it carried "Authorization: token …".
let seen = [];
const server = createServer((req, res) => {
  const [, anon, withToken] = new URL(req.url, 'http://127.0.0.1').pathname.split('/');
  const auth = req.headers.authorization || '';
  seen.push({ path: req.url, token: auth });
  const code = Number(auth ? withToken : anon);
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ who: auth ? 'token' : 'anon', code }));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

// Python side: load the script as a module, call one function, print JSON.
const PY = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("report_failure", sys.argv[1])
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
fn, url, token = sys.argv[2], sys.argv[3], sys.argv[4]
if fn == "lesen":
    s, body = m.lesen(url, token)
    out = {"status": s, "body": json.loads(body) if body else None}
else:
    out = {"json": m.read_json(url, token)}
print("RESULT " + json.dumps(out))
`;

async function call(fn, path, token) {
  seen = [];
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(https?|no)_proxy$/i.test(k)) delete env[k];
  const child = spawn('python3', ['-c', PY, SCRIPT, fn, `${BASE}${path}`, token], { env });
  let out = '';
  child.stdout.on('data', (b) => { out += b; });
  child.stderr.on('data', (b) => { out += b; });
  child.on('error', (e) => { out += `python3 not startable: ${e.message}`; });
  const code = await new Promise((r) => child.on('close', r));
  const line = out.split('\n').find((l) => l.startsWith('RESULT '));
  if (code !== 0 || !line) {
    failed++;
    console.error(`  FAIL ${fn} ${path}: python exited ${code}\n${out}`);
    return { result: {}, out, seen: [...seen] };
  }
  return { result: JSON.parse(line.slice(7)), out, seen: [...seen] };
}

const TOKEN = 'test-token';
const tokenSent = (s) => s.token === `token ${TOKEN}`;

try {
  console.log('1. anonymous read succeeds');
  {
    const r = await call('lesen', '/200/403/repos/o/r/git/commits/abc', TOKEN);
    ok(r.result.status === 200 && r.result.body?.who === 'anon', '1a anonymous 200 returned', JSON.stringify(r.result));
    ok(r.seen.length === 1 && !r.seen[0].token, '1b exactly one request, without the token', JSON.stringify(r.seen));
    ok(!/HTTP 403/.test(r.out), '1c no 403 in the log');
  }

  console.log('2. anonymous refused, token accepted');
  {
    const r = await call('lesen', '/403/200/x', TOKEN);
    ok(r.result.status === 200 && r.result.body?.who === 'token', '2a the token answer wins', JSON.stringify(r.result));
    ok(r.seen.length === 2 && !r.seen[0].token && tokenSent(r.seen[1]), '2b anonymous first, then with the token', JSON.stringify(r.seen));
    ok(/refused without token \(HTTP 403\)/.test(r.out), '2c the retry is named in the log');
  }

  console.log('3. anonymous 404, token 403 (2986v)');
  {
    const r = await call('lesen', '/404/403/repos/o/r/git/commits/gone', TOKEN);
    ok(r.result.status === 404, '3a the anonymous 404 stands', JSON.stringify(r.result));
    ok(r.result.body?.who === 'anon', '3b with the anonymous body', JSON.stringify(r.result));
    ok(r.seen.length === 2 && tokenSent(r.seen[1]), '3c the token was tried once', JSON.stringify(r.seen));
  }

  console.log('4. anonymous 404, token 401');
  {
    const r = await call('lesen', '/404/401/x', TOKEN);
    ok(r.result.status === 404 && r.result.body?.who === 'anon', '4a the anonymous 404 stands', JSON.stringify(r.result));
  }

  console.log('5. anonymous 401, token 403');
  {
    const r = await call('lesen', '/401/403/x', TOKEN);
    ok(r.result.status === 401 && r.result.body?.who === 'anon', '5a the anonymous 401 stands', JSON.stringify(r.result));
  }

  console.log('6. anonymous 404, token 404');
  {
    const r = await call('lesen', '/404/404/x', TOKEN);
    ok(r.result.status === 404 && r.result.body?.who === 'token', '6a a token 404 is an answer, taken', JSON.stringify(r.result));
  }

  console.log('7. no token configured');
  {
    const r = await call('lesen', '/403/200/x', '');
    ok(r.result.status === 403, '7a anonymous 403 returned', JSON.stringify(r.result));
    ok(r.seen.length === 1 && !r.seen[0].token, '7b no second request', JSON.stringify(r.seen));
  }

  console.log('8. anonymous 400 is no refusal');
  {
    const r = await call('lesen', '/400/200/x', TOKEN);
    ok(r.result.status === 400 && r.seen.length === 1, '8a the token is not tried', JSON.stringify({ ...r.result, seen: r.seen }));
  }

  console.log('9. read_json');
  {
    const a = await call('read_json', '/200/403/x', TOKEN);
    ok(a.result.json?.who === 'anon', '9a anonymous JSON parsed', JSON.stringify(a.result));
    const b = await call('read_json', '/404/403/x', TOKEN);
    ok(b.result.json === null, '9b refused both ways → None', JSON.stringify(b.result));
    const c = await call('read_json', '/403/200/x', TOKEN);
    ok(c.result.json?.who === 'token', '9c token JSON after an anonymous 403', JSON.stringify(c.result));
  }
} finally {
  server.close();
}

console.log(`\nreport-failure-read-token: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
