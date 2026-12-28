import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { getLineProof } from '@/app/auth/ownership-proof';
import { isIdentityProofMissing } from '@/app/lib/identity-proof-state';
import { openLine } from '@/app/lib/testmode/virtual-accounts';
import { ownAccountKnown, VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/** 2955iu: sends an `auth` on `ws` and reads `proven` from its `auth_ok`. */
function authOn(ws: WebSocket, proof: Record<string, unknown>): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { ws.removeEventListener('message', on); reject(new Error('kein auth_ok vom Server (10 s)')); }, 10_000);
    function on(ev: MessageEvent) {
      let msg: { type?: string; proven?: unknown };
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg?.type !== 'auth_ok') return;
      clearTimeout(t);
      ws.removeEventListener('message', on);
      resolve(msg.proven === true);
    }
    ws.addEventListener('message', on);
    ws.send(JSON.stringify({ type: 'auth', ...proof, hideOnlineStatus: true, watchIds: [] }));
  });
}

export default scenarioOf({
  id: 'connection.line-proof',
  texts: {
    title: 'Nachweis an die Leitung gebunden',
    steps: {
      inbox: 'Eigene Leitung nachgewiesen',
      replay: 'Fremder Nachweis gilt nicht',
      second: 'Eigener Nachweis beim zweiten Anmelden',
      whoami: 'Konto-Auskunft mit Nachweis',
      bare: 'Ohne Nachweis nur die Kennung',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('inbox', async () => {
      if (isIdentityProofMissing()) throw new Error('die Inbox-Leitung dieses Geräts ist beim Server nicht nachgewiesen');
    });
    const { identity } = getTestBridge();
    const lines: WebSocket[] = [];
    try {
      const own = await ctx.step('replay', async () => {
        const first = await openLine(VIRTUAL_SERVER, ctx.signal);
        lines.push(first);
        const second = await openLine(VIRTUAL_SERVER, ctx.signal);
        lines.push(second);
        const forFirst = await getLineProof(first, identity, 'auth');
        const forSecond = await getLineProof(second, identity, 'auth');
        if (!forFirst || !forSecond) throw new Error('kein Leitungs-Nachweis (keine Nonce vom Server oder keine Unterschrift)');
        if (await authOn(second, { ...forFirst })) throw new Error('der Nachweis der ersten Leitung galt auf der zweiten');
        return { second, forSecond };
      });
      await ctx.step('second', async () => {
        if (!(await authOn(own.second, { ...own.forSecond }))) throw new Error('der eigene Nachweis der Leitung galt beim zweiten auth nicht');
      });
    } finally {
      for (const ws of lines) { try { ws.close(); } catch { /* closed */ } }
    }
    await ctx.step('whoami', async () => {
      const t = await ownAccountKnown(identity);
      if (!t.alId) throw new Error('die Antwort mit Nachweis trägt keine AL-ID');
    });
    await ctx.step('bare', async () => {
      const res = await fetch(apiUrl(`/whoami/${encodeURIComponent(identity.deviceId)}`), { cache: 'no-store', signal: ctx.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as Record<string, unknown>;
      const told = ['al_id', 'fsk_stufe', 'guardian_1', 'linked_children'].filter((k) => k in body);
      if (told.length) throw new Error(`die Frage ohne Nachweis bekam ${told.join(', ')}`);
    });
  },
});
