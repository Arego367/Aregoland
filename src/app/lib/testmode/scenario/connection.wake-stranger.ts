import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { pause, freshStrangerId, sendStrangerWakeAnswered } from '@/app/lib/testmode/scenario-shared';

export default scenarioOf({
  id: 'connection.wake-stranger',
  texts: {
    title: 'Weckruf an Fremde verrät nichts',
    steps: {
      target: 'Unbekannte Arego-ID bilden',
      send: 'Weckruf senden',
      answer: 'Antwort nur „ok“',
    },
  },
  timeoutMs: 100_000,
  async run(ctx) {
    const target = await ctx.step('target', freshStrangerId);
    const sendAnswered = () => sendStrangerWakeAnswered(ctx, target);
    const res = await ctx.step('send', async () => {
      const first = await sendAnswered();
      if (first.status !== 429) return first;
      await pause(61_000, ctx.signal);
      return sendAnswered();
    });
    await ctx.step('answer', async () => {
      if (res.status === 429) throw new Error('der Server bremst die Weckrufe dieses Geräts auch nach einer Minute noch (rate_limit) — nicht geprüft');
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as Record<string, unknown>;
      const told = Object.keys(body).filter((k) => k !== 'ok');
      if (body.ok !== true || told.length) throw new Error(`die Antwort verrät mehr als ok: ${JSON.stringify(body)}`);
    });
  },
});
