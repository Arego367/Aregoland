import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadFskLevel } from '@/app/lib/child-lock';
import { loadTheme, saveTheme, themesEqual } from '@/app/lib/theme';
import { appCoreStarted, cardsReady, whenCards } from '@/app/lib/core/app-core';
import { isTileReachable, tileForScreen } from '@/app/lib/tile-gate';
import { getAutoLockSettings, isValidPinFormat, setAutoLockSettings, unlockWaitMs } from '@/app/auth/app-lock';

/**
 * 3642cd: the app model runs in the shared core (0.134) — on this device's
 * engine, not only in the gate's browser. The start module stands, the cards
 * module comes after the first paint (0.134.5); the age gate answers from the
 * core (0.134.3); the look round-trips through the core's settings part
 * (2.4.2 light/dark, put back afterwards); the app lock's rules answer from the
 * core (2.8) without switching anything on.
 */
export default scenarioOf({
  id: 'connection.app-core',
  texts: {
    title: 'App-Kern läuft auf dem Gerät',
    steps: {
      core: 'Kern und Karten-Teil geladen',
      age: 'Altersstufe und Kacheln aus dem Kern',
      look: 'Hell/Dunkel speichern und zurückstellen',
      lock: 'Regeln der App-Sperre aus dem Kern',
    },
  },
  timeoutMs: 45_000,
  async run(ctx) {
    await ctx.step('core', async () => {
      if (!appCoreStarted()) throw new Error('the start module of the core is not running');
      await Promise.race([whenCards(), new Promise((r) => setTimeout(r, 30_000))]);
      if (!cardsReady()) throw new Error('the cards module did not load within 30 s');
    });
    await ctx.step('age', async () => {
      const level = loadFskLevel();
      if (![0, 6, 12, 14, 16, 18, 21].includes(level)) throw new Error(`the core gives level ${level}`);
      if (!isTileReachable('calendar')) throw new Error('Alltag (level 0) is closed by the core');
      if (!isTileReachable('settings')) throw new Error('a screen without a tile is closed by the core');
      if (tileForScreen('spaces') !== 'community') throw new Error(`spaces → ${tileForScreen('spaces')}`);
    });
    await ctx.step('look', async () => {
      const before = loadTheme();
      const flipped = before.mode === 'dark' ? 'light' : 'dark';
      try {
        if (!saveTheme({ ...before, mode: flipped })) throw new Error('the core did not store the look');
        const read = loadTheme().mode;
        if (read !== flipped) throw new Error(`stored ${flipped}, read back ${read}`);
      } finally {
        saveTheme(before);
      }
      if (!themesEqual(loadTheme(), before)) throw new Error('the look did not come back as it was');
    });
    await ctx.step('lock', async () => {
      if (!isValidPinFormat('482915') || isValidPinFormat('48a9')) throw new Error('PIN format rule answers wrong');
      const wait = unlockWaitMs();
      if (!(wait >= 0)) throw new Error(`unlock wait ${wait}`);
      const auto = getAutoLockSettings();
      if (!setAutoLockSettings(auto)) throw new Error('the core did not store the auto-lock settings');
      const again = getAutoLockSettings();
      if (JSON.stringify(again) !== JSON.stringify(auto)) throw new Error(`auto-lock ${JSON.stringify(auto)} read back ${JSON.stringify(again)}`);
    });
  },
});
