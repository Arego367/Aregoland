import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { readLocal } from '@/app/lib/local-store';
import { callStart, hasRelay, loadRelayStart, setRelayStart } from '@/app/lib/call-path';
import { buildIceServers } from '@/app/lib/turn-credentials';

/**
 * 5287 (card 4 4.136): „Anrufe über den Server starten" (Einstellungen ›
 * Menschen › Anrufe) on this device. `default`: the stored switch reads as a
 * yes/no, and a never-set switch reads on. `off`: switched off it reads off,
 * and a call with this device's ICE servers starts with every candidate type
 * („direkt (Relay-Start in den Einstellungen aus)"). `on`: switched on again a
 * call starts relay-only when this device holds relay credentials, otherwise
 * with every type „ohne Relay". `words`: the switch has its text. The stored
 * value is put back afterwards; nothing is sent but the TURN credential fetch.
 */
export default scenarioOf({
  id: 'calls.relay-start',
  texts: {
    title: 'Schalter „Anrufe über den Server starten“',
    steps: {
      default: 'Nie gesetzt steht der Schalter an',
      off: 'Aus: der Anruf startet ohne Relay-Start',
      on: 'An: der Anruf startet über den Relay',
      words: 'Text des Schalters',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const before = loadRelayStart();
    try {
      await ctx.step('default', async () => {
        if (typeof before !== 'boolean') throw new Error(`der Schalter liest ${String(before)}`);
        if (readLocal('aregoland_call_relay_start') === null && !before) throw new Error('nie gesetzt, liest der Schalter aus');
      });
      const servers = await buildIceServers();
      await ctx.step('off', async () => {
        if (!setRelayStart(false)) throw new Error('der Speicher nahm „aus“ nicht an');
        if (loadRelayStart()) throw new Error('ausgeschaltet liest der Schalter an');
        const start = callStart(servers, false, loadRelayStart());
        if (start.policy !== 'all') throw new Error(`aus, aber der Anruf startet mit ${start.policy} (${start.why})`);
        if (!start.why.includes('Relay-Start in den Einstellungen aus')) throw new Error(`falscher Grund im Anruf-Protokoll: ${start.why}`);
      });
      await ctx.step('on', async () => {
        if (!setRelayStart(true)) throw new Error('der Speicher nahm „an“ nicht an');
        if (!loadRelayStart()) throw new Error('eingeschaltet liest der Schalter aus');
        const start = callStart(servers, false, loadRelayStart());
        const want = hasRelay(servers) ? 'relay' : 'all';
        if (start.policy !== want) throw new Error(`an, aber der Anruf startet mit ${start.policy} statt ${want} (${start.why})`);
      });
      await ctx.step('words', async () => {
        const key = 'settings.menschenPage.relayStartSwitch';
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      });
    } finally {
      setRelayStart(before);
    }
  },
});
