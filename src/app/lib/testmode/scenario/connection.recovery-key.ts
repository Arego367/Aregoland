import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';

/**
 * 5356t (card 10 10.86, 10.22): the recovery key of the Konto-Rettung page on
 * this device — local only, nothing stored or sent. `key`: a new key has 7
 * words and a QR text; the words as the page shows them („Ahorn · Fähre …")
 * and the QR text both open to the key's fingerprint. `copy`: a copy sealed
 * to the key opens with the shown words and with the QR text to what was
 * sealed; another key's words open nothing. `renew` (5356cp): the old
 * key's words sign a new key that the account record takes at once; without
 * that signature, or signed by another key, it is not taken. `words`: the
 * page's texts stand. `ask` (5356cq): the „warst du das?" window's texts
 * with date and time, and it follows both questions. `unlock` (5356cr): a
 * suspended device opens with the key's words (4 letters each) or its QR text,
 * not with another key's. Argon2id runs of 64 MiB
 * each — once a day.
 */
export default scenarioOf({
  id: 'connection.recovery-key',
  texts: {
    title: 'Wiederherstellungs-Schlüssel der Konto-Rettung',
    steps: {
      key: 'Neuer Schlüssel: Wörter und QR-Code öffnen ihn',
      copy: 'Kopie geht mit dem Schlüssel auf, mit einem anderen nicht',
      renew: 'Neuer Schlüssel gilt mit der Unterschrift des alten, sonst nicht',
      ask: 'Fenster „warst du das?“ auf den anderen Geräten',
      unlock: 'Stillgelegtes Gerät geht mit den Wörtern oder dem QR-Code auf, mit fremdem nicht',
      words: 'Texte der Seite',
    },
  },
  timeoutMs: 180_000,
  async run(ctx) {
    const rk = await import('@/app/lib/crypto/recovery-key');
    let key: Awaited<ReturnType<typeof rk.newRecoveryKey>> | null = null;
    await ctx.step('key', async () => {
      key = await rk.newRecoveryKey();
      if (key.words.length !== 7 || !key.qr) throw new Error(`${key.words.length} words, QR text ${key.qr ? 'set' : 'missing'}`);
      const shown = rk.recoveryWordsShown(key.words);
      if (shown.split(' · ').length !== 7) throw new Error(`the page shows ${shown.split(' · ').length} words`);
      const byWords = await rk.openRecoveryKey(shown, key.record);
      const byQr = await rk.openRecoveryKey(key.qr, key.record);
      if (byWords.fingerprint !== key.fingerprint || byQr.fingerprint !== key.fingerprint) throw new Error('the shown words or the QR text open another key');
    });
    await ctx.step('copy', async () => {
      if (!key) throw new Error('no key');
      const content = JSON.stringify({ v: 1, account_secret: 'scenario-secret', nest: ['https://nest.example:8765'], profile: 'main' });
      const blob = await rk.sealRecoveryCopy(key.publicKey, content);
      if (await rk.openRecoveryCopy(rk.recoveryWordsShown(key.words), key.record, blob) !== content) throw new Error('the shown words do not open the copy');
      if (await rk.openRecoveryCopy(key.qr, key.record, blob) !== content) throw new Error('the QR text does not open the copy');
      const other = await rk.newRecoveryKey();
      let opened = true;
      try { await rk.openRecoveryCopy(other.words.join(' '), key.record, blob); } catch { opened = false; }
      if (opened) throw new Error('another key opens the copy');
      // 5931d/e: every copy is form 2 (16478 bytes), and the content the
      // core builds carries guardians, the account key and the profiles.
      const size = atob(blob.replace(/-/g, '+').replace(/_/g, '/')).length;
      if (size !== 16478) throw new Error(`the copy is ${size} bytes, not 16478`);
      const { queryCard, whenCards, CoreCard } = await import('@/app/lib/core/app-core');
      await whenCards();
      const jwk = { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' };
      const built = queryCard<string | null>(CoreCard.Account, { recovery: { q: 'copy', secret: 'scenario-secret', nest: ['https://nest.example:8765'],
        guardians: ['scenario-guardian'], accountKey: jwk,
        identities: [{ id: 'scenario-profile', profile_root: 'root', account_secret: 'p-secret', recovery_jwk: jwk, nickname: 'P', created_at: '', hidden: false }] } });
      if (!built) throw new Error('the core built no content');
      const wide = await rk.sealRecoveryCopy(key.publicKey, built);
      const { readRecoveryCopyContent } = await import('@/app/auth/recovery-copy-deposit');
      const back = await readRecoveryCopyContent(await rk.openRecoveryCopy(key.qr, key.record, wide));
      if (back?.v !== 2 || back.guardian_ids?.[0] !== 'scenario-guardian' || back.account_recovery_jwk?.d !== 'd' || back.identities?.[0]?.profile_root !== 'root') {
        throw new Error(`the widened content came back as ${JSON.stringify(back)?.slice(0, 120)}`);
      }
    });
    await ctx.step('renew', async () => {
      // 5356cp „Neu vergeben" with the old key, on records built here — the
      // account's own record is neither read nor written.
      if (!key) throw new Error('no key');
      const { mayReplaceAccountProof } = await import('@/app/auth/account-proof-fp');
      const old = { v: 2 as const, fp: key.fingerprint, pub: key.publicKey, kdf: key.record, links: [] };
      const next = await rk.newRecoveryKey();
      const link = await rk.signRecoverySuccessor(rk.recoveryWordsShown(key.words), key.record, next.fingerprint);
      if (link.fingerprint !== key.fingerprint) throw new Error('the old words sign as another key');
      const successor = { v: 2 as const, fp: next.fingerprint, pub: next.publicKey, kdf: next.record, links: [{ pub: link.pub, sig: link.sig }] };
      if (!(await mayReplaceAccountProof(old, successor))) throw new Error('a new key signed by the old one is not taken');
      if (await mayReplaceAccountProof(old, { ...successor, links: [] })) throw new Error('a new key without the old one\'s signature is taken at once');
      const stranger = await rk.newRecoveryKey();
      const foreign = await rk.signRecoverySuccessor(stranger.qr, stranger.record, next.fingerprint);
      if (foreign.fingerprint === key.fingerprint) throw new Error('another key reads as the account\'s');
      if (await mayReplaceAccountProof(old, { ...successor, links: [{ pub: foreign.pub, sig: foreign.sig }] })) throw new Error('a new key signed by another key is taken');
    });
    await ctx.step('ask', async () => {
      // 5356cq: the „warst du das?" window on the other devices — its texts with
      // date and time filled in, and it follows both kinds of question. Nothing
      // of the person's is read or answered.
      const ra = await import('@/app/auth/recovery-ask');
      const { RECOVERY_COPY_REQUESTS_EVENT } = await import('@/app/auth/recovery-copy-requests');
      const { ACCOUNT_PROOF_PENDING_EVENT } = await import('@/app/auth/account-proof-pending');
      const events: readonly string[] = ra.RECOVERY_ASK_EVENTS;
      for (const e of [RECOVERY_COPY_REQUESTS_EVENT, ACCOUNT_PROOF_PENDING_EVENT]) {
        if (!events.includes(e)) throw new Error(`the window does not follow ${e}`);
      }
      const copy = i18n.t('settings.recoveryAskCopyBody', { date: '11. Dezember', time: '14:05' });
      if (!copy.includes('11. Dezember') || !copy.includes('14:05')) throw new Error(`the copy question lacks date or time: „${copy}"`);
      const key = i18n.t('settings.recoveryAskKeyBody', { date: '11. Dezember' });
      if (!key.includes('11. Dezember')) throw new Error(`the key question lacks its date: „${key}"`);
      for (const k of ['settings.recoveryAskKeyTitle', 'settings.recoveryAskCopyTitle', 'settings.recoveryAskYes', 'settings.recoveryAskNo', 'settings.recoveryAskNoFailed']) {
        const text = i18n.t(k);
        if (!text || text === k) throw new Error(`no text for ${k}`);
      }
    });
    await ctx.step('unlock', async () => {
      // 5356cr: a device suspended with the recovery key opens with its 7 words
      // (4 letters each are enough, any case and separators) or its QR text,
      // compared against the fingerprint the flag carried — the same call as
      // the locked screen (`openRecoveryKey` under the flag's record). Another
      // key's code does not open. No lock is set and nothing is sent.
      if (!key) throw new Error('no key');
      const short = key.words.map((w) => w.slice(0, 4).toUpperCase()).join('-');
      if ((await rk.openRecoveryKey(short, key.record)).fingerprint !== key.fingerprint) throw new Error('the first 4 letters of each word do not open');
      if ((await rk.openRecoveryKey(key.qr, key.record)).fingerprint !== key.fingerprint) throw new Error('the key\'s QR text does not open');
      const stranger = await rk.newRecoveryKey();
      if ((await rk.openRecoveryKey(stranger.qr, key.record)).fingerprint === key.fingerprint) throw new Error('another key\'s QR code opens');
      for (const k of ['settings.deviceSuspendedKeyHint', 'settings.deviceSuspendedKeyLabel', 'settings.unlockTruthKey', 'settings.deviceSuspendNeedsKey', 'settings.deviceSuspendKeyHint', 'settings.deviceSuspendedNoteKeyDesc', 'settings.nestRecoveryOldScan']) {
        const text = i18n.t(k);
        if (!text || text === k) throw new Error(`no text for ${k}`);
      }
    });
    await ctx.step('words', async () => {
      for (const k of [
        'settings.nestRecoveryKeyHint', 'settings.nestRecoveryKeyLabel', 'settings.nestRecoveryKeyQrHint', 'settings.nestRecoveryKeyWordsHint',
        'settings.nestRecoveryKeyOnce', 'settings.nestRecoveryKeyGone', 'settings.nestRecoveryAsWords', 'settings.nestRecoveryAsQr',
        'settings.nestRecoveryCopyOkHint', 'settings.nestRecoveryStore', 'settings.nestRecoveryRemoveTitle', 'qrScreen.saveAsImage', 'common.print',
        'settings.nestRecoveryRenewTitle', 'settings.nestRecoveryOldTitle', 'settings.nestRecoveryOldWordsTitle', 'settings.nestRecoveryNoOldTitle',
        'settings.nestRecoveryNoOldBody', 'settings.nestRecoveryWaitTitle', 'settings.nestRecoveryWithdraw', 'settings.nestRecoveryStoppedTitle',
        'settings.nestRecoveryRenewWrong', 'settings.nestRecoveryRenewWrongQr', 'settings.nestRecoveryRenewWaiting', 'settings.nestRecoveryRenewStopped',
      ]) {
        const text = i18n.t(k);
        if (!text || text === k) throw new Error(`no text for ${k}`);
      }
    });
  },
});
