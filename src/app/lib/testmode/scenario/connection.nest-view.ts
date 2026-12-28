import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { httpProbe } from '@/app/lib/testmode/virtual-accounts';
import { newNonce } from '@/app/lib/testmode/peer';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 5121n (card 10 10.60, 10.1): what the Wolke's „Hinzufügen" and the Nest
 * page's „Zustand" card decide on this device. `attention`: the reasons of
 * „Braucht deine Aufmerksamkeit" for a failed update, a version waiting under
 * „Nie", a Nest without content sealed at rest, one without updater and a
 * full one — each with its key; a newer waiting version is a new key, hidden
 * keys hide the box, a gone reason drops out of the hidden set. `kind`: „In
 * mein Nest legen" sorts a photo, a video, a PDF and a typeless .heic into
 * Fotos, Videos, Dokumente, Fotos. `route`: an answer at an address is kept
 * as the way it came (memory only, an address of this run's own, no device
 * id behind it — nothing is stamped), and home addresses read as home, a
 * public one not. In `attention` also (5352) the host: the rows System /
 * Sicherheitsupdates / Neustart only from what the updater knows, warning on
 * waiting security updates or a needed reboot; security updates older than
 * three days and a needed reboot are reasons, in the box's order after a
 * waiting version. Also (5353) the switch „Sicherheitsupdates des Servers":
 * shown only with an updater that knows the host's state, it shows the REAL
 * state, waits (disabled) while the updater has not acted on a new wish, and
 * a wish acted on but not carried out is tappable again.
 * `guest` (5740, 10.84): a place on someone else's Nest — only an entry with
 * `guest` and `placeId` is one, it is called „Nest von {Name}", hears only
 * `full` and `leaving:<until>` (never the owner's machine), its end stands
 * apart from the box, and it leaves the Nest list at its end or when it stops
 * answering after it was seen ending — never on a refusal alone.
 * `mail` (6590, 10.60): the row „Post" and the box's mail reason from this
 * device's mail rounds — nothing yet = no row, „nicht erreicht" only after 30
 * minutes, refused and card missing at once, keys `mail:off|refused|nocard`.
 * `words`: the new texts stand, „Neu" of the old menu is gone.
 * Nothing is sent and nothing of the person's is written.
 */
/**
 * 6415, 6431: the cards module and the three lazy chunks load before the first
 * step; on elternteil's iPhone and kind's emulator (busy boot after a build
 * switch) they took longer than the whole 10 s budget and the run ended on a
 * bare „timed out" naming nothing. They now name themselves — which piece was
 * still on its way, with a plain health GET — after NEST_VIEW_LOAD_WAIT_MS, and
 * the budget leaves room for that; the checks themselves stay local.
 */
const NEST_VIEW_LOAD_WAIT_MS = 15_000;

export default scenarioOf({
  id: 'connection.nest-view',
  texts: {
    title: 'Wolke und Nest-Zustand lesen',
    steps: {
      attention: 'Gründe für „Braucht deine Aufmerksamkeit“',
      guest: 'Platz auf einem fremden Nest: Name, Gründe, Ende',
      kind: 'Dateien nach Art ins Nest',
      mail: 'Post: nimmt das Nest sie an',
      route: 'Weg zum Nest und Heimnetz',
      locked: 'Notfall-Code gesperrt ohne EUDI-Bestätigung',
      again: 'Schlüssel des Nests bald wieder erfragen',
      words: 'Texte der Seiten',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    let pending = 'Kartenmodul';
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        void httpProbe(VIRTUAL_SERVER).then((probe) => reject(new Error(`die Nest-Stücke luden nicht (${NEST_VIEW_LOAD_WAIT_MS / 1000} s gewartet, offen: ${pending}); ${probe}`)));
      }, NEST_VIEW_LOAD_WAIT_MS);
    });
    const loaded = (async () => {
      await whenCards();
      pending = 'nest-state';
      const state = await import('@/app/components/cloud/nest-state');
      pending = 'nest-put';
      const put = await import('@/app/components/cloud/nest-put');
      pending = 'nest-seen';
      const seen = await import('@/app/lib/nest/nest-seen');
      return { state, put, seen };
    })();
    loaded.catch(() => {}); // lost the race: its late failure is no page error
    let mods: Awaited<typeof loaded>;
    try {
      mods = await Promise.race([loaded, late]);
    } finally {
      clearTimeout(timer);
    }
    const { attentionReasons, attentionShown, hostRows, hostSwitch, keptHidden, isHomeHost } = mods.state;
    const { nestAreaOfFile } = mods.put;
    const { noteNestAnswer, nestLastRoute } = mods.seen;
    const tt = (k: string) => k;
    const nest = (update: Record<string, unknown> | null, rest = 1) => ({ rest, version: '1.4', update }) as never;
    const up = (o: Record<string, unknown>) => ({ installed: true, mode: 'sofort', available: null, state: 'idle', lastError: null, ...o });
    await ctx.step('attention', async () => {
      const keys = (s: never, full = false) => attentionReasons(s, full, tt).map((r) => r.key);
      const calm = keys(nest(up({})));
      if (calm.length) throw new Error(`a calm Nest has reasons: ${calm.join(', ')}`);
      const failed = keys(nest(up({ state: 'failed', lastError: 'x' })));
      if (failed.join() !== 'failed:x') throw new Error(`a failed update gives ${failed.join()}`);
      const never = keys(nest(up({ mode: 'nie', available: '1.5' })));
      if (never.join() !== 'never:1.5') throw new Error(`a version under „Nie" gives ${never.join()}`);
      if (keys(nest(up({ mode: 'sofort', available: '1.5' }))).length) throw new Error('a version under „Sofort" counts as a reason');
      if (keys(nest(up({}), 0)).join() !== 'rest') throw new Error('rest !== 1 is no reason');
      if (keys(nest(null)).join() !== 'noUpdater') throw new Error('a Nest without updater is no reason');
      if (keys(nest(up({ installed: false }))).join() !== 'noUpdater') throw new Error('installed:false is no reason');
      if (keys(nest(up({})), true).join() !== 'full') throw new Error('a full Nest is no reason');
      const r15 = attentionReasons(nest(up({ mode: 'nie', available: '1.5' })), false, tt);
      const r16 = attentionReasons(nest(up({ mode: 'nie', available: '1.6' })), false, tt);
      if (attentionShown(r15, ['never:1.5'])) throw new Error('the hidden reason still shows');
      if (!attentionShown(r16, ['never:1.5'])) throw new Error('a newer waiting version stays hidden');
      if (keptHidden(['never:1.5', 'full'], ['full']).join() !== 'full') throw new Error('a gone reason stays in the hidden set');
      // 5352: the host under the Nest — rows System / Sicherheitsupdates / Neustart and two reasons.
      const now = Date.parse('2026-11-30T12:00:00Z');
      const day = 24 * 60 * 60 * 1000;
      const host = (o: Record<string, unknown>) => ({ system: 'Debian 12', auto: true, securityPending: 0, securitySince: null, lastUpdateAt: null, reboot: false, at: null, ...o });
      const withHost = (h: Record<string, unknown> | null) => ({ ...(nest(up({})) as object), host: h }) as never;
      const hostKeys = (h: Record<string, unknown> | null) => attentionReasons(withHost(h), false, tt, now).map((r) => r.key);
      if (hostKeys(host({})).length) throw new Error('a calm host gives reasons');
      if (hostKeys(null).length) throw new Error('no host block gives reasons');
      const since4 = new Date(now - 4 * day).toISOString();
      const since2 = new Date(now - 2 * day).toISOString();
      if (hostKeys(host({ securityPending: 3, securitySince: since2 })).length) throw new Error('security updates 2 days old already count');
      if (hostKeys(host({ securityPending: 3, securitySince: since4 })).join() !== `security:${since4}`) throw new Error('security updates 4 days old give no reason');
      if (hostKeys(host({ reboot: true })).join() !== 'reboot') throw new Error('a needed reboot gives no reason');
      const order = attentionReasons({ ...(nest(up({ mode: 'nie', available: '1.5' })) as object), host: host({ securityPending: 1, securitySince: since4, reboot: true }) } as never, false, tt, now).map((r) => r.key.split(':')[0]);
      if (order.join() !== 'never,security,reboot') throw new Error(`the box order is ${order.join()}`);
      const rows = (h: Record<string, unknown> | null) => hostRows(h as never, tt, now);
      if (rows(null).length) throw new Error('rows without a host block');
      const calmRows = rows(host({}));
      if (calmRows.map((r) => r.key).join() !== 'system,security,reboot') throw new Error(`the rows are ${calmRows.map((r) => r.key).join()}`);
      if (calmRows.some((r) => r.warn)) throw new Error('a calm host row warns');
      const busy = rows(host({ securityPending: 3, securitySince: since4, reboot: true }));
      if (!busy.find((r) => r.key === 'security')?.warn || !busy.find((r) => r.key === 'reboot')?.warn) throw new Error('waiting updates or a reboot do not warn');
      if (rows(host({ system: null, auto: null, reboot: null })).length) throw new Error('unknown values still give rows');
      // 5353: the switch „Sicherheitsupdates des Servers" — the real state, pending until the updater acted.
      const sw = (u: Record<string, unknown>, h: Record<string, unknown> | null) => hostSwitch({ ...(nest(up(u)) as object), host: h } as never);
      const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
      if (sw({}, host({}))) throw new Error('a Nest without hostUpdates shows the switch');
      if (sw({ hostUpdates: 'on' }, host({ auto: null }))) throw new Error('a host it cannot set shows the switch');
      if (sw({ installed: false, hostUpdates: 'on' }, host({}))) throw new Error('a Nest without updater shows the switch');
      if (!same(sw({ hostUpdates: 'on' }, host({ auto: true, autoWant: 'on' })), { on: true, pending: false })) throw new Error('on and set: not on and calm');
      if (!same(sw({ hostUpdates: 'off' }, host({ auto: true, autoWant: 'on' })), { on: true, pending: true })) throw new Error('a new wish shows the wish or is not pending');
      if (!same(sw({ hostUpdates: 'off' }, host({ auto: false, autoWant: 'off' })), { on: false, pending: false })) throw new Error('off and set: not off and calm');
      if (!same(sw({ hostUpdates: 'on' }, host({ auto: false, autoWant: 'on', autoError: 'x' })), { on: false, pending: false })) throw new Error('a failed set is not the real state, tappable');
      if (!same(sw({ hostUpdates: 'on' }, host({ auto: true, autoWant: null })), { on: true, pending: false })) throw new Error('an already matching host is pending');
    });
    // 5740 (card 10 10.84): a place on someone else's Nest — „Nest von {Name}",
    // only its own reasons (full, leaving), its end apart from the box, and
    // when it leaves the Nest list by itself.
    // 6590: does my Nest take mail for me — the row „Post" and the box's mail
    // reason from this device's rounds (nest-mail-state.ts). Pure, nothing written.
    await ctx.step('mail', async () => {
      const m = await import('@/app/lib/nest/nest-mail-state');
      const now = Date.now();
      const rec = (o: Partial<{ okAt: number | null; failSince: number | null; refused: boolean; card: boolean }>) => ({ okAt: null, failSince: null, refused: false, card: false, ...o });
      const kind = (r: ReturnType<typeof rec> | null) => m.nestMailView(r, now)?.kind ?? 'none';
      if (kind(null) !== 'none') throw new Error('no round yet must show no row');
      if (kind(rec({ okAt: now - 60_000 })) !== 'taking') throw new Error('a Nest that answered is not „nimmt an"');
      if (kind(rec({ okAt: now - 60_000, failSince: now - m.NEST_MAIL_OFF_AFTER_MS + 60_000 })) !== 'taking') throw new Error('a fail under 30 min already counts as not reached');
      const off = m.nestMailView(rec({ failSince: now - m.NEST_MAIL_OFF_AFTER_MS - 60_000 }), now);
      if (off?.kind !== 'off') throw new Error(`31 min without a round is not „nicht erreicht": ${off?.kind}`);
      if (kind(rec({ okAt: now, refused: true })) !== 'refused') throw new Error('a refusal does not count at once');
      if (kind(rec({ okAt: now, card: true })) !== 'nocard') throw new Error('a missing card does not count at once');
      if (kind(rec({ card: true, failSince: now - m.NEST_MAIL_OFF_AFTER_MS - 1 })) !== 'off') throw new Error('not reached must come before a missing card');
      const keys = (v: ReturnType<typeof m.nestMailView>) => m.nestMailReasons(v, (k) => k, now).map((r) => r.key).join();
      if (keys({ kind: 'taking', okAt: now }) !== '') throw new Error('taking mail is no reason');
      const got = [keys(off), keys({ kind: 'refused' }), keys({ kind: 'nocard' })].join('|');
      if (got !== 'mail:off|mail:refused|mail:nocard') throw new Error(`wrong reason keys: ${got}`);
      for (const k of ['mailRow', 'mailTaking', 'mailOff', 'mailRefused', 'mailNoCard', 'mailReasonOff', 'mailReasonRefused', 'mailReasonNoCard']) {
        if (!i18n.exists(`cloud.nestPage.${k}`)) throw new Error(`text cloud.nestPage.${k} is missing`);
      }
      const since = m.nestMailSinceText(now - 2 * 3_600_000, (k, o) => i18n.t(k, o), now);
      if (!since.includes('2')) throw new Error(`the duration does not name its number: ${since}`);
      // 6632: the card leaves a Nest silent for 30 min once another answered as long without a break.
      const long = now - m.NEST_MAIL_OFF_AFTER_MS - 60_000;
      const keeps = (dead: number | null, okSince?: number) => m.nestsKeepingCard(['AC-DE-AD', 'AC-11-FE'], '11FE', now,
        (id) => (id === 'AC-DE-AD' ? rec({ failSince: dead }) : { ...rec({ okAt: now }), okSince })).join();
      if (keeps(long, long) !== 'AC-11-FE') throw new Error('a Nest silent for 31 min still keeps the card beside one that answers');
      if (keeps(now - 60_000, long) !== 'AC-DE-AD,AC-11-FE') throw new Error('a Nest silent for one minute loses the card');
      if (keeps(long, now - 60_000) !== 'AC-DE-AD,AC-11-FE') throw new Error('the card moves to a Nest that has just come back');
      if (keeps(long) !== 'AC-DE-AD,AC-11-FE') throw new Error('the card moves to a Nest whose steady time is unknown');
      if (keeps(null, long) !== 'AC-DE-AD,AC-11-FE') throw new Error('an answering Nest loses the card');
    });
    await ctx.step('guest', async () => {
      const { boxReasons, guestNestName, guestPlaceGone, guestPlaceOf, leavingDate, leavingUntil } = await import('@/app/components/cloud/nest-state');
      if (guestPlaceOf({ url: 'https://n', deviceId: 'd' } as never)) throw new Error('an own Nest reads as a guest place');
      if (guestPlaceOf({ url: 'https://n', guest: true } as never)) throw new Error('a guest marker without its place id reads as a guest place');
      const g = guestPlaceOf({ url: 'https://n', deviceId: 'd', guest: true, placeId: 'p1', ownerName: ' Prüf-A ' } as never);
      if (!g || g.ownerName !== 'Prüf-A') throw new Error('the owner name is not read from the entry');
      const name = guestNestName(g, (k, o) => i18n.t(k, o));
      if (!name.includes('Prüf-A') || name === 'cloud.nestPage.guestName') throw new Error(`the place is called ${name}`);
      const until = Date.UTC(2027, 0, 1, 10);
      const machine = { ...(nest(null, 0) as object), host: { reboot: true, securityPending: 3, securitySince: '2026-11-01T00:00:00Z' } } as never;
      const keysOf = (s: never, full: boolean) => attentionReasons(s, full, tt, until - 1, g).map((r) => r.key).join();
      if (keysOf(machine, false) !== '') throw new Error(`a guest hears of the owner's machine: ${keysOf(machine, false)}`);
      const ending = { ...(machine as object), leaving: { until } } as never;
      if (keysOf(ending, true) !== `full,leaving:${until}`) throw new Error(`a full, ending place gives ${keysOf(ending, true)}`);
      const box = boxReasons(attentionReasons(ending, true, tt, until - 1, g)).map((r) => r.key).join();
      if (box !== 'full') throw new Error(`the box lists ${box}`);
      if (leavingUntil(ending) !== until || leavingUntil(machine) !== null) throw new Error('the end is not read from the settings');
      if (!/1/.test(leavingDate(until, i18n.language || 'de'))) throw new Error('the end date has no day');
      if (guestPlaceGone('ok', until, null, until - 1)) throw new Error('an ending place goes before its end');
      if (!guestPlaceGone('ok', until, null, until)) throw new Error('an ending place stays after its end');
      if (guestPlaceGone('unauthorized', null, null, until)) throw new Error('a refusal without a seen end takes the place out');
      if (!guestPlaceGone('unauthorized', null, until, until - 1)) throw new Error('a wiped place that was seen ending stays');
      if (guestPlaceGone('unreachable', null, until, until - 1)) throw new Error('an offline owner Nest takes the place out before its end');
      for (const key of ['cloud.nestPage.guestName', 'cloud.nestPage.guestLeaving', 'cloud.nestPage.guestDeleteOn']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
    await ctx.step('kind', async () => {
      const f = (name: string, type: string) => new File([new Uint8Array(1)], name, { type });
      const got = [f('a.jpg', 'image/jpeg'), f('b.mp4', 'video/mp4'), f('c.pdf', 'application/pdf'), f('d.HEIC', '')].map(nestAreaOfFile);
      if (got.join() !== 'photos,videos,documents,photos') throw new Error(`the files go to ${got.join(', ')}`);
    });
    await ctx.step('route', async () => {
      const url = `https://route-${newNonce().toLowerCase()}.invalid:8765/nest/settings`;
      if (nestLastRoute(url) !== null) throw new Error('an address never asked has a way');
      noteNestAnswer(url, Date.now(), 'line');
      if (nestLastRoute(url) !== 'line') throw new Error(`the way reads ${String(nestLastRoute(url))}, not line`);
      for (const home of ['http://192.168.1.5:8765', 'http://10.0.0.2', 'http://nest.local:8765', 'http://[fd00::1]:8765', 'http://nest']) {
        if (!isHomeHost(home)) throw new Error(`${home} does not read as home`);
      }
      for (const pub of ['https://nest.example.com', 'http://8.8.8.8', 'https://[2001:db8::1]']) {
        if (isHomeHost(pub)) throw new Error(`${pub} reads as home`);
      }
    });
    // 6116er: the card „Wartung" on a device not confirmed by EUDI (10.95) — nobody
    // here has such a device at hand; the trust mark is this device's own mirror
    // and stands as before afterwards.
    await ctx.step('locked', async () => {
      const { default: NestMaintenanceCard } = await import('@/app/components/cloud/NestMaintenanceCard');
      const { getDeviceTrust, setDeviceTrust } = await import('@/app/auth/device-trust');
      const was = getDeviceTrust();
      const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:-10000px;top:0;width:360px;visibility:hidden');
      const make = () => [...host.querySelectorAll<HTMLButtonElement>('[data-testid="nest-emergency"] button')]
        .find((b) => (b.textContent ?? '').includes(i18n.t('cloud.nestPage.emergencyMake')));
      const hint = () => (host.textContent ?? '').includes(i18n.t('cloud.nestPage.emergencyLocked'));
      try {
        flushSync(() => root.render(createElement(NestMaintenanceCard, { nestUrl: 'http://nest-view.invalid:8765', onPower: () => {} })));
        await new Promise((r) => setTimeout(r, 50)); // its listeners stand
        if (!make()) flushSync(() => host.querySelector<HTMLButtonElement>('button')?.click());
        if (!make()) throw new Error('„Wartung" zeigt keinen Knopf „Notfall-Code erstellen"');
        flushSync(() => setDeviceTrust(false));
        if (!make()?.disabled || !hint()) throw new Error('ohne EUDI ist „Notfall-Code erstellen" nicht gesperrt');
        flushSync(() => setDeviceTrust(true));
        if (make()?.disabled || hint()) throw new Error('mit EUDI bleibt „Notfall-Code erstellen" gesperrt');
      } finally {
        setDeviceTrust(was);
        done();
      }
    });
    // 6116er: a key ask nobody answered (the line opened 1.3 s later) is asked
    // again after seconds, not after ten minutes. Local: the ask is a stand-in;
    // only an account with a Nest of its own asks at all.
    const { askSeal2 } = await import('@/app/lib/nest/nest-seal2');
    const askedAt = `http://again-${Date.now().toString(36)}.invalid:8765`;
    const asked = { n: 0 };
    const askKey = () => askSeal2(askedAt, async () => { asked.n += 1; return null; }, undefined, 'line');
    await askKey();
    if (asked.n === 0) ctx.skip('again', 'no own Nest on this account');
    else await ctx.step('again', async () => {
      await askKey();
      if ((asked.n as number) !== 1) throw new Error(`ohne Pause gleich wieder gefragt (${asked.n}-mal)`);
      await new Promise((r) => setTimeout(r, 5_500));
      await askKey();
      if ((asked.n as number) !== 2) throw new Error('nach einer Frage ohne Antwort fragt das Gerät das Nest nicht bald wieder nach seinem Schlüssel');
    });
    await ctx.step('words', async () => {
      for (const key of [
        'cloud.add.title', 'cloud.add.groupStorage', 'cloud.add.groupContent', 'cloud.add.ownCloud', 'cloud.add.nestPutLine',
        'cloud.root.inNest', 'cloud.nestPage.stateTitle', 'cloud.nestPage.attentionTitle', 'cloud.nestPage.attentionHide',
        'cloud.nestPage.connectionHome', 'cloud.nestPage.connectionInternet',
        'cloud.nestPage.systemRow', 'cloud.nestPage.securityRow', 'cloud.nestPage.rebootRow', 'cloud.nestPage.rebootReason',
        'cloud.nestPage.hostUpdates', 'cloud.nestPage.hostUpdatesOnHint', 'cloud.nestPage.hostUpdatesOffHint',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      if (i18n.language === 'de' && i18n.exists('cloud.newEntry')) throw new Error('the old menu text „Neu" still stands');
    });
  },
});
