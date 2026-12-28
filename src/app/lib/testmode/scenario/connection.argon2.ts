import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 5356b (card 0 0.134.1): our own Argon2id on this device — the device run
 * for memory and speed. `rfc`: RFC 9106 §5.3 gives its tag here too. `default`:
 * a record of the default set (m = 64 MiB, t = 3, p = 4) derives, the time in
 * the figures (`argon2DefaultMs`; `argon2DefaultMemory` 1 = the 64 MiB were
 * had, 0 = the core said „memory"). `fallback`: the same for m = 32 MiB, t = 4
 * (`argon2FallbackMs`). `refuse`: a record asking for less work is refused.
 * Local only; nothing is stored or sent. Once a day (64 MiB each run).
 */
export default scenarioOf({
  id: 'connection.argon2',
  texts: {
    title: 'Schlüssel-Strecken (Argon2id) auf diesem Gerät messen',
    steps: {
      rfc: 'Prüfwert aus RFC 9106',
      default: '64 MiB, 3 Durchgänge: Zeit',
      fallback: '32 MiB, 4 Durchgänge: Zeit',
      refuse: 'Schwächere Einstellung abgelehnt',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    const { argon2Record, argon2Derive } = await import('@/app/lib/crypto/argon2');
    const { cardsWasm } = await import('@/app/lib/core/app-core');
    const input = new TextEncoder().encode('Haus Apfel Wolke Brücke Sonne Garten Licht');
    await ctx.step('rfc', async () => {
      const core = await cardsWasm();
      const b = (n: number, v: number) => new Uint8Array(n).fill(v);
      const tag = core.argon2id_raw(b(32, 1), b(16, 2), b(8, 3), b(12, 4), 32, 3, 4, 32);
      const hex = Array.from(tag, (x) => x.toString(16).padStart(2, '0')).join('');
      if (hex !== '0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659') throw new Error(`RFC 9106 5.3 gives ${hex}`);
    });
    for (const set of ['default', 'fallback'] as const) {
      await ctx.step(set, async () => {
        const record = await argon2Record(set);
        const at = performance.now();
        try {
          const out = await argon2Derive(record, input, 32);
          const ms = Math.round(performance.now() - at);
          if (out.length !== 32) throw new Error(`${out.length} bytes derived`);
          out.fill(0);
          ctx.figures?.(set === 'default' ? { argon2DefaultMs: ms, argon2DefaultMemory: 1 } : { argon2FallbackMs: ms });
        } catch (e) {
          if (set === 'default' && String((e as Error)?.message ?? e).includes('argon2: memory')) {
            ctx.figures?.({ argon2DefaultMs: null, argon2DefaultMemory: 0 });
            return;
          }
          throw e;
        }
      });
    }
    await ctx.step('refuse', async () => {
      const weak = { ...(await argon2Record('default')), m: 8, t: 1, p: 1 };
      let refused = false;
      try { await argon2Derive(weak, input, 32); } catch { refused = true; }
      if (!refused) throw new Error('a record asking for less work was run');
    });
  },
});
