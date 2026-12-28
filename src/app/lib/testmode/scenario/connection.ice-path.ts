import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getProbeText, isProbeEnabled, probeMark, setProbeEnabled } from '@/app/lib/diagnostics';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 6377 (card 0 0.68): the path of a line counts only from the SELECTED
 * candidate pair — a gathered relay candidate means „a fallback would be
 * possible", not „it ran over it". Pure reads on invented stats lists (no
 * line is opened); the one probe line it writes carries `peer=testlauf-<nonce>`.
 */
export default scenarioOf({
  id: 'connection.ice-path',
  texts: {
    title: 'Leitungsweg nur aus dem gewählten Paar',
    steps: {
      pair: 'Gewähltes Kandidatenpaar lesen (Chrome, Firefox, nur nominiert = keins)',
      text: 'Zeile „ICE path direct/relay/unknown“ ohne Adressen, Zustellzeile Notweg ja/nein/unbekannt',
      line: 'Weg-Zeile landet in der Verbindungs-Sonde, alte Kandidaten-Zeile fehlt',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { selectedPairFromStats, routeText } = await import('@/app/lib/delivery-diag');
    const { icePathText, logIcePath } = await import('@/app/lib/ice-path-diag');
    const cand = (id: string, candidateType: string, address: string) =>
      ({ id, type: 'local-candidate', candidateType, protocol: 'udp', address, port: 50_000, relayProtocol: candidateType === 'relay' ? 'udp' : undefined });
    // A relay candidate was gathered and its pair even nominated — but the
    // transport runs over the host↔srflx pair.
    const stats = (selectedId: string | null, firefox = false) => new Map<string, unknown>([
      ['L1', cand('L1', 'host', '192.0.2.10')],
      ['L2', cand('L2', 'relay', '198.51.100.7')],
      ['R1', { ...cand('R1', 'srflx', '203.0.113.5'), type: 'remote-candidate' }],
      ['P1', { id: 'P1', type: 'candidate-pair', localCandidateId: 'L1', remoteCandidateId: 'R1', nominated: true, state: 'succeeded', selected: firefox && selectedId === 'P1' }],
      ['P2', { id: 'P2', type: 'candidate-pair', localCandidateId: 'L2', remoteCandidateId: 'R1', nominated: true, state: 'succeeded', selected: firefox && selectedId === 'P2' }],
      ['T', { id: 'T', type: 'transport', selectedCandidatePairId: firefox ? undefined : selectedId ?? undefined }],
    ]);
    await ctx.step('pair', async () => {
      const chrome = selectedPairFromStats(stats('P1'));
      if (chrome?.local.type !== 'host' || chrome.remote.type !== 'srflx') throw new Error(`transport pointer read as ${chrome ? `${chrome.local.type}↔${chrome.remote.type}` : 'none'}, not host↔srflx`);
      const firefox = selectedPairFromStats(stats('P2', true));
      if (firefox?.local.type !== 'relay') throw new Error(`Firefox „selected" read as ${firefox?.local.type ?? 'none'}, not relay`);
      const none = selectedPairFromStats(stats(null));
      if (none) throw new Error(`nominated pairs alone were taken as the path (${none.local.type}↔${none.remote.type})`);
    });
    await ctx.step('text', async () => {
      const direct = icePathText(selectedPairFromStats(stats('P1')));
      const relay = icePathText(selectedPairFromStats(stats('P2')));
      const unknown = icePathText(null);
      if (direct.label !== 'ICE path direct') throw new Error(`host↔srflx reads „${direct.label}"`);
      if (relay.label !== 'ICE path relay') throw new Error(`relay↔srflx reads „${relay.label}"`);
      if (unknown.label !== 'ICE path unknown') throw new Error(`no pair reads „${unknown.label}"`);
      const all = [direct, relay, unknown].map((t) => `${t.label} ${t.detail}`).join(' | ');
      if (/\d+\.\d+\.\d+\.\d+|50000/.test(all)) throw new Error(`an address or port stands in the line: ${all}`);
      const route = (pair: ReturnType<typeof selectedPairFromStats>) => routeText({ measurable: true, line: true, ice: 'connected', pair, error: null });
      if (!route(selectedPairFromStats(stats('P1'))).includes('Notweg (Relay): nein')) throw new Error('the delivery line calls the direct pair a fallback');
      if (!route(selectedPairFromStats(stats('P2'))).includes('Notweg (Relay): JA')) throw new Error('the delivery line misses the relay pair');
      if (!route(null).includes('Notweg (Relay): unbekannt')) throw new Error('the delivery line guesses without a pair');
    });
    const probe = 'connection';
    const since = probeMark();
    const nonce = newNonce();
    await ctx.step('line', async () => {
      const before = isProbeEnabled(probe);
      const pc = { getStats: async () => stats('P2') } as unknown as RTCPeerConnection;
      try {
        if (!before) setProbeEnabled(probe, true);
        await logIcePath(pc, `peer=testlauf-${nonce}`);
      } finally {
        if (!before) setProbeEnabled(probe, false);
      }
      const text = getProbeText(probe, 'Testlauf', since);
      const line = text.split('\n').find((l) => l.includes(nonce));
      if (!line) throw new Error('the path line did not land in the connection probe');
      if (!line.includes('ICE path relay') || !line.includes('local=relay/udp via udp') || !line.includes('remote=srflx/udp')) throw new Error(`the path line reads „${line}"`);
      if (text.includes('TURN-Notweg')) throw new Error('the old per-candidate line „ICE relay (TURN-Notweg)" is still written');
    });
  },
});
