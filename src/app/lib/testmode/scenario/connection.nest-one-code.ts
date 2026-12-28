import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

/**
 * 5927o (card 10 10.88): pairing a Nest with ONE code, as this device reads it —
 * local only, nothing sent. `code`: the 12 characters as the Nest's terminal
 * prints them (6 – 6, spaced, lower case, a plain dash) are a Nest code for
 * „Gerät verbinden“ (5927m); six, thirteen, a device code or a sentence are not.
 * `name`: the name a Nest's row in „Wolke → Geräte“ shows (5927n) — „Nest
 * (aregohome)“ as „aregohome“, a given name as it is, else the host, nothing
 * usable none; 6592: one Nest has one name — `shownNestName` (Wolke card,
 * Nest page, Geräte row, notice) gives the remembered name while the Nest does
 * not answer, the same as online, „Nest“ when none is known, never its address.
 * `mode` (10.12): a Nest without a choice keeps („Behalten“), a
 * Nest set to „Nur Vorschau“ mirrors — on a made-up device row. `words`: the
 * page's texts stand, and the dropped dialog, the Code A readout and
 * „5 Minuten“ are gone. 10.26 is the pairing code read in `code`; the take-over
 * (10.87) runs in `connection.nest-takeover`.
 */
export default scenarioOf({
  id: 'connection.nest-one-code',
  texts: {
    title: 'Nest mit einem Code verbinden',
    steps: {
      code: 'Nest-Code in „Gerät verbinden“ erkennen',
      name: 'Name des Nests in der Geräte-Liste',
      mode: 'Nest behält ohne Wahl, „Nur Vorschau“ gilt',
      words: 'Texte von „Nest hinzufügen“',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const { nestCodeFromText } = await import('@/app/lib/nest/nest-pair-open');
    const { nestNameFrom } = await import('@/app/lib/nest/nest-name');
    await ctx.step('code', async () => {
      for (const typed of ['K 7 P 2 Q X \u2013 9 D M R 4 T', 'k7p2qx9dmr4t', ' K7P2QX-9DMR4T\n']) {
        if (nestCodeFromText(typed) !== 'K7P2QX9DMR4T') throw new Error(`„${typed}" is not read as a Nest code`);
      }
      for (const no of ['K7P2QX', 'K7P2QX9DMR4TA', 'K7P2QX9DMR40', 'AG1dQ2hlY2tzdW1tZWQtZGV2aWNlLWNvZGU', 'Hallo Welt', '']) {
        if (nestCodeFromText(no) !== null) throw new Error(`„${no}" is taken as a Nest code`);
      }
    });
    await ctx.step('name', async () => {
      const cases: Array<[{ name?: string; host?: string }, string | null]> = [
        [{ name: 'Nest (aregohome)', host: 'aregohome' }, 'aregohome'],
        [{ name: '  Speicher im Keller ', host: 'pi' }, 'Speicher im Keller'],
        [{ name: '', host: ' aregohome ' }, 'aregohome'],
        [{ name: '   ' }, null],
      ];
      for (const [info, want] of cases) {
        const got = nestNameFrom(info);
        if (got !== want) throw new Error(`${JSON.stringify(info)} shows as ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
      }
      // 6592: one name for one Nest — Wolke card, Nest page, Geräte row and its
      // notice all read `shownNestName`: what the Nest says now, else the name
      // remembered here, else „Nest“; never its address, also while it does not
      // answer. A made-up Nest id, its remembered name forgotten again after.
      const { shownNestName, rememberNestName } = await import('@/app/lib/nest/nest-name');
      const { forgetPeerDeviceNames } = await import('@/app/lib/peer-device-names');
      const fallback = i18n.t('settings.deviceArtNest');
      const id = 'AC-6592-TEST-NEST';
      const address = 'http://nest-6592000000000000.local:8765';
      try {
        // 6684: a run cut off between remember and `finally` (a page renewal
        // on iOS) leaves the name behind; start from a forgotten id.
        forgetPeerDeviceNames([id]);
        if (shownNestName(id, null, fallback) !== fallback) throw new Error(`an unknown Nest that does not answer shows ${JSON.stringify(shownNestName(id, null, fallback))}, not „${fallback}"`);
        rememberNestName(id, nestNameFrom({ name: 'Nest (aregohome)' }));
        const offline = shownNestName(id, null, fallback);
        if (offline !== 'aregohome') throw new Error(`a Nest that does not answer shows ${JSON.stringify(offline)}, not its remembered name „aregohome"`);
        const online = shownNestName(id, 'Nest (aregohome)', fallback);
        if (online !== offline) throw new Error(`the same Nest reads ${JSON.stringify(online)} online and ${JSON.stringify(offline)} offline`);
        if (shownNestName(id, '   ', fallback) !== 'aregohome') throw new Error('an empty name the Nest reports hides the remembered one');
        for (const shown of [offline, online, shownNestName(null, null, fallback)]) {
          if (shown === address || /:\/\/|\.local\b|:\d{2,5}\b/.test(shown)) throw new Error(`a Nest is shown by its address: ${shown}`);
        }
      } finally {
        forgetPeerDeviceNames([id]);
      }
    });
    await ctx.step('mode', async () => {
      const { resolveCloudDeviceMode } = await import('@/app/auth/identity');
      const { deriveKeepMode } = await import('@/app/lib/device-keep-mode');
      const nest = {
        deviceId: 'AC-5927-TEST-NEST', isSeparated: false, createdAt: '2026-12-01T08:00:00.000Z',
        lastSeenAt: '2026-12-06T08:00:00.000Z', online: false, hasAttestation: false, isStorageDevice: true,
      };
      const kept = resolveCloudDeviceMode(nest);
      if (kept !== 'storage' || deriveKeepMode(undefined, kept) !== 'keep') throw new Error(`a Nest without a choice reads ${kept}`);
      const chosen = resolveCloudDeviceMode({ ...nest, cloudDeviceMode: 'mirror' });
      if (chosen !== 'mirror' || deriveKeepMode('mirror', chosen) !== 'preview') throw new Error(`a Nest set to „Nur Vorschau" reads ${chosen}`);
    });
    await ctx.step('words', async () => {
      for (const key of [
        'settings.nestAddHint', 'settings.nestAddEnterHint', 'settings.nestAddWaiting', 'settings.nestAddInvalid',
        'settings.nestAddUnconfirmed', 'settings.deviceArtNest', 'settings.deviceAddPasteWhy', 'settings.deviceAddPasteHint',
      ]) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
      for (const gone of ['settings.nestAddConfirmTitle', 'settings.nestAddCodeATitle']) {
        if (i18n.exists(gone)) throw new Error(`the dropped text ${gone} still stands`);
      }
      if (i18n.language === 'de') {
        for (const key of ['settings.nestAddHint', 'settings.nestAddInvalid', 'settings.nestAddEnterHint']) {
          if (/Code A|5 Minuten/.test(i18n.t(key))) throw new Error(`${key} still names Code A or 5 Minuten`);
        }
        if (/Nest/.test(i18n.t('settings.deviceAddPasteWhy'))) throw new Error('„Code einfügen statt scannen" still sends a Nest there');
      }
    });
  },
});
