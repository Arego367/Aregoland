import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { dropLocal, readLocal } from '@/app/lib/local-store';
import { isTileReachable } from '@/app/lib/tile-gate';
import { DASHBOARD_COLUMNS_EVENT, DASHBOARD_COLUMNS_PREFIX, DASHBOARD_TILES_EVENT, DASHBOARD_TILES_PREFIX, loadDashboardColumns, loadDashboardTilePrefs, resetDashboardTilePrefs, saveDashboardColumns, saveDashboardTilePrefs } from '@/app/lib/dashboard-tiles';
import { START_SCREEN_KEY, savedStartScreen, saveStartScreen, startScreenAtBoot, storedStartScreen } from '@/app/lib/start-screen';

/**
 * 3733d (card 3, whole card): the start page's stored choices run in the
 * core's start module (card 0.134.5) — this device's tile order and
 * visibility, the column count and its own start screen read back as saved,
 * each change is announced so an open start page follows at once, a stored
 * start screen opens only through the tile gate, an old name means its screen
 * of today, and a name every JavaScript object inherits (`constructor`) leads
 * to the start page, nowhere else. Everything is put back as it was; nothing
 * leaves the device.
 */
export default scenarioOf({
  id: 'connection.dashboard',
  texts: {
    title: 'Startseite: Kacheln und Start-Bildschirm',
    steps: {
      tiles: 'Kachel ausgeblendet und verschoben gespeichert',
      columns: 'Spaltenzahl gespeichert',
      start: 'Start-Bildschirm nur durch die Sperre',
      names: 'Alte und fremde Namen führen nicht in die Irre',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    const device = loadIdentity()?.deviceId ?? '';
    const tilesBefore = loadDashboardTilePrefs();
    const tilesStored = readLocal(DASHBOARD_TILES_PREFIX + device) !== null;
    const colsBefore = loadDashboardColumns();
    const colsStored = readLocal(DASHBOARD_COLUMNS_PREFIX + device) !== null;
    const startBefore = savedStartScreen();
    let tilesAnnounced = 0;
    let colsAnnounced = 0;
    const countTiles = () => { tilesAnnounced++; };
    const countCols = () => { colsAnnounced++; };
    window.addEventListener(DASHBOARD_TILES_EVENT, countTiles);
    window.addEventListener(DASHBOARD_COLUMNS_EVENT, countCols);
    try {
      await ctx.step('tiles', async () => {
        if (!device) throw new Error('no identity on this device — the start page stores per device');
        if (tilesBefore.length < 2) throw new Error(`only ${tilesBefore.length} tiles on the start page`);
        const last = tilesBefore[tilesBefore.length - 1];
        const hidden = tilesBefore[0].id;
        const rest = tilesBefore.slice(0, -1).map((p) => (p.id === hidden ? { ...p, visible: false } : p));
        saveDashboardTilePrefs([last, ...rest]);
        const read = loadDashboardTilePrefs();
        if (read[0]?.id !== last.id) throw new Error(`${last.id} moved first, read back first: ${read[0]?.id}`);
        if (read.find((p) => p.id === hidden)?.visible !== false) throw new Error(`${hidden} hidden, read back visible`);
        if (read.length !== tilesBefore.length) throw new Error(`${tilesBefore.length} tiles saved, ${read.length} read back`);
        if (tilesAnnounced < 1) throw new Error('the save was not announced — an open start page would not follow');
      });
      await ctx.step('columns', async () => {
        const other = colsBefore === 2 ? 3 : 2;
        saveDashboardColumns(other);
        const read = loadDashboardColumns();
        if (read !== other) throw new Error(`${other} columns saved, ${read} read back`);
        if (colsAnnounced < 1) throw new Error('the column count was not announced');
      });
      await ctx.step('start', async () => {
        if (!saveStartScreen('calendar')) throw new Error('the start screen „calendar" did not land in the store');
        if (storedStartScreen() !== 'calendar') throw new Error(`stored „calendar", read back ${String(storedStartScreen())}`);
        const atBoot = startScreenAtBoot(isTileReachable);
        const want = isTileReachable('calendar') ? 'calendar' : 'dashboard';
        if (atBoot.screen !== want) throw new Error(`the start with this device's gate opens ${atBoot.screen}, the gate says ${want}`);
        const shut = startScreenAtBoot(() => false);
        if (shut.screen !== 'dashboard' || shut.chosen) throw new Error(`with every tile shut the start opens ${shut.screen}`);
      });
      await ctx.step('names', async () => {
        saveStartScreen('community');
        if (storedStartScreen() !== 'spaces') throw new Error(`the old name „community" reads as ${String(storedStartScreen())}, not „spaces"`);
        saveStartScreen('constructor');
        const odd = startScreenAtBoot(() => true);
        if (odd.screen !== 'dashboard' || odd.chosen) throw new Error(`a stored „constructor" opens ${odd.screen}`);
        if (savedStartScreen() !== 'constructor') throw new Error(`a stored „constructor" was written over with ${String(savedStartScreen()).slice(0, 40)}`);
      });
    } finally {
      window.removeEventListener(DASHBOARD_TILES_EVENT, countTiles);
      window.removeEventListener(DASHBOARD_COLUMNS_EVENT, countCols);
      if (tilesStored) saveDashboardTilePrefs(tilesBefore);
      else resetDashboardTilePrefs();
      if (colsStored) saveDashboardColumns(colsBefore);
      else {
        dropLocal(DASHBOARD_COLUMNS_PREFIX + device);
        window.dispatchEvent(new CustomEvent(DASHBOARD_COLUMNS_EVENT));
      }
      if (startBefore === null) dropLocal(START_SCREEN_KEY);
      else saveStartScreen(startBefore);
    }
  },
});
