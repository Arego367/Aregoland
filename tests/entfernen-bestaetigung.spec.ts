import { test, expect, type Page } from '@playwright/test';
import { setFskVerified, waitForOwnAccount, waitForSeededSpace } from './seed-account';

/**
 * Der zweistufige Entfernen-Knopf überlebt den laufenden Abgleich (1292).
 *
 * WAS HIER ZUGESICHERT WIRD — und was ausdrücklich nicht:
 * Zugesichert ist, dass ein BEGONNENER Rauswurf nicht verlorengeht, weil die
 * Liste die Zeile zwischendurch ab- und wieder aufbaut. Der Merker „scharf"
 * hängt seit 1292 an der Kennung des Eintrags (`entryId`) statt am Leben der
 * Zeile; genau das wird hier gemessen. Nicht zugesichert ist irgendein
 * Zeitverhalten des Browsers oder wie schnell ein Mensch klickt — die Frist
 * bleibt bei 3 s und wurde nicht angehoben (das war die ausdrückliche Vorgabe:
 * der Riegel gehört an die Stelle, an der der Zustand verlorenging).
 *
 * WARUM DIE PRÜFUNGEN AM ERGEBNIS HÄNGEN UND NICHT AN EINER BESCHRIFTUNG:
 * Ob der Knopf „scharf" ist, sieht man am ehesten an seinem Namen („Wirklich
 * entfernen?"). Ein Lauf, der darauf zeigt, wird aber rot, sobald jemand den
 * Text oder den Sprach-Schlüssel umbenennt — obwohl die Zusicherung hält. Hier
 * wird darum gemessen, was der Mensch WILL: nach dem Neuaufbau der Zeile
 * genügt EIN weiterer Druck, und das Mitglied ist aus dem Haus. Das hält jede
 * Umbenennung aus und fällt trotzdem bei jedem Rückfall durch.
 * Der Knopf selbst wird aus demselben Grund über die Struktur gefunden (der
 * Aufklapp-Knopf trägt `aria-expanded`, der Papierkorb nicht), nicht über Text.
 *
 * GEMESSEN gegen b311c21f, auf einer eigenen Bühne auf dem BAU-SERVER (dort läuft
 * das Gate; nicht im geteilten Checkout, der Bühnen-Ordner ist danach entfernt).
 * Je Mutant vorher im Baum belegt und danach zurückgedreht:
 *  - Heiler Stand: 12 von 12 Läufen grün unter Gate-Bedingungen (CI=1), davon 4
 *    unter load average 12,5 — ~30 s, unter Last ~58 s, in keinem Lauf ein Retry
 *    nötig. Auf dem Arbeitsplatz zusätzlich 5 von 5 grün.
 *  - Rückfall auf den Zustand IN der Zeile (`useState` statt `entryId`-Merker,
 *    also der Stand vor 1292): 2 von 2 Läufen rot, und zwar beide
 *    Neuaufbau-Prüfungen.
 *  - Merker global statt am Eintrag (fester Schlüssel `"alle"`): rot — und zwar
 *    genau bei „Scharf ist immer nur die eine Zeile".
 *  - Frist läuft nie ab (`CONFIRM_MS * 1000`): rot bei „Nach der Frist".
 *  - REINE UMBENENNUNG, muss GRÜN bleiben: Sprach-Schlüssel des Knopfes samt
 *    Texten getauscht (`common.delete` → `common.rauswurf` „Weg damit",
 *    `calendar.confirmDelete` → `calendar.rauswurfNachfrage`). Der Mutant griff
 *    nachweislich — im DOM trug der Papierkorb „Weg damit", eigens nachgesehen,
 *    weil ein grüner Lauf unter einem Mutanten, der gar nicht greift, nichts
 *    belegt. Alle sechs Prüfungen blieben grün.
 *
 *
 * NACHGEMESSEN, zweimal, weil je ein fremder Commit ein Modul angefasst hat,
 * durch das dieser Lauf geht — jedes Mal auf einer eigenen Bühne an DIESEM Stand
 * samt Fix, nicht im geteilten Checkout:
 *  - nach 69a009c8 (SpacesScreen.tsx): heiler Stand 3 von 3 grün, Mutant
 *    „Rückfall auf den Zustand in der Zeile" wieder rot mit genau denselben zwei
 *    Prüfungen.
 *  - gegen 5ef1526c, dem heutigen Stamm (App.tsx durch 856beaf9 angefasst — der
 *    Lauf geht durch die App-Wurzel, also gilt die Regel auch dafür): heiler
 *    Stand 3 von 3 grün, je ~31 s. Derselbe Mutant, vorher im Baum belegt
 *    (`setConfirmingDelete` 4×, `armedTimers` und `useSyncExternalStore` je 0×):
 *    rot, und zwar genau die beiden Neuaufbau-Prüfungen, die vier übrigen grün.
 * Rot war der Mutant beide Male durch ALLE DREI CI-Versuche — die Gate-Retries
 * decken einen echten Bruch also nicht zu.
 *
 * WAS DIE ERSTE PRÜFUNG NICHT IST: ein Unterscheider. „Zwei Drücke im normalen
 * Abstand" ist auch mit dem KAPUTTEN Stand grün — in diesem Fenster baut der
 * Aufbau die Zeile nicht neu auf, der Befund von 1197ad entsteht darin also gar
 * nicht. Sie steht als Wache gegen einen ANDEREN Rückfall (der Knopf verlangt
 * plötzlich einen echten Doppelklick). Gemessen wird 1292 durch die beiden
 * Neuaufbau-Prüfungen.
 *
 * WARUM DER LAUF IM GATE `CI=1` BRAUCHT: ohne die Gate-Retries fiel er auf dem
 * Bau-Server 2 von 21 Mal um — beide Male ein Zeitablauf im GEMEINSAMEN
 * Seed-Helfer (`waitForSeededSpace`, 20 s auf die Übersichts-Kachel) auf einem
 * langsamen Lauf, kein Befund über diesen Knopf. Das Gate setzt CI=1 selbst; wer
 * diese Datei von Hand fährt, braucht es davor.
 */

const SPACE_ID = `test-space-entfernen-${Date.now()}`;

function buildSpace(ownerId: string) {
  const now = new Date().toISOString();
  return {
    id: SPACE_ID,
    name: 'Rauswurf Test',
    description: 'Test',
    template: 'club',
    color: 'from-blue-600 via-purple-600 to-indigo-700',
    founderId: ownerId,
    createdAt: now,
    visibility: 'private',
    fsk: 18,
    members: [
      { deviceId: ownerId, displayName: 'Aras', role: 'founder', roles: ['founder'], joinedAt: now },
      // Gast — steht im Wartebereich „Wartet auf Rollen-Zuweisung". Genau die
      // Lage, in der der Tester den Befund gemessen hat (Szenario 13).
      { deviceId: 'user-berta', displayName: 'Berta', role: 'guest', roles: ['guest'], joinedAt: now },
      { deviceId: 'user-carl', displayName: 'Carl', role: 'admin', roles: ['admin'], joinedAt: now },
    ],
    removedMembers: [],
    posts: [],
    channels: [{
      id: `ch-global-${SPACE_ID}`, spaceId: SPACE_ID, name: 'Global', isGlobal: true,
      readRoles: ['founder', 'admin', 'guest'], writeRoles: ['founder', 'admin'],
      public: true, createdAt: now, unreadCount: 0,
    }],
    rooms: [],
    customRoles: [],
    tags: [],
    features: {
      channels: true, rooms: true, tasks: true, events: true, news: true, timetable: true,
      absence: true, customRoles: true, fsk: true, publicVisibility: true, identityRule: true,
    },
  };
}

async function seedAndOpenMembers(page: Page): Promise<void> {
  await page.route('**/whoami/**', route => route.abort());
  await page.goto('/');
  await page.waitForLoadState('domcontentloaded');
  // Auf den ECHTEN Zustand warten, nicht auf die Uhr (siehe tests/seed-account.ts).
  const ownerId = await waitForOwnAccount(page);
  const space = buildSpace(ownerId);
  await page.evaluate(({ space }) => {
    localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
    localStorage.setItem('aregoland_spaces_order', JSON.stringify([space.id]));
  }, { space });
  await setFskVerified(page);
  await page.reload();
  await waitForSeededSpace(page, SPACE_ID);
  await page.locator('text=Haus').first().click();
  await page.getByText('Rauswurf Test').first().click();
  await page.getByText('Mitglieder', { exact: true }).first().click();
  await expect(page.getByText('Berta', { exact: true }).first()).toBeVisible();
}

/**
 * Legt den Papierkorb-Knopf der Zeile eines Mitglieds in `window.__watched` ab
 * und gibt seinen Mittelpunkt zurück.
 *
 * Gefunden wird er über die STRUKTUR der Kopfzeile (0.1.36): der Aufklapp-Knopf
 * trägt `aria-expanded`, die Rand-Zonen tragen es nicht. Kein Text, keine
 * Beschriftung — die dürfen sich ändern, ohne dass dieser Lauf etwas dazu sagt.
 */
async function grabTrash(page: Page, name: string): Promise<{ x: number; y: number }> {
  const point = await page.evaluate((memberName) => {
    const headers = Array.from(document.querySelectorAll('div')).filter(
      d => d.querySelector(':scope > button[aria-expanded]') !== null,
    );
    const row = headers.find(h => h.textContent?.includes(memberName));
    if (!row) return null;
    const edges = Array.from(row.children).filter(
      c => c.tagName === 'DIV' && c.querySelector(':scope > button') !== null,
    );
    // `headerEnd` steht hinter dem Aufklapp-Knopf — also die LETZTE Rand-Zone.
    const trash = edges.length > 0
      ? (edges[edges.length - 1].querySelector(':scope > button') as HTMLElement | null)
      : null;
    if (!trash) return null;
    (window as unknown as Record<string, unknown>).__watched = trash;
    const r = trash.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, name);
  if (!point) throw new Error(`Kein Papierkorb in der Zeile von ${name} gefunden`);
  return point;
}

/**
 * Fokussiert den zuletzt mit `grabTrash` gefundenen Knopf und liest, was **R5**
 * von ihm verlangt: einen nicht-leeren Namen, 44 × 44 px und dass er wirklich
 * ein Bedienelement ist. Der Name wird auf „nicht leer" geprüft, nicht auf einen
 * Wortlaut — sonst hinge auch dieser Teil an einer Beschriftung.
 */
async function focusWatched(page: Page): Promise<{ tag: string; name: string; w: number; h: number; focused: boolean }> {
  const info = await page.evaluate(() => {
    const el = (window as unknown as Record<string, unknown>).__watched as HTMLElement | undefined;
    if (!el) return null;
    el.focus();
    const r = el.getBoundingClientRect();
    return {
      tag: el.tagName,
      name: el.getAttribute('aria-label') ?? el.textContent?.trim() ?? '',
      w: r.width,
      h: r.height,
      focused: document.activeElement === el,
    };
  });
  if (!info) throw new Error('Kein beobachteter Knopf');
  return info;
}

/** Steht der beobachtete Knopf noch im Baum? `false` = die Zeile wurde neu aufgebaut. */
async function watchedStillInTree(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const el = (window as unknown as Record<string, unknown>).__watched as HTMLElement | undefined;
    return el?.isConnected === true;
  });
}

/** Die Mitglieder-Kennungen aus der Ablage — der Prüfort, nicht der Bildschirm. */
async function memberIds(page: Page): Promise<string[]> {
  // 2339: no navigation can land during this poll — (all polls on memberIds) the only reload is the
  // awaited one in setup, and removing a member does not navigate.
  return page.evaluate(() => {
    const spaces = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
    return (spaces[0]?.members ?? []).map((m: { deviceId: string }) => m.deviceId);
  });
}

/** Schiebt einen Abgleich-Stand in die Ablage und weckt die offene Ansicht. */
async function syncRoster(page: Page, change: 'roleArrives' | 'memberGapAndBack'): Promise<void> {
  await page.evaluate((kind) => {
    const raw = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
    if (kind === 'roleArrives') {
      const m = raw[0].members.find((x: { deviceId: string }) => x.deviceId === 'user-berta');
      m.role = 'admin';
      m.roles = ['admin'];
      localStorage.setItem('aregoland_spaces', JSON.stringify(raw));
      window.dispatchEvent(new CustomEvent('aregoland:spaces-changed'));
      return;
    }
    const berta = raw[0].members.find((x: { deviceId: string }) => x.deviceId === 'user-berta');
    raw[0].members = raw[0].members.filter((x: { deviceId: string }) => x.deviceId !== 'user-berta');
    localStorage.setItem('aregoland_spaces', JSON.stringify(raw));
    window.dispatchEvent(new CustomEvent('aregoland:spaces-changed'));
    setTimeout(() => {
      const back = JSON.parse(localStorage.getItem('aregoland_spaces') || '[]');
      back[0].members.push(berta);
      localStorage.setItem('aregoland_spaces', JSON.stringify(back));
      window.dispatchEvent(new CustomEvent('aregoland:spaces-changed'));
    }, 80);
  }, change);
}

test.describe('Rauswurf: der begonnene Druck überlebt den Abgleich (1292)', () => {
  test('Zwei Drücke im normalen Abstand entfernen das Mitglied', async ({ page }) => {
    test.setTimeout(90_000);
    await seedAndOpenMembers(page);
    expect(await memberIds(page)).toContain('user-berta');

    const p = await grabTrash(page, 'Berta');
    await page.mouse.click(p.x, p.y);
    // 400 ms — der Abstand, den der Tester gemessen hat. Kein Doppelklick.
    await page.waitForTimeout(400);
    const p2 = await grabTrash(page, 'Berta');
    await page.mouse.click(p2.x, p2.y);

    await expect.poll(() => memberIds(page), { timeout: 10_000 }).not.toContain('user-berta');
  });

  test('Die Rolle kommt herein, die Zeile wird neu aufgebaut — ein Druck genügt weiter', async ({ page }) => {
    test.setTimeout(90_000);
    await seedAndOpenMembers(page);
    const p = await grabTrash(page, 'Berta');
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(120);

    // Der Abgleich bringt die zugewiesene Rolle: die Zeile wandert aus dem
    // Wartebereich in die Hauptliste und wird dabei abgebaut.
    await syncRoster(page, 'roleArrives');
    await page.waitForTimeout(250);

    // GEGENPROBE auf der Ebene, auf der die Behauptung steht: Ist die Zeile
    // wirklich neu aufgebaut worden? Ohne diese Zeile wäre ein grüner Lauf auch
    // mit einer Fassung möglich, die gar nichts neu aufbaut — dann misst er nichts.
    expect(await watchedStillInTree(page), 'Zeile wurde nicht neu aufgebaut — der Lauf misst nichts')
      .toBe(false);

    const p2 = await grabTrash(page, 'Berta');
    await page.mouse.click(p2.x, p2.y);
    await expect.poll(() => memberIds(page), { timeout: 10_000 }).not.toContain('user-berta');
  });

  test('Das Mitglied fehlt im Abgleich kurz ganz — ein Druck genügt weiter', async ({ page }) => {
    test.setTimeout(90_000);
    await seedAndOpenMembers(page);
    const p = await grabTrash(page, 'Berta');
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(120);

    await syncRoster(page, 'memberGapAndBack');
    await page.waitForTimeout(300);

    expect(await watchedStillInTree(page), 'Zeile wurde nicht neu aufgebaut — der Lauf misst nichts')
      .toBe(false);

    const p2 = await grabTrash(page, 'Berta');
    await page.mouse.click(p2.x, p2.y);
    await expect.poll(() => memberIds(page), { timeout: 10_000 }).not.toContain('user-berta');
  });

  test('Nach der Frist ist der Knopf nicht mehr scharf', async ({ page }) => {
    test.setTimeout(90_000);
    await seedAndOpenMembers(page);
    const p = await grabTrash(page, 'Berta');
    await page.mouse.click(p.x, p.y);

    // Länger als die 3-s-Frist. Der Merker lebt seit 1292 ausserhalb der Zeile —
    // dass er trotzdem ABLÄUFT, ist die andere Hälfte der Zusicherung: ein
    // dauerhaft scharfer Löschen-Knopf wäre schlimmer als der Befund.
    await page.waitForTimeout(3600);
    const p2 = await grabTrash(page, 'Berta');
    await page.mouse.click(p2.x, p2.y);
    await page.waitForTimeout(300);
    expect(await memberIds(page)).toContain('user-berta');

    // Und der Druck von eben hat ihn wieder scharf gemacht — der zweite wirkt.
    const p3 = await grabTrash(page, 'Berta');
    await page.mouse.click(p3.x, p3.y);
    await expect.poll(() => memberIds(page), { timeout: 10_000 }).not.toContain('user-berta');
  });

  test('Mit der Tastatur bedienbar — benannt, 44 x 44, zweimal Enter entfernt', async ({ page }) => {
    test.setTimeout(90_000);
    await seedAndOpenMembers(page);
    await grabTrash(page, 'Berta');

    // R5: erreichbar, benannt, gross genug. Ein Rauswurf, den nur die Maus
    // ausloesen kann, waere fuer einen Teil der Menschen gar keiner.
    const info = await focusWatched(page);
    expect(info.tag).toBe('BUTTON');
    expect(info.focused, 'Papierkorb nimmt keinen Fokus').toBe(true);
    expect(info.name.length, 'Papierkorb ohne Namen').toBeGreaterThan(0);
    expect(info.w, 'Breite unter 44 px').toBeGreaterThanOrEqual(44);
    expect(info.h, 'Hoehe unter 44 px').toBeGreaterThanOrEqual(44);

    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    await grabTrash(page, 'Berta');
    await focusWatched(page);
    await page.keyboard.press('Enter');
    await expect.poll(() => memberIds(page), { timeout: 10_000 }).not.toContain('user-berta');
  });

  test('Scharf ist immer nur die eine Zeile, nie die Liste', async ({ page }) => {
    test.setTimeout(90_000);
    await seedAndOpenMembers(page);
    const berta = await grabTrash(page, 'Berta');
    await page.mouse.click(berta.x, berta.y);
    await page.waitForTimeout(120);

    // EIN Druck auf ein ANDERES Mitglied darf dieses nicht entfernen — sonst
    // wäre der Merker nicht an den Eintrag gebunden, sondern an die Liste.
    const carl = await grabTrash(page, 'Carl');
    await page.mouse.click(carl.x, carl.y);
    await page.waitForTimeout(300);
    expect(await memberIds(page)).toContain('user-carl');
    expect(await memberIds(page)).toContain('user-berta');
  });
});
