/**
 * Support and restore limit vectors (N2, cover 4457 step ai, card 0 reports
 * part, card 4 part `historyRestore`): what the web held as its own copies
 * before it read them from the core —
 *
 *   * the support window's limits (`support-message.ts`: the text's length,
 *     the attachments' types, sizes and count) and the history restore's
 *     (`history-restore.ts`: the most messages, how long a request stands);
 *   * a request's title (`support-tickets.ts`: the first line that is not
 *     blank, trimmed, cut);
 *   * what a support message and a follow-up check and send: the text too
 *     long once trimmed, the body with its version and platform.
 *
 * Built in a process of its own (`isolated.ts`). The committed file is the
 * web app's behaviour from before the switch
 * (`core/tests/vectors_support_limits.rs`).
 */
import { installEnv } from './env';

export async function build() {
  const env = installEnv('support-limits-vectors-4457ai');
  const g = globalThis as unknown as Record<string, unknown>;
  const hadFetch = g.fetch;
  let sent: Array<{ path: string; body: string }> = [];
  g.fetch = async (url: string, init?: { body?: string }) => {
    const u = String(url);
    sent.push({ path: u.slice(u.lastIndexOf('/support/')), body: init?.body ?? '' });
    return new Response(JSON.stringify({ ticket: 'T-1' }), { status: 200 });
  };
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const M = await import('../../../src/app/lib/support-message');
    const T = await import('../../../src/app/lib/support-tickets');
    const H = await import('../../../src/app/lib/history-restore');
    const session = await import('../../../src/app/auth/session-token');
    localStorage.clear();
    session.setSessionToken('support-limits-vectors-token');

    const steps: unknown[] = [];
    const st = async (op: string, label: string, input: unknown, run: () => unknown) => {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error).message}`; }
      steps.push({ op, label, input: JSON.stringify(input), ret: JSON.stringify(ret), error, sent: JSON.stringify(sent) });
      sent = [];
    };

    // The limits: single constants before 4457ai, `SUPPORT_LIMITS` / `RESTORE_LIMITS` since.
    const m = M as unknown as Record<string, unknown> & { SUPPORT_LIMITS?: { text: number; fileMax: number; filesSumMax: number; filesMax: number } };
    const h = H as unknown as Record<string, unknown> & { RESTORE_LIMITS?: { maxMessages: number; ttlMs: number } };
    await st('tables', 'support and restore limits', {}, () => ({
      text: m.SUPPORT_LIMITS?.text ?? m.SUPPORT_TEXT_MAX,
      types: [...(M.SUPPORT_FILE_TYPES as readonly string[])],
      fileMax: m.SUPPORT_LIMITS?.fileMax ?? m.SUPPORT_FILE_MAX,
      filesSumMax: m.SUPPORT_LIMITS?.filesSumMax ?? m.SUPPORT_FILES_SUM_MAX,
      filesMax: m.SUPPORT_LIMITS?.filesMax ?? m.SUPPORT_FILES_MAX,
      maxMessages: h.RESTORE_LIMITS?.maxMessages ?? h.RESTORE_MAX_MESSAGES,
      ttlMs: h.RESTORE_LIMITS?.ttlMs ?? h.RESTORE_TTL_MS,
    }));

    const ticket = (text: string | null) => ({ id: 'T-1', issue: 1, kind: 'support', createdAt: 1, text, answers: [], status: 'open' });
    for (const [label, text] of [
      ['one line', 'Hallo, die App stürzt ab'],
      ['blank lines first', '\n   \n\t\n  Zweite Zeile  \nDritte'],
      ['all blank', '  \n \n'],
      ['empty', ''],
      ['long line', 'x'.repeat(130) + '\nmore'],
      ['emoji at the cut', 'a'.repeat(119) + '😀tail'],
      ['crlf', '  first\r\nsecond'],
      ['asked elsewhere', null],
    ] as Array<[string, string | null]>) {
      await st('title', label, { text }, () => T.supportTicketTitle(ticket(text) as never));
    }

    for (const [label, text] of [
      ['short', 'Bitte helfen'],
      ['at the limit with spaces', '   ' + 'y'.repeat(4000) + '   '],
      ['one too long', 'z'.repeat(4001)],
      ['long only by spaces', ' '.repeat(5000) + 'kurz'],
    ] as Array<[string, string]>) {
      await st('message', label, { text }, () => M.sendSupportMessage(text, 'de', [], 'req-1'));
      await st('followup', label, { text }, () => M.sendSupportFollowup('T-1', 7, text, 'req-2'));
    }
    localStorage.clear();
    return { about: 'the support window\'s and the history restore\'s limits, a request\'s title, what a support message and a follow-up check and send (card 0 reports, card 4 historyRestore; cover 4457 step ai)', steps };
  } finally {
    g.fetch = hadFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label: string; error: string | null; ret: string }>;
  if (steps.some((s) => s.error)) problems.push('support-limits: a step threw');
  if (!steps.find((s) => s.op === 'message' && s.label === 'one too long')?.ret.includes('too-long')) problems.push('support-limits: a too long message went out');
  return problems;
}
