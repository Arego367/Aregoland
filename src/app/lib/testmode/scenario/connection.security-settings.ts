import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { hasTauriAndroidShell } from '@/app/lib/native/bridge';
import { loadIdentity } from '@/app/auth/identity';
import i18n from '@/i18n/i18n';
import { isChildLocked } from '@/app/lib/child-lock';
import { whenCards } from '@/app/lib/core/app-core';
import { AUTO_LOCK_MAX_IDLE_MS, AUTO_LOCK_MIN_IDLE_MS, getAutoLockSettings } from '@/app/auth/app-lock';
import { getSecurityLockSettings } from '@/app/auth/security-lock';
import { deviceKeyProtection } from '@/app/auth/device-key-protection';
import { areLinksAllowed, isLinksLockedByGuardian } from '@/app/lib/allow-links';

/**
 * 4944i (cards 2.4.44, 2.4.46, 2.8, 2.8.6): Einstellungen › Sicherheit as read
 * on this device — nothing is switched, so a real device keeps its own locks.
 * `locks`: the connection locks and the auto-lock read as values the page can
 * show (booleans, a window above 0, the idle time inside its bounds); `key`:
 * the device-key notice has one of its seven states for this device's
 * identity; `links`: „Links anklickbar machen" reads, and it is locked exactly
 * for a child (2.4.46); `words`: the four group heads of Fassung 2 have their
 * text, and the dropped notice „Zum Aufheben …" is gone.
 */
export default scenarioOf({
  id: 'connection.security-settings',
  texts: {
    title: 'Sicherheits-Einstellungen lesen',
    steps: {
      locks: 'Sperren und Zeiten',
      key: 'Hinweis zum Geräte-Schlüssel',
      links: 'Links anklickbar machen',
      words: 'Texte der Gruppen',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    await ctx.step('locks', async () => {
      const sec = getSecurityLockSettings();
      for (const k of ['offlineLockEnabled', 'lastContactLockEnabled', 'lastContactEudiEnabled'] as const) {
        if (typeof sec[k] !== 'boolean') throw new Error(`${k} reads ${String(sec[k])}`);
      }
      if (!(sec.lastContactWindowMs > 0)) throw new Error(`the window without connection reads ${sec.lastContactWindowMs}`);
      const auto = getAutoLockSettings();
      if (typeof auto.idleEnabled !== 'boolean' || typeof auto.lockOnBackground !== 'boolean') throw new Error('the auto-lock switches do not read');
      if (!(auto.idleMs >= AUTO_LOCK_MIN_IDLE_MS && auto.idleMs <= AUTO_LOCK_MAX_IDLE_MS)) throw new Error(`the idle time ${auto.idleMs} is outside its bounds`);
    });
    await ctx.step('key', async () => {
      const me = loadIdentity();
      if (!me) throw new Error('no identity on this device');
      const state = deviceKeyProtection(me, hasTauriAndroidShell());
      const known = ['chip-unlock', 'chip-locked', 'chip', 'keystore-unconfirmed', 'passkey', 'software-android', 'software'];
      if (!state || !known.includes(state)) throw new Error(`the key notice has no state (${String(state)})`);
    });
    await ctx.step('links', async () => {
      if (typeof areLinksAllowed() !== 'boolean') throw new Error('„Links anklickbar machen" does not read');
      if (isLinksLockedByGuardian() !== isChildLocked()) throw new Error('the links switch is locked for someone who is not a child, or open for a child');
    });
    await ctx.step('words', async () => {
      for (const key of [
        'appLock.settingsGroupTitle', 'settings.securityLockOfflineGroupTitle', 'settings.unlockSecretTitle',
        'settings.linksGroupTitle', 'appLock.settingsAutoIdleAfterTimeRow', 'settings.selfLockTitle', 'settings.allowLinksRow',
      ]) {
        // `t` never hands back the bare key: a missing one is humanized
        // („Self lock notice"), so only `exists` tells there and gone apart.
        if (!i18n.exists(key) || !i18n.t(key)) throw new Error(`no text for ${key}`);
      }
      if (i18n.exists('settings.selfLockNotice')) throw new Error('the dropped notice „Zum Aufheben …" is back');
    });
  },
});
