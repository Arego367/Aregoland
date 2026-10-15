import { test, expect, type Page } from '@playwright/test';

/**
 * EIN WEGGELEGTES PROFIL BLEIBT ERREICHBAR (Aufgabe 2098l, **S15**).
 *
 * 3301 (H5e/H5f): there is no picker and no switch in the screens any more —
 * the start merges every stand into the one view (`identities/one-view.ts`),
 * an orphan one included, and uses `switchProfile` only as its way back into
 * the main namespace. What is measured here is that library path: an orphan
 * stand is still found and can still be reached.
 *
 * Der Befund, den dieser Lauf festnagelt: Ein Profil-Wechsel legt das aktive
 * Namespace unter `__p_<id>__` weg. Verschwindet danach die Profil-Liste aus dem
 * Speicher, trägt `ensureProfilesInitialized` einen frischen Eintrag für die
 * aktuelle Identität nach — und der Schnappschuss ist über die Oberfläche nicht
 * mehr erreichbar: `switchProfile` warf `unknown_profile`. Gemessen vor dem Bau:
 * 40 Schlüssel lagen vollständig da, der Weg dorthin war zu. Das ist **S15** von
 * vorn: was einmal auf einem Gerät liegt, bleibt lesbar.
 *
 * Dass ein Schlüssel einfach verschwindet, ist in diesem Deckblatt gemessen
 * worden und nicht erfunden — auf Aras' Handy war es `aregoland_onboarding_done`
 * (Support #133). Derselbe Vorgang an `aregoland_profiles` erzeugt genau diesen
 * Zustand.
 *
 * Was hier NICHT geprüft wird: ob der Schnappschuss inhaltlich vollständig
 * zurückkommt — das hält `switchProfile` schon immer und ist nicht neu.
 * Geprüft wird der WEG dorthin, und dass er kein Tor aufmacht.
 */

/** Ein Gerät mit Konto, einer Spur im Speicher und einem zweiten Profil. */
async function geraetMitZweitProfil(page: Page): Promise<string> {
  await page.goto('/');
  await expect(page.getByText('Willkommen bei Aregoland')).toBeVisible({ timeout: 20_000 });
  await page.getByText('Ich habe die Datenschutzerkl').click();
  await page.getByRole('button', { name: 'Weiter' }).click();
  await page.getByText('Neues Konto anlegen').first().click();
  await expect(page.getByRole('heading', { name: 'Was willst du ausprobieren?' })).toBeVisible();
  await page.evaluate(() => localStorage.setItem('aregoland_onboarding_done', '1'));
  await page.reload();
  await expect(page.getByTestId('dashboard-tile-menschen')).toBeVisible({ timeout: 25_000 });

  return page.evaluate(async () => {
    const m = await import('/src/app/lib/profiles.ts');
    const alt = m.getActiveProfileId() as string;
    localStorage.setItem('aregoland_profiles', JSON.stringify([
      ...m.listProfiles(),
      { id: 'zweit2098l', name: 'Zweites', deviceId: 'zweit2098l', isSeparated: true, isHidden: false, createdAt: new Date().toISOString() },
    ]));
    m.switchProfile('zweit2098l');   // legt das alte Profil weg
    localStorage.removeItem('aregoland_profiles');  // ← und die Liste verschwindet
    return alt;
  });
}

/** Wie viele Schlüssel liegen unter dem Schnappschuss dieses Profils? */
async function schnappschussGroesse(page: Page, id: string): Promise<number> {
  return page.evaluate((p) => {
    let n = 0;
    for (let i = 0; i < localStorage.length; i++) {
      if (localStorage.key(i)?.startsWith(`__p_${p}__`)) n += 1;
    }
    return n;
  }, id);
}

test('das weggelegte Profil wird gefunden, obwohl die Liste es nicht mehr kennt', async ({ page }) => {
  const alt = await geraetMitZweitProfil(page);
  expect(await schnappschussGroesse(page, alt), 'ohne Schnappschuss misst der Rest nichts').toBeGreaterThan(10);

  const gefunden = await page.evaluate(async () => {
    const m = await import('/src/app/lib/profiles.ts');
    return {
      gelistet: m.listProfiles().map((p) => p.id),
      verwaist: m.listOrphanProfileSnapshots().map((p) => ({ id: p.id, name: p.name })),
    };
  });
  // Die Liste kennt es NICHT — genau das ist der Zustand, um den es geht.
  expect(gefunden.gelistet).not.toContain(alt);
  expect(gefunden.verwaist.map((p) => p.id)).toContain(alt);
  expect(gefunden.verwaist[0].name, 'ohne Namen ist der Eintrag in der Wahl nicht zu unterscheiden').toBeTruthy();
});

test('und es lässt sich annehmen — derselbe Weg wie bei einem gelisteten', async ({ page }) => {
  const alt = await geraetMitZweitProfil(page);
  const groesseVorher = await schnappschussGroesse(page, alt);

  const ergebnis = await page.evaluate(async (id) => {
    const m = await import('/src/app/lib/profiles.ts');
    try { m.switchProfile(id); } catch (e) { return { fehler: String((e as Error).message) }; }
    return {
      aktiv: m.getActiveProfileId(),
      gelistet: m.listProfiles().map((p) => p.id),
      identitaet: JSON.parse(localStorage.getItem('aregoland_identity') || '{}').deviceId ?? null,
      anker: localStorage.getItem('aregoland_eudi_hash'),
    };
  }, alt);

  expect(ergebnis.fehler, 'der Weg zurück ist weiterhin zu').toBeUndefined();
  expect(ergebnis.aktiv).toBe(alt);
  expect(ergebnis.gelistet, 'angenommen heißt: es steht wieder in der Liste').toContain(alt);
  // Und es ist wirklich DAS Profil: seine Identität steht wieder im Namespace.
  expect(ergebnis.identitaet).toBe(alt);
  expect(ergebnis.anker, 'ohne Konto-Anker ist der Schnappschuss nicht zurück').toBeTruthy();
  // Der Schnappschuss ist aufgebraucht, nicht verdoppelt.
  expect(await schnappschussGroesse(page, alt)).toBeLessThan(groesseVorher);
});

test('Gegenprobe: ein Ziel ohne Schnappschuss fliegt weiter raus', async ({ page }) => {
  // DIE Zeile, die den Umbau von einem Tor unterscheidet. `switchProfile` wies
  // bisher jedes unbekannte Ziel ab; das darf für ein Ziel, zu dem auf diesem
  // Gerät NICHTS liegt, genau so bleiben.
  const alt = await geraetMitZweitProfil(page);
  const ergebnis = await page.evaluate(async () => {
    const m = await import('/src/app/lib/profiles.ts');
    try { m.switchProfile('gibtesnicht2098'); return { fehler: null }; }
    catch (e) { return { fehler: String((e as Error).message) }; }
  });
  expect(ergebnis.fehler).toBe('unknown_profile');

  // Gegenprobe zur Gegenprobe: das ECHTE verwaiste Ziel geht im selben Lauf
  // durch — sonst prüfte die Zeile darüber nur, dass gar nichts mehr geht.
  const echt = await page.evaluate(async (id) => {
    const m = await import('/src/app/lib/profiles.ts');
    try { m.switchProfile(id); return { fehler: null }; }
    catch (e) { return { fehler: String((e as Error).message) }; }
  }, alt);
  expect(echt.fehler).toBeNull();
});

test('Reste ohne Identität sind kein Profil und werden nicht angeboten', async ({ page }) => {
  // Ein Präfix allein macht noch kein Profil. Etwas anzubieten, das keines ist,
  // wäre schlimmer als nichts — der Mensch tippt darauf und landet im Leeren.
  await geraetMitZweitProfil(page);
  const ergebnis = await page.evaluate(async () => {
    localStorage.setItem('__p_nurreste2098__aregoland_dark_mode', '1');
    const m = await import('/src/app/lib/profiles.ts');
    const ids = m.listOrphanProfileSnapshots().map((p) => p.id);
    let fehler: string | null = null;
    try { m.switchProfile('nurreste2098'); } catch (e) { fehler = String((e as Error).message); }
    return { ids, fehler };
  });
  expect(ergebnis.ids).not.toContain('nurreste2098');
  expect(ergebnis.fehler).toBe('unknown_profile');
  // Und der echte Verwaiste steht trotzdem noch drin — sonst misst die Zeile
  // darüber nur eine Funktion, die gar nichts mehr findet.
  expect(ergebnis.ids.length).toBeGreaterThan(0);
});
