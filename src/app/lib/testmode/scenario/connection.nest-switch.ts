import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { getNestByteTransport, type NestDeviceEndpoint, type NestSettings } from '@/app/lib/nest/nest-byte-transport';

/**
 * The reads the open page makes on its own, held back for these addresses:
 * they stay unanswered. Every other Nest is asked as always.
 */
function holdReads(urls: readonly string[]): () => void {
  const transport = getNestByteTransport();
  const real = {
    fetchNestSettingsState: transport.fetchNestSettingsState,
    fetchNestGuests: transport.fetchNestGuests,
    fetchNestDiag: transport.fetchNestDiag,
  };
  const silent = new Promise<never>(() => {});
  const held: typeof real = {
    fetchNestSettingsState: (url, opts) => (urls.includes(url) ? silent : real.fetchNestSettingsState.call(transport, url, opts)),
    fetchNestGuests: (url) => (urls.includes(url) ? silent : real.fetchNestGuests.call(transport, url)),
    fetchNestDiag: (url) => (urls.includes(url) ? silent : real.fetchNestDiag.call(transport, url)),
  };
  Object.assign(transport, held);
  return () => { Object.assign(transport, real); };
}

/**
 * 7245 (card 10 10.60, 10.88): in the wide layout a tap on another Nest's card
 * swaps the Nest under the open page. The real NestPage, off screen, with two
 * made-up Nests that no address reaches; what a Nest „answers" comes in by the
 * page's own news event. `name`: from the answering Nest A to the silent B —
 * B's page does not carry A's name and nothing is remembered for B. `fields`:
 * B answers — name and internet address in „Einstellungen" are B's, not what
 * stood there for A (they would go to B with „Speichern"). `back`: A again,
 * each Nest keeps its own name. Nothing is sent and nothing stays: what the
 * page asks the two made-up Nests stops at a stand-in that never answers
 * (7245e: the requests to their addresses were reported as security findings),
 * the made-up names and reason notes are forgotten again.
 */
export default scenarioOf({
  id: 'connection.nest-switch',
  texts: {
    title: 'Zwischen zwei Nestern wechseln',
    steps: {
      name: 'Das stumme Nest heißt nicht wie das vorige',
      fields: 'Name und Internet-Adresse gehören zum offenen Nest',
      back: 'Zurück: jedes Nest behält seinen Namen',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    await whenCards();
    const { default: NestPage, NEST_STATE_EVENT } = await import('@/app/components/cloud/NestPage');
    const { knownNestName } = await import('@/app/lib/nest/nest-name');
    const { forgetNestSeenReasons } = await import('@/app/lib/nest/nest-attention-sync');
    const { forgetPeerDeviceNames } = await import('@/app/lib/peer-device-names');
    const made = (letter: string) => ({
      name: `Probe-Nest ${letter}`,
      endpoint: {
        url: `http://nest-switch-${letter.toLowerCase()}.invalid:8765`,
        deviceId: `AC-7245-TEST-NES${letter}`,
        netUrl: `https://nest-switch-${letter.toLowerCase()}.invalid`,
      } as NestDeviceEndpoint,
    });
    const a = made('A');
    const b = made('B');
    const forget = () => {
      forgetPeerDeviceNames([a.endpoint.deviceId!, b.endpoint.deviceId!]);
      for (const n of [a, b]) forgetNestSeenReasons(n.endpoint.deviceId!);
    };
    const release = holdReads([a.endpoint.url, b.endpoint.url]);
    const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:400px;height:800px;visibility:hidden');
    const nothing = () => {};
    const open = (n: typeof a) => flushSync(() => root.render(createElement(NestPage, {
      endpoint: n.endpoint, onBack: nothing, onRemoved: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing,
    })));
    /** The Nest answers: the page takes it as it takes its own read. */
    const answers = (n: typeof a) => {
      const settings: NestSettings = {
        ok: true, deviceId: n.endpoint.deviceId ?? null, deviceName: n.name, storageLimitRaw: '', limitBytes: null,
        usedBytes: 0, diskFreeBytes: null, version: '1.0', rest: 1,
      };
      flushSync(() => {
        window.dispatchEvent(new CustomEvent(NEST_STATE_EVENT, { detail: { url: n.endpoint.url, state: { kind: 'ok', settings } } }));
      });
    };
    const settle = () => new Promise((r) => setTimeout(r, 50)); // effects ran, listeners stand
    const shows = (name: string) => (host.textContent ?? '').includes(name);
    const field = (kind: 'name' | 'net', n: typeof a) => {
      const el = [...host.querySelectorAll<HTMLInputElement>('input')].find((i) => i.id === `nest-page-${kind}-${n.endpoint.url}`);
      if (!el) throw new Error(`das Feld „${kind}" von ${n.name} steht nicht auf der Seite`);
      return el.value;
    };
    const openSettings = () => {
      const head = [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded="false"]')]
        .find((el) => (el.textContent ?? '').includes(i18n.t('cloud.nestPage.settings')));
      if (head) flushSync(() => head.click());
    };
    try {
      forget(); // a run cut off before its end leaves them behind
      await ctx.step('name', async () => {
        open(a);
        await settle();
        answers(a);
        if (!shows(a.name)) throw new Error(`die Seite zeigt den Namen nicht, den ${a.name} meldet`);
        openSettings();
        await settle();
        open(b);
        if (shows(a.name)) throw new Error(`die Seite von ${b.name} zeigt noch ${a.name}`);
        await settle();
        const kept = knownNestName(b.endpoint.deviceId);
        if (kept !== null) throw new Error(`für ${b.name} ist „${kept}" gemerkt, obwohl es nie geantwortet hat`);
      });
      await ctx.step('fields', async () => {
        answers(b);
        openSettings();
        await settle();
        const name = field('name', b);
        if (name !== b.name) throw new Error(`im Namensfeld von ${b.name} steht „${name}"`);
        const net = field('net', b);
        if (net !== b.endpoint.netUrl) throw new Error(`im Feld der Internet-Adresse von ${b.name} steht „${net}"`);
      });
      await ctx.step('back', async () => {
        answers(b);
        open(a);
        if (shows(b.name)) throw new Error(`die Seite von ${a.name} zeigt noch ${b.name}`);
        await settle();
        for (const n of [a, b]) {
          const kept = knownNestName(n.endpoint.deviceId);
          if (kept !== n.name) throw new Error(`für ${n.name} ist „${kept}" gemerkt`);
        }
      });
    } finally {
      done();
      release();
      forget();
    }
  },
});
