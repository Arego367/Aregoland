import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { nestFetch } from '@/app/lib/nest/nest-auth';
import { getAccountSecret } from '@/app/auth/account-secret';
import { deriveNestByteMaterial } from '@/app/lib/nest/nest-byte-crypto';
import { getEudiHash } from '@/app/auth/identity';

/**
 * 5673 (card 10 10.80, 10.75): a child's place on a Nest. On a Nest entered
 * here and reachable now, the owner's door opens a place marked `child`
 * (`open`); the owner's guest list then shows it as a child's place with its
 * share ONLY — no used figure, nothing counted (`list`); the invitation is
 * withdrawn at once (`withdraw`). No Nest, an older one (before 1.48), or
 * one with no room for a guest now: nothing to check.
 */
export default scenarioOf({
  id: 'connection.nest-child-place',
  texts: {
    title: 'Kinder-Platz im Nest: Besitzer sieht nur den Anteil',
    steps: {
      open: 'Nest öffnet einen Kinder-Platz',
      list: 'Gästeliste zeigt beim Kind nur den Anteil, keine Zahlen',
      withdraw: 'Einladung zurückgezogen',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const secret = getAccountSecret();
    const eudiHash = getEudiHash();
    const endpoints = getNestByteTransport().getEndpoints();
    if (!secret || !eudiHash || !endpoints.length) return;
    const mat = await deriveNestByteMaterial(eudiHash, secret);
    // 6116bo: a body (and the place's answer) through the piece option — plain
    // inside the envelope v2; a Nest without the byte key (1.96) takes no other.
    const call = (url: string, method: string, body: unknown = null) => nestFetch(url, {
      method,
      headers: body == null ? {} : { 'Content-Type': 'application/octet-stream' },
      body: body == null ? undefined : new TextEncoder().encode(JSON.stringify(body)) as BodyInit,
      signal: AbortSignal.timeout(15_000),
    }, mat.authToken, body == null ? {} : { plain: true });
    let opened: { base: string; id: string } | null = null;
    await ctx.step('open', async () => {
      for (const ep of endpoints) {
        const base = ep.url.replace(/\/+$/, '');
        let res: Response;
        try { res = await call(`${base}/nest/places`, 'POST', { name: 'Testlauf Kind', child: true }); } catch { continue; } // not reachable now
        if (res.status === 404 || res.status === 405) continue; // a Nest before 1.48
        if (res.status === 403 || res.status === 409) {
          const e = await res.json().catch(() => null) as { error?: string } | null;
          // 6600 (10.81): a guest place of mine (a stand-in since 6590) opens no place — leaving or not.
          if (e?.error === 'owner_only' || e?.error === 'place_leaving') continue;
          if (e?.error === 'full' || e?.error === 'over_limit' || e?.error === 'no_limit' || e?.error === 'no_own_disk') continue; // no room for a guest now (6221: over_limit = the shares already given out leave too little)
          throw new Error(`das Nest verweigert den Kinder-Platz: ${e?.error ?? res.status}`);
        }
        if (!res.ok) throw new Error(`das Nest antwortet ${res.status} auf „Kinder-Platz öffnen" (${base})`);
        const plain = new Uint8Array(await res.arrayBuffer());
        const p = (JSON.parse(new TextDecoder().decode(plain)) as { place?: { id?: string } }).place;
        if (!p?.id) throw new Error('die Antwort nennt keinen Platz');
        opened = { base, id: p.id };
        return;
      }
    });
    if (!opened) return;
    const { base, id } = opened;
    try {
      await ctx.step('list', async () => {
        const res = await call(`${base}/nest/guests`, 'GET');
        if (!res.ok) throw new Error(`die Gästeliste antwortet ${res.status}`);
        const view = await res.json() as { guests?: { id?: string; child?: boolean; space?: Record<string, unknown> }[] };
        const row = view.guests?.find((g) => g.id === id);
        if (!row) throw new Error('der Kinder-Platz steht nicht in der Gästeliste');
        if (row.child !== true) throw new Error('die Gästeliste führt den Platz nicht als Kinder-Platz');
        const keys = Object.keys(row.space ?? {});
        if (keys.length !== 1 || keys[0] !== 'share' || typeof row.space?.share !== 'number') {
          throw new Error(`die Gästeliste zeigt beim Kinder-Platz mehr als den Anteil: ${keys.join(', ')}`);
        }
      });
    } finally {
      await ctx.step('withdraw', async () => {
        const first = await call(`${base}/nest/places/${encodeURIComponent(id)}`, 'DELETE');
        if (first.status !== 200) throw new Error(`Zurückziehen antwortet ${first.status}`);
      });
    }
  },
});
