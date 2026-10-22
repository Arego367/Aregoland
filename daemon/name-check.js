// 3510fx — DOES THE NODE'S NAME POINT TO THIS MACHINE? (card 6.73)
//
// The installer asks for a name (video.example.org) before it asks Let's
// Encrypt for a certificate: a name that points elsewhere would only fail
// there, later and less plainly. The name points here when one of its
// addresses is an address of this machine — or, behind a router or on a
// floating address the machine does not carry itself, when a request to the name on
// port 80 comes back to a little listener this check opens for a moment
// with a random token.
//
// `node name-check.js <name>` prints one JSON line:
// `{ ok, ip, reason }` — `ip` the name's IPv4 address that reaches here (the
// video server announces it to the apps), `reason` when not ok:
// `unknown` (the name resolves to nothing) or `elsewhere` (it resolves, but
// not to here); then also `here`, this machine's own public addresses, for
// the installer to say which address the name should point to. With
// `--shell` one line for the installer to read: `OK <ip>` or
// `NO <reason> <here,…>`.

import { lookup } from 'node:dns/promises';
import { networkInterfaces } from 'node:os';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const isPrivateV4 = (a) => /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a);

export function machineAddresses(ifaces = networkInterfaces()) {
  const out = [];
  for (const list of Object.values(ifaces)) for (const i of list ?? []) if (!i.internal && i.family === 'IPv4') out.push(i.address);
  return out;
}

/** Ask the name over port 80 for a token only this machine knows. */
export async function selfFetch(name, { port = 80, timeoutMs = 5000 } = {}) {
  const token = randomBytes(16).toString('hex');
  const path = `/.well-known/aregoland-name-check/${token}`;
  const server = createServer((req, res) => { res.end(req.url === path ? token : ''); });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, resolve); });
  } catch { return false; }
  try {
    const r = await fetch(`http://${name}${path}`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    return (await r.text()) === token;
  } catch { return false; } finally { server.close(); }
}

export async function checkName(name, { resolve = (n) => lookup(n, { all: true, family: 4 }), addresses = machineAddresses, fetchBack = selfFetch } = {}) {
  let found = [];
  try { found = (await resolve(name)).map((r) => r.address); } catch { found = []; }
  const here = addresses();
  const publicHere = here.filter((a) => !isPrivateV4(a));
  if (!found.length) return { ok: false, reason: 'unknown', here: publicHere };
  const direct = found.find((a) => here.includes(a));
  if (direct) return { ok: true, ip: direct };
  // Behind a router or on a floating address: not on this machine — ask over it.
  if (await fetchBack(name)) return { ok: true, ip: found[0] };
  return { ok: false, reason: 'elsewhere', here: publicHere };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const name = String(process.argv[2] ?? '');
  const shell = process.argv.includes('--shell');
  checkName(name).then((r) => {
    console.log(shell ? (r.ok ? `OK ${r.ip}` : `NO ${r.reason} ${(r.here ?? []).join(',')}`.trim()) : JSON.stringify(r));
    process.exit(r.ok ? 0 : 1);
  });
}
