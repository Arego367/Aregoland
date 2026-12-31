import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7237 (card 2.3.9): the thread of a request as the person sees it
 * (help-thread-check.ts). `waiting` — a request that went out waits; `person` —
 * our answer comes in under „Aregoland", is confirmed and read, and „Ja,
 * erledigt" closes the request; `agent` — an answer of the support AI stands
 * under its own name; `closed` — a request finished without an answer turns to
 * „Erledigt" by itself. The server's reply is made up here; nothing is sent.
 */
export default scenarioOf({
  id: 'connection.help-thread',
  texts: {
    title: 'Ein Anliegen und seine Antwort',
    steps: {
      waiting: 'Anliegen wartet auf Antwort',
      person: 'Antwort eines Menschen heißt „Aregoland“, dann erledigt',
      agent: 'Antwort der Support-KI trägt ihren eigenen Namen',
      closed: 'Ohne Antwort beendet: „Erledigt“',
    },
  },
  timeoutMs: 75_000,
  async run(ctx) {
    const { helpThreadRun } = await import('@/app/lib/testmode/help-thread-check');
    const run = await helpThreadRun(ctx.signal);
    try {
      for (const step of ['waiting', 'person', 'agent', 'closed'] as const) await ctx.step(step, () => run[step]());
    } finally {
      run.clear();
    }
  },
});
