import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5584 (card 10 10.74): the card „Anrufe über dein Nest" as this device
 * decides it — read only, nothing sent to a Nest. `view`: the line „Ja" only
 * while it runs with no closed port, „Wird eingerichtet …" while the updater
 * has not applied the choice, „Nein" otherwise; „Andere Ports" chosen for
 * non-default ports; the raw English error never shown (start / setup); a
 * Nest without updater locks the pills; the address sentence only while it
 * runs; a Nest before 1.44 (no `relay`) shows no card. `ports`: the box
 * „Ports für deinen Router" — three padded lines, the range with „–". `words`:
 * the card's texts stand.
 */
export default scenarioOf({
  id: 'connection.nest-relay',
  texts: {
    title: 'Karte „Anrufe über dein Nest“ lesen',
    steps: {
      view: 'Ja, Nein und Wird eingerichtet, Wahl und Hinweise',
      ports: 'Kasten „Ports für deinen Router“',
      words: 'Texte der Karte',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { relayView, relayPortLines } = await import('@/app/components/cloud/nest-state');
    const D = { port: 3478, tlsPort: 5349, minPort: 49152, maxPort: 49251 };
    const needs = [
      { port: '3478', protocol: 'udp+tcp', what: 'turn' },
      { port: '5349', protocol: 'tcp', what: 'turns' },
      { port: '49152-49251', protocol: 'udp', what: 'media' },
    ];
    const relay = (o: Record<string, unknown>) => ({
      relay: { installed: true, choice: 'use', ...D, defaults: true, needs, pending: false, running: true, through: true, reachable: null, closedPort: null, publicIp: '198.51.100.4', error: null, at: null, ...o },
    }) as never;
    await ctx.step('view', async () => {
      if (relayView({ version: '1.43' } as never) !== null) throw new Error('a Nest before 1.44 shows the card');
      const on = relayView(relay({}))!;
      if (on.state !== 'yes' || on.pill !== 'use' || on.error || on.locked || !on.showAddress) throw new Error(`running: ${JSON.stringify(on)}`);
      const pend = relayView(relay({ pending: true, running: false, through: false }))!;
      if (pend.state !== 'pending' || !pend.locked) throw new Error(`pending: ${JSON.stringify(pend)}`);
      const off = relayView(relay({ choice: 'off', running: false, through: false }))!;
      if (off.state !== 'no' || off.pill !== 'off' || off.showAddress) throw new Error(`off: ${JSON.stringify(off)}`);
      const other = relayView(relay({ port: 13478, defaults: false }))!;
      if (other.pill !== 'other') throw new Error(`other ports read as ${other.pill}`);
      const start = relayView(relay({ running: false, through: false, error: 'relay did not start' }))!;
      if (start.error !== 'start' || start.state !== 'no' || start.showAddress) throw new Error(`no start: ${JSON.stringify(start)}`);
      if (relayView(relay({ running: false, through: false, error: 'apt-get failed' }))!.error !== 'setup') throw new Error('another error is not „setup"');
      const closed = relayView(relay({ through: false, reachable: false, closedPort: 49152 }))!;
      if (closed.closedPort !== 49152 || closed.state !== 'no' || closed.showAddress) throw new Error(`closed port: ${JSON.stringify(closed)}`);
      const old = relayView(relay({ installed: false, pending: false, running: false, through: false }))!;
      if (!old.notInstalled || !old.locked || old.state !== 'no') throw new Error(`no updater: ${JSON.stringify(old)}`);
    });
    await ctx.step('ports', async () => {
      const tt = (k: string) => ({ 'cloud.nestPage.relayPortCalls': 'A', 'cloud.nestPage.relayPortCallsTls': 'B', 'cloud.nestPage.relayPortMedia': 'C' } as Record<string, string>)[k] ?? k;
      const box = relayPortLines(needs as never, tt);
      const want = ['3478         UDP/TCP  A', '5349         TCP      B', '49152–49251  UDP      C'].join('\n');
      if (box !== want) throw new Error(`the box reads ${JSON.stringify(box)}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'relayTitle', 'relayYes', 'relayNo', 'relayPending', 'relayError', 'relayErrorStart', 'relayErrorSetup', 'relayClosed',
        'relayNoUpdater', 'relayPortsIntro', 'relayPortsLabel', 'relayPortCalls', 'relayPortCallsTls', 'relayPortMedia',
        'relayUse', 'relayOff', 'relayOther', 'relayUseHint', 'relayOffHint', 'relayOtherHint', 'relayPortLabel',
        'relayTlsPortLabel', 'relayFromLabel', 'relayToLabel', 'relayApply', 'relayDefaults', 'relayBadPorts',
        'relayAddress', 'relayAddressNoIp', 'relaySaveFailed',
      ]) {
        const text = i18n.t(`cloud.nestPage.${key}`);
        if (!text || text === `cloud.nestPage.${key}`) throw new Error(`no text for cloud.nestPage.${key}`);
      }
    });
  },
});
