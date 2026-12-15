// 3395g — THE DEV STUB FOR THE SUPPORT INTAKE.
//
// dev has no SUPPORT_INTAKE_TOKEN on purpose (Vision 1B.2D.3A The servers: a check run
// must never put a test message in front of Aras), so every send path answered
// 503 `support_not_configured` there and „Melden“ / the support window could
// not be checked past their send button. On dev the server now talks to this
// stand-in instead of Forgejo: it answers the five calls the intake makes
// (create an issue, upload a file, read an issue, comment, close) the way
// Forgejo does, keeps nothing but each issue's `Ticket:` lines and its state in
// memory (gone with the process, at most STUB_ISSUES_MAX issues), and sends
// nothing anywhere — no issue exists, nobody reads it, and no answer ever
// comes back (CC's reply path is live only).
//
// 6387: a DIAGNOSTICS report (its title one of SUPPORT_DIAG_TITLES) is the
// one thing it keeps: handed to `keep` (server.js lays it in dev's table
// testgeraete_diagnosen, testgeraete.js), so a test device's „Diagnose jetzt
// senden“ lands in CC's readout under its AL-ID instead of saying „Gesendet“
// for a report nobody took. A `keep` that throws makes the create fail (500),
// and the app shows the send as failed.
//
// When it is on: only on `INSTANCE_ID=dev` without a token (off there with
// SUPPORT_INTAKE_STUB=0), and in a check run without INSTANCE_ID when
// SUPPORT_INTAKE_STUB=1. Never on live (`INSTANCE_ID=prod`) and never beside a
// real token — there is no default that could flip for live.

export const STUB_TOKEN = 'dev-stub';
export const STUB_ISSUES_MAX = 500;

/** Whether this process uses the stub instead of Forgejo. Pure. */
export function supportIntakeStubOn(env) {
  if (env.SUPPORT_INTAKE_TOKEN) return false;
  if (env.INSTANCE_ID === 'dev') return env.SUPPORT_INTAKE_STUB !== '0';
  if (!env.INSTANCE_ID && env.NODE_ENV === 'test') return env.SUPPORT_INTAKE_STUB === '1';
  return false;
}

/** A `fetch` that answers the intake's Forgejo calls from memory. */
export function createSupportIntakeStub({ log = () => {}, keep = null, keepTitles = [] } = {}) {
  const issues = new Map();
  let next = 1;
  let comments = 1;
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  return async (url, init = {}) => {
    const path = new URL(String(url)).pathname;
    const method = (init.method || 'GET').toUpperCase();
    const m = path.match(/\/api\/v1\/repos\/[^/]+\/[^/]+\/issues(?:\/(\d+))?(\/comments|\/assets)?$/);
    if (!m) return json(404, { message: 'stub: not a support intake call' });
    const nr = m[1] ? Number(m[1]) : null;
    if (nr === null) {
      if (method !== 'POST') return json(405, {});
      let title = '';
      let body = '';
      try { ({ title = '', body = '' } = JSON.parse(String(init.body ?? '{}'))); } catch {}
      const number = next++;
      if (keep && keepTitles.includes(String(title))) {
        let kept;
        try { kept = keep({ title: String(title), body: String(body) }); } catch (e) {
          log(`[support-stub] diagnostics report „${String(title).slice(0, 40)}“ not kept: ${String(e?.message || e).slice(0, 120)}`);
          return json(500, { message: 'stub: report not kept' });
        }
        log(`[support-stub] diagnostics report „${String(title).slice(0, 40)}“ kept as dev report ${kept} — read by CC`);
        return json(201, { number, state: 'open' });
      }
      issues.set(number, { tickets: String(body).split('\n').filter((l) => l.startsWith('Ticket: ')), state: 'open' });
      if (issues.size > STUB_ISSUES_MAX) issues.delete(issues.keys().next().value);
      log(`[support-stub] issue #${number} „${String(title).slice(0, 40)}“ taken — dev stub, sent nowhere`);
      return json(201, { number, state: 'open' });
    }
    const it = issues.get(nr);
    if (!it) return json(404, { message: 'stub: no such issue' });
    if (m[2] === '/assets') return method === 'POST' ? json(201, {}) : json(405, {});
    if (m[2] === '/comments') return method === 'POST' ? json(201, { id: comments++ }) : json(405, {});
    if (method === 'PATCH') { it.state = 'closed'; return json(201, { number: nr, state: it.state }); }
    if (method === 'GET') return json(200, { number: nr, state: it.state, body: it.tickets.join('\n') });
    return json(405, {});
  };
}
