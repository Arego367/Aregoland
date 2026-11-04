/**
 * Der Austritt verlaesst das Geraet — ECHTER KLICKPFAD (11.26, Deckblatt 1484).
 *
 * Was der Node-Lauf daneben (`group-leave-fanout.smoke.mjs`) nicht kann: die
 * Huelle in `App.tsx` ausfuehren. Dort wird der Absender herausgesucht und der
 * Fanout gerufen, und weil sie bewusst nicht `async` ist, haelt sie die Kette
 * synchron bis in die Lese-Zeile hinein. Der Node-Lauf haelt das nur ueber einen
 * Quelltext-Anker fest; hier laeuft es wirklich — echte Identitaet, echte
 * Krypto, echte Outbox, beide Einstiege (Kreis und Gruppen-Profil).
 *
 * Hinter der Test-Adresse steht nur Vite, der Versand erreicht also niemanden
 * -> jedes Ereignis MUSS in der Outbox landen. Genau das ist der Beweis, dass es
 * das Geraet verlassen wollte. Ob es unterwegs auch ankommt, misst der
 * Nachbar-Lauf `group-leave-fanout-wire.spec.ts` an einer echten Leitung.
 *
 * DIE GEGENPROBEN LAUFEN MIT, statt einmal von Hand gemacht worden zu sein.
 * Drei Tests schreiben das Modul auf dem Weg zum Browser um und behaupten den
 * KAPUTTEN Ausgang. Das haelt zweierlei dauerhaft: dass die Messung wirklich an
 * der Outbox haengt, und dass der verworfene Entwurf („die Raeumung wartet auf
 * den Versand") das `left` tatsaechlich frisst. Jede Ersetzung muss treffen,
 * sonst wirft `mutiere` — ein Mutant, der nicht greift, meldet sonst „alles
 * gruen" und ist bloss ein Tippfehler.
 *
 * Herkunft: gemessen und geschrieben vom Tester in der Gegenmessung zu 1484
 * (A9), danach vom Developer nachgefahren und uebernommen.
 *
 * Laeuft als:  npm run test:group-leave-fanout-ui
 */
import { test, expect, type Page } from '@playwright/test';

const M1 = 'AC-MITGLIED-EINS';
const M2 = 'AC-MITGLIED-ZWEI';

async function bootApp(page: Page): Promise<void> {
  await page.route('**/identity/id-taken*', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"taken":false}' }));
  await page.route('**/identity/revocation-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"revocation":null}' }));
  await page.route('**/identity/suspension-check', (r) =>
    r.fulfill({ contentType: 'application/json', body: '{"suspension":null}' }));
  await page.goto('/');
  await page.evaluate(async () => {
    const { createIdentity } = await import('/src/app/auth/identity.ts');
    await createIdentity('Austritts Tester');
    const { recordPrivacyConsent } = await import('/src/app/lib/privacy-consent.ts');
    recordPrivacyConsent();
    const { saveFsk } = await import('/src/app/auth/fsk.ts');
    saveFsk({ level: 18, verified: true, verifiedAt: new Date().toISOString(), method: 'eudi' });
  });
}

async function myDeviceId(page: Page): Promise<string> {
  return page.evaluate(async () => {
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    return loadIdentity()!.deviceId;
  });
}

async function roomFor(page: Page, peer: string): Promise<string> {
  return page.evaluate(async (p) => {
    const { deriveRoomId } = await import('/src/app/auth/share.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    return deriveRoomId(loadIdentity()!.deviceId, p);
  }, peer);
}

/** Was in der Outbox dieses Paar-Rooms wartet — Schluessel + Art. */
async function outbox(page: Page, roomId: string): Promise<Array<{ key: string; action: string; member: string | null }>> {
  return page.evaluate(async (rid) => {
    const { loadGroupEventPending } = await import('/src/app/lib/group-event-pending.ts');
    return loadGroupEventPending(rid).map((q: any) => ({
      key: q.key, action: q.evt.action, member: q.evt.memberDeviceId ?? null,
    }));
  }, roomId);
}

/** Gruppe mit Mitgliedern anlegen — ueber die echten Schreib-Wege. */
async function seedGroup(page: Page, gid: string, name: string, withSelfAsOwner: boolean): Promise<void> {
  await page.evaluate(async ({ gid, name, withSelfAsOwner }) => {
    const { saveGroupMeta, saveGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    saveGroupMeta({ id: gid, name, createdAt: new Date().toISOString() });
    const members: any[] = [
      { deviceId: 'AC-MITGLIED-EINS', displayName: 'Mitglied Eins', role: 'member' },
      { deviceId: 'AC-MITGLIED-ZWEI', displayName: 'Mitglied Zwei', role: 'member' },
    ];
    if (withSelfAsOwner) members.unshift({ deviceId: me.deviceId, displayName: me.displayName, role: 'owner' });
    saveGroupMembers(gid, members);
    savePersistedChat({
      id: gid, name, avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: gid, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
  }, { gid, name, withSelfAsOwner });
}

/** Ein aelteres wartendes Ereignis in eine Outbox legen (Gegenrichtung). */
async function parkOld(page: Page, roomId: string, peer: string, gid: string): Promise<void> {
  await page.evaluate(async ({ roomId, peer, gid }) => {
    const { addGroupEventPending } = await import('/src/app/lib/group-event-pending.ts');
    addGroupEventPending(roomId, peer, {
      _t: 'group_event', groupId: gid, action: 'meta_updated',
      senderDeviceId: 'x', senderName: 'x', ts: new Date(Date.now() - 60000).toISOString(),
      groupMeta: { name: 'alt' },
    } as any);
  }, { roomId, peer, gid });
}

/**
 * Die AKTUELLE Kennung der Gruppe mit diesem Namen. Noetig, weil eine eigene
 * ungebundene Gruppe beim Oeffnen auf eine gebundene Kennung umzieht (11.35):
 * das Ereignis reist dann unter der NEUEN Kennung, und ein fest verdrahteter
 * Name im Test maesse an der Sache vorbei.
 */
async function gidByName(page: Page, name: string): Promise<string> {
  return page.evaluate(async (n) => {
    const raw = JSON.parse(localStorage.getItem('aregoland_group_meta') ?? '{}');
    const hit = Object.values(raw as Record<string, any>).find((m: any) => m?.name === n);
    return (hit as any)?.id ?? '';
  }, name);
}

/** Gruppen-Profil oeffnen: Kreis -> Karte -> „Chat oeffnen" -> Kopf antippen. */
async function oeffneGruppenProfil(page: Page, name: string): Promise<void> {
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
  await page.getByRole('button', { name: new RegExp(name) }).first().click();
  await page.getByRole('button', { name: 'Chat öffnen' }).first().click();
  await page.getByRole('button', { name: 'Gruppen-Profil öffnen' }).first().click();
}

async function oeffneBlatt(page: Page, name: string): Promise<void> {
  const blatt = page.getByRole('dialog', { name: 'Gruppe verwalten' });
  await expect(async () => {
    await page.locator(`button[aria-label="Gruppe ${name} verwalten"]`).click();
    await expect(blatt).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });
}

// ── 1. Kreis-Weg: „Gruppe entfernen" — echter Klickpfad ────────────────────
test('1484 Kreis: Austritt verlaesst das Geraet (echter Klickpfad)', async ({ page }) => {
  // 30 s aus `playwright.config.ts` reichen dieser Klasse nicht: voller App-Start,
  // echte Identitaet, echte Krypto. Unbelastet 8 bis 15 s, unter doppelter
  // Ueberzeichnung des Servers 20 bis 31 s — der Lauf starb dann AM BUDGET, nicht
  // an einer Zusicherung. Ausserdem meldet dieser Test 40 s Geduld an (20 s
  // `oeffneBlatt` + 2x10 s `expect.poll`); eine Wartung, die groesser ist als ihr
  // eigenes Budget, kann nie ablaufen. Hausmuster (1484).
  //
  // ALLE Tests dieser Datei bekommen DASSELBE Budget, obwohl dieser hier rund
  // doppelt so lange braucht wie die uebrigen. Das ist Absicht: die Mehrzeit ist
  // NICHT sein Gewicht, sondern seine POSITION — wer zuerst laeuft, zahlt den
  // App- und Vite-Warmlauf. Gemessen: `Gruppen-Profil` braucht an Position 2
  // 8,4 s, allein (= als erster) 13,2 s. Wer diesen Test darum kuerzt oder teilt,
  // verschiebt die Mehrzeit nur auf den naechsten. Ein Budget je Test waere
  // Zahlenraten; eins je Klasse ist eine Aussage.
  test.setTimeout(90_000);
  const GID = 'group-audit-kreis';
  const NAME = 'Wandergruppe Kreis';
  await bootApp(page);
  await seedGroup(page, GID, NAME, false);
  const r1 = await roomFor(page, M1);
  const r2 = await roomFor(page, M2);

  // Gegenrichtung mitmessen: ein AELTERES Wartendes derselben Gruppe muss
  // fallen, eines einer ANDEREN Gruppe im selben Room muss bleiben.
  await parkOld(page, r1, M1, GID);
  await parkOld(page, r1, M1, 'group-bleibt');
  expect((await outbox(page, r1)).length).toBe(2);

  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
  await page.getByRole('button', { name: new RegExp(NAME) }).first().click();
  await oeffneBlatt(page, NAME);
  await page.getByRole('button', { name: 'Gruppe entfernen' }).first().click();
  const rueckfrage = page.getByRole('alertdialog');
  await expect(rueckfrage).toBeVisible();
  await rueckfrage.getByRole('button', { name: 'Gruppe entfernen', exact: true }).click();
  // Zweistufig (0.1.8, 3276).
  await rueckfrage.getByRole('button', { name: 'Ja, Gruppe entfernen', exact: true }).click();
  await expect(page.getByRole('button', { name: new RegExp(NAME) })).toHaveCount(0);

  // DER KERN: beide verbliebenen Mitglieder haben ein `left` in ihrer Outbox.
  await expect.poll(() => outbox(page, r1).then((q) => q.map((e) => e.key)), { timeout: 10_000 })
    .toContain(`left:${GID}`);
  await expect.poll(() => outbox(page, r2).then((q) => q.map((e) => e.key)), { timeout: 10_000 })
    .toContain(`left:${GID}`);

  const q1 = await outbox(page, r1);
  expect(q1.map((e) => e.key)).not.toContain(`meta:${GID}`);      // altes weg
  expect(q1.map((e) => e.key)).toContain('meta:group-bleibt');     // fremdes bleibt
  expect(q1.find((e) => e.key === `left:${GID}`)!.member).toBe(await myDeviceId(page));
});

// ── 2. Gruppen-Profil-Weg: „Gruppe verlassen" ──────────────────────────────
test('1484 Gruppen-Profil: Austritt verlaesst das Geraet (echter Klickpfad)', async ({ page }) => {
  // Gleiches Budget wie der erste Test dieser Datei — die Begruendung steht dort:
  // 30 s aus `playwright.config.ts` reichen dieser Klasse nicht (voller App-Start,
  // echte Identitaet, echte Krypto), und ein Budget je KLASSE statt je Test
  // vermeidet Zahlenraten. Hausmuster (1484).
  test.setTimeout(90_000);
  const GID = 'group-audit-profil';
  const NAME = 'Wandergruppe Profil';
  await bootApp(page);
  await seedGroup(page, GID, NAME, true);
  const r1 = await roomFor(page, M1);
  const r2 = await roomFor(page, M2);

  await oeffneGruppenProfil(page, NAME);
  const GID_JETZT = await gidByName(page, NAME);
  expect(GID_JETZT).toBeTruthy();
  await expect(page.getByRole('button', { name: 'Gruppe verlassen' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Gruppe verlassen' }).first().click();
  // 2950n: wer die Gruppe verwaltet und andere bleiben, waehlt zuerst, wer sie
  // uebernimmt — der vorgeschlagene steht schon gewaehlt. Dann fragt das
  // Verlassen zweimal (0.1.8, 3276).
  await page.getByRole('button', { name: 'Übergeben und verlassen', exact: true }).click();
  const rueckfrage = page.getByRole('alertdialog');
  await expect(rueckfrage).toBeVisible();
  await rueckfrage.getByRole('button', { name: 'Übergeben und verlassen', exact: true }).click();
  await rueckfrage.getByRole('button', { name: 'Ja, übergeben und verlassen', exact: true }).click();

  await expect.poll(() => outbox(page, r1).then((q) => q.map((e) => e.key)), { timeout: 10_000 })
    .toContain(`left:${GID_JETZT}`);
  await expect.poll(() => outbox(page, r2).then((q) => q.map((e) => e.key)), { timeout: 10_000 })
    .toContain(`left:${GID_JETZT}`);
  // und die Gruppe ist wirklich weg
  const rest = await page.evaluate(async (gid) => {
    const { loadGroupMeta, loadGroupMembers } = await import('/src/app/lib/menschen-group-members.ts');
    return { meta: loadGroupMeta(gid), members: loadGroupMembers(gid).length };
  }, GID_JETZT);
  expect(rest.meta).toBeNull();
  expect(rest.members).toBe(0);
});

// ── 3. Rauswurf: der gerade Entfernte bekommt sein „du bist raus" ──────────
test('1484 Rauswurf: der Entfernte bekommt sein Paket (echter Klickpfad)', async ({ page }) => {
  // Gleiches Budget wie der erste Test dieser Datei — die Begruendung steht dort:
  // 30 s aus `playwright.config.ts` reichen dieser Klasse nicht (voller App-Start,
  // echte Identitaet, echte Krypto), und ein Budget je KLASSE statt je Test
  // vermeidet Zahlenraten. Hausmuster (1484).
  test.setTimeout(90_000);
  const GID = 'group-audit-rauswurf';
  const NAME = 'Wandergruppe Rauswurf';
  await bootApp(page);
  await seedGroup(page, GID, NAME, true);
  const r1 = await roomFor(page, M1);
  const r2 = await roomFor(page, M2);

  await oeffneGruppenProfil(page, NAME);
  const GID_JETZT = await gidByName(page, NAME);
  expect(GID_JETZT).toBeTruthy();
  await page.getByRole('button', { name: 'Entfernen' }).first().click();
  const rueckfrage = page.getByRole('alertdialog');
  await expect(rueckfrage).toBeVisible();
  await rueckfrage.getByRole('button', { name: 'Entfernen', exact: true }).click();
  // Zweistufig (0.1.8, 3276).
  await rueckfrage.getByRole('button', { name: 'Ja, entfernen', exact: true }).click();

  // Der Entfernte selbst (M1) MUSS sein Paket bekommen — das war die zweite
  // Haelfte desselben Befunds.
  await expect.poll(() => outbox(page, r1).then((q) => q.map((e) => e.key)), { timeout: 10_000 })
    .toContain(`member_removed:${GID_JETZT}:${M1}`);
  // und die uebrigen erfahren es auch
  await expect.poll(() => outbox(page, r2).then((q) => q.map((e) => e.key)), { timeout: 10_000 })
    .toContain(`member_removed:${GID_JETZT}:${M1}`);
});

// ── 4. Gebundene Gruppe: Gruenderin verlaesst ihre EIGENE Gruppe ───────────
//     Echter Konto-Schluessel, echte Krypto — hier laeuft `refreshOwnFounderProof`
//     bis in die Ableitung hinein, statt in der ersten Zeile auszusteigen.
test('1484 Gebundene Gruppe: die Gruenderin kommt raus (echte Krypto)', async ({ page }) => {
  // Gleiches Budget wie der erste Test dieser Datei — die Begruendung steht dort:
  // 30 s aus `playwright.config.ts` reichen dieser Klasse nicht (voller App-Start,
  // echte Identitaet, echte Krypto), und ein Budget je KLASSE statt je Test
  // vermeidet Zahlenraten. Hausmuster (1484).
  test.setTimeout(90_000);
  await bootApp(page);
  const GID = await page.evaluate(async () => {
    // Der Konto-Schluessel ist die Wurzel der Bindung — ohne ihn gibt es gar
    // keine gebundene Kennung, und der Lauf maesse wieder die kurze Abkuerzung.
    const { ensureAccountKey } = await import('/src/app/lib/account-key.ts');
    await ensureAccountKey();
    const { generateBoundGroupId } = await import('/src/app/lib/group-founder-binding.ts');
    return await generateBoundGroupId();
  });
  expect(GID).toBeTruthy();
  const NAME = 'Gebundene Wandergruppe';
  await page.evaluate(async ({ gid, name }) => {
    const { saveGroupMeta, saveGroupMembers, refreshOwnFounderProof } = await import('/src/app/lib/menschen-group-members.ts');
    const { savePersistedChat } = await import('/src/app/lib/chats.ts');
    const { loadIdentity } = await import('/src/app/auth/identity.ts');
    const me = loadIdentity()!;
    saveGroupMeta({ id: gid, name, createdAt: new Date().toISOString() });
    saveGroupMembers(gid, [
      { deviceId: me.deviceId, displayName: me.displayName, role: 'owner' },
      { deviceId: 'AC-MITGLIED-EINS', displayName: 'Mitglied Eins', role: 'member' },
      { deviceId: 'AC-MITGLIED-ZWEI', displayName: 'Mitglied Zwei', role: 'member' },
    ]);
    await refreshOwnFounderProof(gid);
    savePersistedChat({
      id: gid, name, avatarUrl: '', isGroup: true, lastMessage: '',
      roomId: gid, time: '10:00', sortKey: Date.now(), unreadCount: 0,
    });
  }, { gid: GID!, name: NAME });

  // Gegenprobe zum Aufbau: der Nachweis steht wirklich (sonst misst der Lauf
  // die kurze Abkuerzung statt des langen Wegs).
  const hatNachweis = await page.evaluate(async (gid) => {
    const { loadGroupMeta } = await import('/src/app/lib/menschen-group-members.ts');
    return !!loadGroupMeta(gid)?.founderProof;
  }, GID!);
  expect(hatNachweis).toBe(true);

  const r1 = await roomFor(page, M1);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
  await page.getByRole('button', { name: new RegExp(NAME) }).first().click();
  await oeffneBlatt(page, NAME);
  await page.getByRole('button', { name: 'Gruppe entfernen' }).first().click();
  const rueckfrage = page.getByRole('alertdialog');
  await expect(rueckfrage).toBeVisible();
  await rueckfrage.getByRole('button', { name: 'Gruppe entfernen', exact: true }).click();
  // Zweistufig (0.1.8, 3276).
  await rueckfrage.getByRole('button', { name: 'Ja, Gruppe entfernen', exact: true }).click();

  await expect.poll(() => outbox(page, r1).then((q) => q.map((e) => e.key)), { timeout: 10_000 })
    .toContain(`left:${GID}`);
});

// ══ GEGENPROBEN ═════════════════════════════════════════════════════════════
//
// Ein gruener Lauf ist wertlos, solange er nicht rot werden KANN. Der Code wird
// dafuer NICHT angefasst — das Modul wird auf dem Weg zum Browser veraendert
// (Playwright faengt die Auslieferung ab). Jede Ersetzung muss treffen, sonst
// ist der Mutant ein Tippfehler und keine Messung.

/** Ein Modul auf dem Weg zum Browser umschreiben. Wirft, wenn nichts trifft. */
async function mutiere(
  page: Page, pfad: string, ersetzungen: Array<[string | RegExp, string]>,
): Promise<void> {
  await page.route(`**${pfad}**`, async (route) => {
    const antwort = await route.fetch();
    let js = await antwort.text();
    for (const [suchen, ersetzen] of ersetzungen) {
      const vorher = js;
      js = js.replace(suchen as any, ersetzen);
      if (js === vorher) throw new Error(`Mutant trifft nicht: ${suchen} in ${pfad}`);
    }
    await route.fulfill({ response: antwort, body: js, headers: { ...antwort.headers(), 'content-type': 'application/javascript' } });
  });
}

/** Der Stand VOR 1484: die Empfaenger werden erst nach dem ersten `await` gelesen. */
async function mutantStandVor1484(page: Page): Promise<void> {
  await mutiere(page, '/src/app/lib/group-fanout.ts', [
    [/export function sendGroupEventToMembers\(([^)]*)\)\s*\{/,
      'export async function sendGroupEventToMembers($1) {\n  await Promise.resolve();'],
  ]);
}

/**
 * Der „saubere" Weg, den 1484 verworfen hat: die Raeumung wartet auf den Versand.
 *
 * NICHT per `await announceLeft?.()` nachgestellt — das waere kein Mutant,
 * sondern ein Blindgaenger: beide Einstiege reichen den Rueckruf als
 * `void sendGroupEventToMembers(...)` herein, er gibt also gar kein Versprechen
 * zurueck, und ein `await` darauf wartet nur einen Mikrotask (gemessen: das
 * `left` ueberlebt dann sehr wohl). Nachgestellt wird darum die SEMANTIK der
 * Variante — die Raeumung laeuft erst, wenn der Versand durch ist.
 */
async function mutantRaeumungWartet(page: Page): Promise<void> {
  // 4011h: the announcement and the clearing steps run in `carryOut` (the
  // core's plan, carried out in order) — the clearing waits there.
  await mutiere(page, '/src/app/lib/group-teardown.ts', [
    [/function carryOut\(/, 'async function carryOut('],
    [/(try\s*\{\s*announceLeft\?\.\(\);\s*\}\s*catch\s*\{[^}]*\})/,
      '$1\n  await new Promise((r) => setTimeout(r, 400));'],
  ]);
}

async function kreisAustritt(page: Page, GID: string, NAME: string): Promise<string> {
  await seedGroup(page, GID, NAME, false);
  const r1 = await roomFor(page, M1);
  await page.goto('/');
  await page.waitForSelector('[data-testid="dashboard-tile-kreis"]', { state: 'visible' });
  await page.click('[data-testid="dashboard-tile-kreis"]');
  await page.getByRole('button', { name: new RegExp(NAME) }).first().click();
  await oeffneBlatt(page, NAME);
  await page.getByRole('button', { name: 'Gruppe entfernen' }).first().click();
  const rueckfrage = page.getByRole('alertdialog');
  await expect(rueckfrage).toBeVisible();
  await rueckfrage.getByRole('button', { name: 'Gruppe entfernen', exact: true }).click();
  // Zweistufig (0.1.8, 3276).
  await rueckfrage.getByRole('button', { name: 'Ja, Gruppe entfernen', exact: true }).click();
  await expect(page.getByRole('button', { name: new RegExp(NAME) })).toHaveCount(0);
  return r1;
}

test('GEGENPROBE A: mit dem Stand vor 1484 bleibt die Outbox leer', async ({ page }) => {
  // Gleiches Budget wie der erste Test dieser Datei — die Begruendung steht dort:
  // 30 s aus `playwright.config.ts` reichen dieser Klasse nicht (voller App-Start,
  // echte Identitaet, echte Krypto), und ein Budget je KLASSE statt je Test
  // vermeidet Zahlenraten. Hausmuster (1484).
  test.setTimeout(90_000);
  await bootApp(page);
  await mutantStandVor1484(page);
  const GID = 'group-mutant-a';
  const r1 = await kreisAustritt(page, GID, 'Mutant A Gruppe');
  // Zeit geben — wenn etwas kaeme, waere es laengst da (der heile Stand ist
  // oben in unter 10 s messbar).
  await page.waitForTimeout(3000);
  const keys = (await outbox(page, r1)).map((e) => e.key);
  expect(keys).not.toContain(`left:${GID}`);   // genau der Befund von 1484
  expect(keys).toEqual([]);
});

test('GEGENPROBE B: wartet die Raeumung auf den Versand, frisst sie das `left`', async ({ page }) => {
  // Gleiches Budget wie der erste Test dieser Datei — die Begruendung steht dort:
  // 30 s aus `playwright.config.ts` reichen dieser Klasse nicht (voller App-Start,
  // echte Identitaet, echte Krypto), und ein Budget je KLASSE statt je Test
  // vermeidet Zahlenraten. Hausmuster (1484).
  test.setTimeout(90_000);
  await bootApp(page);
  await mutantRaeumungWartet(page);
  const GID = 'group-mutant-b';
  const r1 = await kreisAustritt(page, GID, 'Mutant B Gruppe');
  await page.waitForTimeout(3000);
  const keys = (await outbox(page, r1)).map((e) => e.key);
  expect(keys).not.toContain(`left:${GID}`);
});

test('GEGENPROBE C: parkt der Versand nicht, ist nichts da (Messung haengt wirklich an der Outbox)', async ({ page }) => {
  // Gleiches Budget wie der erste Test dieser Datei — die Begruendung steht dort:
  // 30 s aus `playwright.config.ts` reichen dieser Klasse nicht (voller App-Start,
  // echte Identitaet, echte Krypto), und ein Budget je KLASSE statt je Test
  // vermeidet Zahlenraten. Hausmuster (1484).
  test.setTimeout(90_000);
  await bootApp(page);
  // 1758m: GEPARKT WIRD AN EINER STELLE — die Tuer merkt jeden Empfaenger vorab
  // vor, ueber den `park`-Griff des Versand-Mantels (`App.tsx`). Bis 1758m
  // waren es zwei (vorab im Mantel, nachtraeglich in der Abrechnung), und diese
  // Gegenprobe knipste beide aus; die Abrechnung gibt es nicht mehr.
  await mutiere(page, '/src/app/App.tsx', [
    ['park: (t, ack) => addGroupEventPending(t.roomId, t.deviceId, evt, ack),', 'park: () => false,'],
  ]);
  const GID = 'group-mutant-c';
  const r1 = await kreisAustritt(page, GID, 'Mutant C Gruppe');
  await page.waitForTimeout(3000);
  expect((await outbox(page, r1)).map((e) => e.key)).not.toContain(`left:${GID}`);
});

// GEGENPROBE D stand hier bis 1758m: „knipst man NUR die Abrechnung aus, traegt
// das Vormerken vorab allein". Sie trennte zwei Park-Stellen voneinander; seit
// der Lebenslauf durch die Tuer geht, gibt es nur noch eine (C knipst sie aus).
// Dass die Tuer vorab fuer JEDEN Empfaenger vormerkt, auch bei einem Abbruch
// mitten im Auffaechern, faehrt `kreis-haltbarkeit.smoke.mjs` (Abschnitt 2) an
// genau dieser Zeile mit der echten Warteschlange.
