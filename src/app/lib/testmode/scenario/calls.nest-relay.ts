import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { buildIceServers } from '@/app/lib/turn-credentials';

/** relay.aregoland.eu by address, only for the comparison after a silent probe (6914); the red text names it, so a moved relay shows. */
const OUR_RELAY_ADDRESS = '82.165.20.25';

/**
 * 5586 (card 4 4.136/4.137, card 10 10.74): the own Nest as the call relay on
 * this device. `probe`: the relay-only probe stays red against a TURN nobody
 * answers (192.0.2.1, a documentation address) and turns green against our
 * own TURN — so a green probe means a relay candidate came. `source`: asked
 * now, the Nest is probed again; green, a call's ICE servers are the Nest's
 * only, else ours exactly as without a Nest. `nest`: a device with an own
 * Nest that relays (through) must come out green — skipped on a device
 * without an own Nest. `fallback`: our servers are added behind the Nest's.
 * Nothing but the credential fetches and the probes' TURN allocations leaves
 * the device; no call is made.
 */
export default scenarioOf({
  id: 'calls.nest-relay',
  texts: {
    title: 'Anrufe über das eigene Nest',
    steps: {
      probe: 'Die Probe ist rot ohne Relay und grün mit unserem',
      source: 'Grün nimmt der Anruf nur das Nest, rot unsere Server',
      nest: 'Ein Nest, das Anrufe weiterleitet, ist grün',
      fallback: 'Der Rückfall nimmt unsere Server dazu',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const relay = await import('@/app/lib/nest/nest-call-relay');
    const ours = await buildIceServers();
    const ourTurn = ours.find((s) => !!s.username && !!s.credential);
    await ctx.step('probe', async () => {
      if (await relay.probeRelay({ urls: ['turn:192.0.2.1:3478?transport=udp'], username: 'x', credential: 'y' }, 1_500)) {
        throw new Error('the probe is green against a TURN nobody answers');
      }
      if (!ourTurn) throw new Error('no TURN credentials of ours to probe against');
      const p = await relay.probeRelayDetail(ourTurn);
      if (!p.ok) {
        const why = p.how === 'timeout' ? `; then: ${await relay.relaySilenceText(ourTurn, OUR_RELAY_ADDRESS)}` : '';
        throw new Error(`the probe stays red against our own TURN (${relay.relayProbeText(p)}${why})`);
      }
    });
    await relay.refreshNestRelay();
    const state = relay.nestRelayState();
    await ctx.step('source', async () => {
      const ice = await relay.callIceServers();
      if (ice.nest !== state.green) throw new Error(`probe ${state.green ? 'green' : 'red'}, but the call takes ${ice.nest ? 'the Nest' : 'ours'}`);
      if (!ice.nest && JSON.stringify(ice.servers) !== JSON.stringify(await buildIceServers())) throw new Error('red, but the servers differ from ours');
      if (ice.nest && JSON.stringify(ice.servers).includes(JSON.stringify(ourTurn?.urls ?? []))) throw new Error('green, but our TURN is in the list');
    });
    // A step skipped is named before it would run (the runner keeps no skip of a step that ran).
    const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
    const own = getNestByteTransport().getEndpoints().filter((e) => !e.guest);
    const answer = own.length ? await getNestByteTransport().fetchNestTurn(own[0].url) : null;
    if (!answer) ctx.skip('nest', 'kein eigenes Nest auf diesem Gerät');
    else if (answer.kind !== 'ok') ctx.skip('nest', `das Nest gibt keinen Relay-Zugang (${answer.kind === 'no' ? answer.reason : 'nicht erreichbar'})`);
    else {
      await ctx.step('nest', async () => {
        if (!state.green) throw new Error(`the Nest gives credentials, but the probe is red (${state.why})`);
      });
    }
    await ctx.step('fallback', async () => {
      const nest: RTCIceServer[] = [{ urls: ['turn:192.0.2.1:3478'], username: 'n', credential: 'n' }];
      const merged = await relay.nestFallbackServers(nest);
      if (JSON.stringify(merged[0]) !== JSON.stringify(nest[0])) throw new Error('the Nest\'s servers are not first');
      if (ourTurn && !merged.some((s) => JSON.stringify(s) === JSON.stringify(ourTurn))) throw new Error('our TURN is not added');
    });
  },
});
