import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { serverHttpBase } from '@/app/lib/server-base';
import { nestAnswersBelowCors, nestThrowState } from '@/app/lib/nest/nest-byte-transport';
import { NestUnreachableError } from '@/app/lib/nest/nest-auth';
import i18n from '@/i18n/i18n';

/**
 * 6606 (card 10.25 „Nest — reachable from a browser (CORS)", 4225): a thrown
 * Nest call is told apart by `nestThrowState` — the rule
 * `fetchNestSettingsState` uses after a throw. Stand-in addresses only, no
 * token, no account data; nothing is stored:
 *  - `rule`: no open line (NestUnreachableError), a timeout and a cancel are
 *    „unreachable" WITHOUT asking further — even at an address that answers
 *    (the app server here), where a probe would have said refused;
 *  - `refused`: a plain network throw at an address that answers (the app
 *    server stands in for a Nest whose answers the browser throws away) →
 *    the `no-cors` health check resolves → refused;
 *  - `unreachable`: the same throw at an address where nothing answers
 *    (loopback port 9) → unreachable;
 *  - `texts`: the card's words for refused — the title and the hint, which
 *    names the address and the installer command, and differ from
 *    „Nicht erreichbar".
 */
export default scenarioOf({
  id: 'connection.nest-refused',
  texts: {
    title: 'Nest antwortet, lässt die App nicht herein',
    steps: {
      rule: 'Ohne Leitung, Zeitablauf oder Abbruch: nicht erreichbar, ohne Nachfrage',
      refused: 'Eine Adresse, die antwortet: lässt die App nicht herein',
      unreachable: 'Eine Adresse, an der nichts antwortet: nicht erreichbar',
      texts: 'Die Karte nennt den Grund und den Ausweg mit Adresse',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const answers = serverHttpBase();
    const dead = 'https://127.0.0.1:9';
    const thrown = () => new TypeError('Failed to fetch');
    await ctx.step('rule', async () => {
      const line = await nestThrowState(new NestUnreachableError(answers, Date.now() + 30_000), answers);
      if (line !== 'unreachable') throw new Error(`no open line gave ${line}`);
      const timeout = await nestThrowState(new DOMException('timed out', 'TimeoutError'), answers);
      if (timeout !== 'unreachable') throw new Error(`a timeout gave ${timeout}`);
      const cancel = await nestThrowState(new DOMException('cancelled', 'AbortError'), answers);
      if (cancel !== 'unreachable') throw new Error(`a cancel gave ${cancel}`);
    });
    await ctx.step('refused', async () => {
      if (!(await nestAnswersBelowCors(answers))) throw new Error(`nothing answered below CORS at ${answers} — the stand-in is down, not the rule`);
      const got = await nestThrowState(thrown(), answers);
      if (got !== 'refused') throw new Error(`an address that answers gave ${got}, not refused`);
    });
    await ctx.step('unreachable', async () => {
      const started = Date.now();
      const got = await nestThrowState(thrown(), dead);
      if (got !== 'unreachable') throw new Error(`an address where nothing answers gave ${got}, not unreachable`);
      ctx.figures?.({ deadMs: Date.now() - started });
    });
    await ctx.step('texts', async () => {
      const url = 'http://192.168.178.20:8765';
      const title = i18n.t('settings.nestSettingsRefused');
      const hint = i18n.t('settings.nestSettingsRefusedHint', { url });
      if (!title || title === 'settings.nestSettingsRefused') throw new Error('the refused title has no text');
      if (!hint || hint === 'settings.nestSettingsRefusedHint') throw new Error('the refused hint has no text');
      if (!hint.includes(url)) throw new Error('the refused hint does not name the address');
      if (!hint.includes('aregoland.eu/nest/install')) throw new Error('the refused hint does not name the installer command');
      if (i18n.t('settings.nestSettingsUnreachable') === title) throw new Error('refused reads the same as unreachable');
    });
  },
});
