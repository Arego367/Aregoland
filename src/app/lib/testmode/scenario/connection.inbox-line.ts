import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getSessionToken, SESSION_TOKEN_REFUSED_EVENT, setSessionToken, waitForSessionToken } from '@/app/auth/session-token';
import { getProbeText, isProbeEnabled, probeMark, setProbeEnabled } from '@/app/lib/diagnostics';

/**
 * 2955iu (cards 4.121, 0.74): the own account is proven, and only on its own
 * line. The app's inbox line stands proven (`auth_v 3`). On two further lines
 * of this device, the proof made for the first does not count on the second;
 * the second's own proof, sent as a second `auth` on the same line, does
 * (4.121: a further `auth` replaces what the line carried). The account's
 * truth comes with the owner's proof (`/whoami` POST: the AL-ID), the bare
 * question without proof gets only the id back (0.74). The probe lines are
 * closed at the end; the inbox line stays as it is — the server keeps a
 * device's identity while one proven line of it is open.
 */
/**
 * 5346h (card 4.19): the inbox line heals itself. The line is open and the
 * server answers its liveness ping; then the page stops hearing it (every
 * frame held back, as a zombie TCP socket that stays OPEN delivers nothing),
 * and the watchdog — ping every 15 s, no answer in 10 s — must replace it by
 * itself, without the page going to the background, and say so in the `sync`
 * probe. The frames held back meanwhile are handed on afterwards, so nothing
 * a partner sent in that window is lost.
 */
const INBOX_LINE_HEAL_MS = 40_000;

/**
 * 6322: another cause (the line closed, a relogin, the window shown) may
 * replace the held line before the watchdog does — then the watchdog was not
 * tested at all. Each replacement names itself in the `sync` probe (`why=`);
 * one held line replaced by a foreign cause is held once more on the fresh one.
 */
const INBOX_LINE_TRIES = 2;

/**
 * 6729: the app logs in again for a spent token at most once in five minutes
 * (`TOKEN_RELOGIN_GAP_MS`, use-inbox-listener.ts). A run inside that gap would
 * leave the device without a token, so the step is passed over then.
 */
const TOKEN_RELOGIN_QUIET_MS = 5 * 60_000 + 5_000;

let lastTokenDropAt = 0;

if (typeof window !== 'undefined') window.addEventListener(SESSION_TOKEN_REFUSED_EVENT, () => { lastTokenDropAt = Date.now(); });

export default scenarioOf({
  id: 'connection.inbox-line',
  texts: {
    title: 'Eingangs-Leitung erholt sich selbst',
    steps: {
      open: 'Eingangs-Leitung offen',
      pong: 'Server antwortet auf das Lebenszeichen',
      dead: 'Stumme Leitung wird ersetzt',
      back: 'Neue Leitung offen',
      said: 'Diagnose sagt das Ersetzen',
      shut: 'Still geschlossene Leitung wird ersetzt',
      ended: 'Abgelaufene Anmeldung wird erneuert',
    },
  },
  timeoutMs: 15_000 + 10_000 + (INBOX_LINE_TRIES + 1) * INBOX_LINE_HEAL_MS + 10_000 + 60_000,
  async run(ctx) {
    const line = () => (window as unknown as { __aregolandWs?: WebSocket | null }).__aregolandWs ?? null;
    const waitOpen = async (ms: number, not?: WebSocket) => {
      const until = Date.now() + ms;
      while (Date.now() < until && !ctx.signal.aborted) {
        const ws = line();
        if (ws && ws !== not && ws.readyState === WebSocket.OPEN) return ws;
        await new Promise((r) => setTimeout(r, 250));
      }
      return null;
    };
    const ws = await ctx.step('open', async () => {
      const open = await waitOpen(15_000);
      if (!open) throw new Error(`die Eingangs-Leitung ist nicht offen (Zustand ${line()?.readyState ?? 'keine Leitung'})`);
      return open;
    });
    await ctx.step('pong', async () => {
      const got = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => { ws.removeEventListener('message', on); resolve(false); }, 10_000);
        const on = (e: MessageEvent) => {
          if (typeof e.data !== 'string' || !e.data.includes('"pong"')) return;
          clearTimeout(timer); ws.removeEventListener('message', on); resolve(true);
        };
        ws.addEventListener('message', on);
        try { ws.send(JSON.stringify({ type: 'ping' })); } catch { clearTimeout(timer); resolve(false); }
      });
      if (!got) throw new Error('der Server hat auf das Lebenszeichen der Eingangs-Leitung nicht geantwortet (10 s gewartet)');
    });
    const probeWasOn = isProbeEnabled('sync');
    const since = probeMark();
    if (!probeWasOn) setProbeEnabled('sync', true);
    try {
      const holdOnce = async (cur: WebSocket) => {
        const hear = cur.onmessage;
        const held: MessageEvent[] = [];
        cur.onmessage = (e) => { held.push(e); };
        try {
          const next = await waitOpen(INBOX_LINE_HEAL_MS, cur);
          if (!next) throw new Error(`die stumme Eingangs-Leitung wurde nicht ersetzt (${INBOX_LINE_HEAL_MS / 1000} s gewartet)`);
          return next;
        } finally {
          // The watchdog detached the old socket's handlers; a line that stayed
          // gets its own back. Either way the held frames are handed on.
          if (line() === cur) cur.onmessage = hear;
          for (const e of held) { try { hear?.call(cur, e); } catch { /* one frame */ } }
        }
      };
      const fresh = await ctx.step('dead', async () => {
        let cur = ws;
        for (let i = 1; ; i++) {
          const from = probeMark();
          cur = await holdOnce(cur);
          const text = getProbeText('sync', 'sync', from);
          if (text.includes('why=watchdog') || i >= INBOX_LINE_TRIES) return cur;
          // Replaced by another cause first: the watchdog's turn comes on the fresh line.
          if (!(await waitOpen(5_000))) return cur;
          cur = line()!;
        }
      });
      await ctx.step('back', async () => {
        if (fresh.readyState !== WebSocket.OPEN) throw new Error('die neue Eingangs-Leitung ist nicht offen');
      });
      await ctx.step('said', async () => {
        const text = getProbeText('sync', 'sync', since);
        if (!text.includes('inbox line dead, reconnect')) {
          const seen = text.split('\n').filter((l) => l.includes('inbox line')).map((l) => l.trim()).slice(-4).join(' | ');
          throw new Error(`die Diagnose „sync" sagt das Ersetzen der Leitung nicht${seen ? ` (ersetzt stattdessen: ${seen})` : ' (keine Zeile über die Leitung)'}`);
        }
      });
      // 6674: WebKit left elternteil's line CLOSED without its close event —
      // nothing reopened it for 15 h. Here the line is closed with its close
      // handler taken off (the event reaches nobody); the beat must replace it.
      await ctx.step('shut', async () => {
        const cur = line();
        if (!cur || cur.readyState !== WebSocket.OPEN) throw new Error('vor dem Schließen ist keine Eingangs-Leitung offen');
        const from = probeMark();
        cur.onclose = null;
        cur.close();
        const next = await waitOpen(INBOX_LINE_HEAL_MS, cur);
        if (!next) throw new Error(`die ohne Schließ-Ereignis geschlossene Eingangs-Leitung wurde nicht ersetzt (${INBOX_LINE_HEAL_MS / 1000} s gewartet, Zustand ${line()?.readyState ?? 'keine Leitung'})`);
        const text = getProbeText('sync', 'sync', from);
        if (!text.includes('closed without close event')) {
          const seen = text.split('\n').filter((l) => l.includes('inbox line')).map((l) => l.trim()).slice(-4).join(' | ');
          throw new Error(`die Leitung kam neu, die Diagnose „sync" sagt aber nicht „closed without close event"${seen ? ` (${seen})` : ''}`);
        }
      });
      // 6729: the session token's 12 h run out. Here its end is set to now; the
      // next caller that asks finds none, the line logs in again by itself, a
      // token is back, and the probe calls it „token ended", not „token refused".
      if (Date.now() - lastTokenDropAt < TOKEN_RELOGIN_QUIET_MS) {
        ctx.skip('ended', 'the line logged in again for a token less than five minutes ago');
      } else {
        await ctx.step('ended', async () => {
          const cur = await waitOpen(15_000);
          const token = await waitForSessionToken(15_000);
          if (!cur || !token) throw new Error(`vor dem Ablauf fehlt ${cur ? 'die Anmeldung (kein Token)' : 'die offene Eingangs-Leitung'}`);
          const from = probeMark();
          try {
            const old = line();
            setSessionToken(token, 0);
            if (getSessionToken() !== null) throw new Error('eine abgelaufene Anmeldung gilt auf diesem Gerät weiter');
            if (!(await waitOpen(15_000, old ?? undefined))) throw new Error('nach dem Ablauf der Anmeldung kam keine neue Eingangs-Leitung (15 s gewartet)');
            if (!(await waitForSessionToken(15_000))) throw new Error('die neue Eingangs-Leitung brachte keine neue Anmeldung (15 s gewartet)');
          } finally {
            // Never leave the device without its token: the server still knows this one.
            if (getSessionToken() === null) setSessionToken(token);
          }
          const text = getProbeText('sync', 'sync', from);
          if (!text.includes('why=token ended') || text.includes('why=token refused')) {
            const seen = text.split('\n').filter((l) => l.includes('inbox line')).map((l) => l.trim()).slice(-4).join(' | ');
            throw new Error(`die Diagnose „sync" nennt den Ablauf der Anmeldung nicht „token ended"${seen ? ` (${seen})` : ' (keine Zeile über die Leitung)'}`);
          }
        });
      }
    } finally {
      if (!probeWasOn) setProbeEnabled('sync', false);
    }
  },
});
