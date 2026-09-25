/**
 * 1714gz — Die Status-Karte sagt, WOHER die Stufe kommt, nicht dass sie geprüft
 * wäre.
 *
 * Der Fall (Befund des Designers): unter freier Wahl setzt `applySelfChosenFsk`
 * `verified: level > 0`. Wer 18 antippt, war ab da „verifiziert" — mit
 * Haken-Schild in Akzentfarbe, und zwei Zeilen darunter stand im selben Bild
 * „deine Stufe ist Selbstauskunft, keine Alters-Prüfung". Die Karte behauptete
 * eine Prüfung, die es nicht gab (**P16** , **S7** ).
 *
 * Was dieser Lauf festnagelt, ist nicht ein Wortlaut, sondern die BEZIEHUNG
 * zwischen `method` und dem, was der Mensch liest: jede Herkunft bekommt ihren
 * eigenen Satz, und der Haken auf dem Schild bleibt `eudi` vorbehalten. Die
 * Wortlaute liest der Lauf aus `de.json`, statt sie einzutippen — der Designer
 * darf umformulieren, ohne dass etwas rot wird; rot wird nur, wenn zwei
 * Herkünfte denselben Satz bekommen oder der Haken wandert.
 *
 * SEIT 1714hh SIND ES SECHS FÄLLE, und die zwei jüngsten hängen zusammen. Der
 * whoami-Zweig in `App.tsx` schreibt jetzt `method: "account"`, wenn lokal keine
 * Herkunft steht — das ist der Normalfall jedes zweiten Geräts, und die Karte
 * LIEST ihn ab, statt ihn aus dem Fehlen der anderen drei zu schließen. Vorher
 * trug das nur, solange `null`-mit-Stufe genau über diesen einen Weg entsteht:
 * eine Aussage über den heutigen Code, nicht über den Satz (Designer, 1714hh).
 *
 * Übrig bleibt `null` MIT einer Stufe als echter Rest — ein Satz, den diese
 * App-Fassung nicht geschrieben hat. Der Text dafür handelt vom eigenen Wissen,
 * nicht von der Welt (0.1.65).
 *
 * DER DRITTE TEST MISST DIE QUELLE, nicht die Abbildung, und er ist der Grund,
 * warum dieser Lauf mehr ist als eine Tabelle: die zwei ersten setzen `method`
 * direkt und bleiben grün, wenn jemand die whoami-Zeile zurückdreht.
 *
 * WARUM NICHT IM DEPLOY-GATE: derselbe Grund wie beim Nachbarlauf
 * `fsk-guardian-ask.spec.ts` — ein Gate-Eintrag müsste erst dort grün gesehen
 * werden, wo das Gate läuft. Gefahren wird er einzeln mit
 * `npx playwright test tests/fsk-herkunft.spec.ts`.
 *
 * **Gemessen** (jeder Mutant ein eigener Lauf, danach byte-gleich zurückgebaut,
 * md5 verglichen). Zu JEDEM Halt steht dabei, an welchem der Mutant stirbt — ein
 * Mutant belegt nur die Zusicherungen BIS dorthin, danach läuft nichts mehr:
 *
 * | Mutant | stirbt an |
 * | --- | --- |
 * | Karte wieder an `verified` (der Stand vor 1714gz) | Halt 1 (Titel EUDI) — und zusätzlich am zweiten Test |
 * | Haken für JEDEN Fall | Halt 2 („kein Haken ohne Prüfung") |
 * | Haken für KEINEN Fall | Halt 1 („nur hier steht ein Haken auf dem Schild") |
 * | `"account"`-Zweig raus (fällt auf „unbekannt") | Halt 4 („vom Konto übernommen") |
 * | der Rest-Zweig raus (`null`+Stufe → „keine") | Halt 5 („unbekannte Herkunft") |
 * | „account" und „unbekannt" teilen einen Text | die Gegenprobe („sechs Herkünfte, sechs Sätze") |
 * | Ton immer `accent` | der Warn-Halt („nur hier warnt die Karte") |
 * | **whoami wieder auf `?? null`** | **der dritte Test** („die Stelle sagt, was sie getan hat") |
 * | **interne Namen umbenannt** | — **musste grün bleiben**, war es (2 von 2) |
 *
 * Sieben rote Mutanten an SIEBEN verschiedenen Halten — ein Mutant belegt nur die
 * Zusicherungen bis dorthin, danach läuft nichts mehr. Der erste ist der Fall, um
 * den es geht, und er stirbt am ERSTEN Halt: er allein belegt die Halte darunter
 * also nicht. Genau dafür stehen die einzelnen daneben. Der letzte ist die
 * Gegenrichtung — benennt er nur Internes um und würde der Lauf davon rot, hinge
 * er an Namen statt an der Sache.
 *
 * Der whoami-Mutant ist der, der ohne den dritten Test unsichtbar bliebe: mit ihm
 * gesetzt sind die zwei ersten Tests GRÜN, `method` steht aber wirklich auf
 * `null` (gemessen, beide Richtungen).
 */
import { test, expect, type Page } from '@playwright/test';

type Satz = { level: number; verified: boolean; method: 'eudi' | 'parent' | 'self' | 'account' | null };

/** Die FSK-Seite mit einem gesetzten FSK-Satz aufbauen und die Karte auslesen. */
async function karte(page: Page, satz: Satz) {
  await page.goto('/');
  await page.evaluate(async (s) => {
    const m = await import('/tests/fsk-herkunft.mount.ts');
    await m.mountFskHerkunft(s);
  }, satz);
  const box = page.locator('div.rounded-2xl.border').first();
  await expect(box).toBeVisible();
  return {
    titel: (await box.locator('div.font-semibold').first().innerText()).trim(),
    klassen: (await box.getAttribute('class')) ?? '',
    // Der Haken auf dem Schild: lucide hängt den Icon-Namen als Klasse an.
    haken: await box.locator('svg.lucide-shield-check').count(),
    schild: await box.locator('svg.lucide-shield').count(),
  };
}

/** Die Wortlaute aus der Sprachdatei — nicht eingetippt (siehe Kopf). */
async function texte(page: Page) {
  return page.evaluate(async () => {
    const de = await (await fetch('/src/i18n/locales/de.json')).json();
    return de.settings as Record<string, string>;
  });
}

test('jede Herkunft bekommt ihren eigenen Satz, der Haken nur EUDI', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const s = await texte(page);

  // 1. EUDI — das einzige, wo wirklich geprüft wurde.
  const eudi = await karte(page, { level: 18, verified: true, method: 'eudi' });
  expect(eudi.titel, 'EUDI').toBe(`FSK 18 — ${s.fskMethodEudi}`);
  expect(eudi.haken, 'nur hier steht ein Haken auf dem Schild').toBe(1);

  // 2. Verwalter.
  const parent = await karte(page, { level: 6, verified: true, method: 'parent' });
  expect(parent.titel, 'Verwalter').toBe(`FSK 6 — ${s.fskMethodParent}`);
  expect(parent.haken, 'kein Haken ohne Prüfung').toBe(0);

  // 3. Selbst gewählt — der Fall, der vorher „Verifiziert" hieß.
  const selbst = await karte(page, { level: 18, verified: true, method: 'self' });
  expect(selbst.titel, 'Selbstauskunft').toBe(`FSK 18 — ${s.fskMethodSelf}`);
  expect(selbst.haken, 'eine Selbstauskunft trägt keinen Haken').toBe(0);

  // 4. Über den Konto-Abgleich hereingekommen (whoami-Zweig, frisches
  //    Zweitgerät). Seit 1714hh ein ABGELESENER Wert statt eines geschlossenen:
  //    die Stelle sagt selbst, was sie getan hat.
  const konto = await karte(page, { level: 18, verified: true, method: 'account' });
  expect(konto.titel, 'vom Konto übernommen').toBe(`FSK 18 — ${s.fskMethodAccount}`);
  expect(konto.haken, 'übernommen ist nicht geprüft').toBe(0);

  // 5. Der echte Rest: eine Stufe ohne Herkunft. Schreibt heute KEIN lebender
  //    Weg mehr — übrig bleibt ein Satz, den diese App-Fassung nicht geschrieben
  //    hat (aus einer älteren Sicherung zurückgespielt). Der Text handelt darum
  //    vom eigenen Wissen, nicht von der Welt (0.1.65).
  const unbekannt = await karte(page, { level: 18, verified: true, method: null });
  expect(unbekannt.titel, 'unbekannte Herkunft').toBe(`FSK 18 — ${s.fskMethodUnknown}`);
  expect(unbekannt.haken, 'unbekannt ist nicht geprüft').toBe(0);

  // 6. Nichts gesetzt — der einzige Fall mit Warn-Ton.
  const keine = await karte(page, { level: 0, verified: false, method: null });
  expect(keine.titel, 'nichts gewählt').toBe(`FSK 0 — ${s.fskMethodNone}`);
  expect(keine.klassen, 'nur hier warnt die Karte').toContain('bg-warning-soft');
  expect(selbst.klassen, 'eine gesetzte Stufe warnt nicht').toContain('bg-accent-soft');

  // GEGENPROBE — ohne sie wäre alles oben auch bei sechs gleichen Sätzen grün.
  // UND SIE TRENNT DIE ZWEI, DIE SICH AM NÄCHSTEN STEHEN: „übernommen" und
  // „unbekannt" beschreiben beide einen Satz ohne eigene Handlung — fielen sie
  // auf denselben Text zusammen, wäre der Umbau aus 1714hh wirkungslos und die
  // Karte schlösse wieder aus dem Fehlen.
  const saetze = new Set([eudi.titel, parent.titel, selbst.titel, konto.titel, unbekannt.titel, keine.titel]);
  expect(saetze.size, 'sechs Herkünfte, sechs verschiedene Sätze').toBe(6);
  console.log('✓', [...saetze].join(' | '));
});

test('das Wort „verifiziert" steht nirgends mehr auf der Karte', async ({ page }) => {
  test.setTimeout(120_000);
  // Die Zusage in einem Satz: eine selbst gewählte 18 ist der Fall, in dem das
  // alte Wort am meisten log. Geprüft wird der ganze Schirm, nicht nur die
  // Karte — ein Wort, das nur eine Zeile tiefer wieder auftaucht, sagt dem
  // Menschen dasselbe.
  await karte(page, { level: 18, verified: true, method: 'self' });
  await expect(page.getByText(/[Vv]erifiziert/)).toHaveCount(0);
  // GEGENPROBE, damit die Null etwas misst: der Schirm zeigt überhaupt Text.
  await expect(page.getByText('FSK 18', { exact: false }).first()).toBeVisible();
  console.log('✓ kein „verifiziert" mehr, und der Schirm zeigt trotzdem Text');
});

/**
 * Die QUELLE, nicht die Abbildung — der dritte Test fährt die ganze App statt
 * `FskTab` einzuhängen.
 *
 * Warum er dazugehört (1714hh): die zwei Tests oben setzen `method` direkt und
 * messen, was der Mensch daraus liest. Wer den whoami-Zweig in `App.tsx` wieder
 * auf `?? null` dreht, bleibt darum GRÜN — und die Karte sagt dann für den
 * Normalfall jedes zweiten Geräts „Herkunft auf diesem Gerät nicht bekannt".
 * Zwei Läufe, jeder misst sein Ende, und die Leitung dazwischen misst keiner.
 * Gemessen: mit diesem Mutanten ist der Halt rot und `method` steht wirklich auf
 * `null`; ohne ihn grün.
 */
async function bootMitWhoami(page: Page, opts: { serverFsk: number; lokal: unknown }) {
  await page.route('**/whoami/**', (route) => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ al_id: 'AL-TEST1', fsk_stufe: opts.serverFsk }),
  }));
  await page.goto('/');
  // Identität + Ausgangs-Satz setzen, dann NEU LADEN — erst dann läuft der
  // Boot-`/whoami` gegen eine bestehende Identität.
  await page.evaluate(async (l) => {
    const c = await import('/src/app/auth/crypto.ts');
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const deviceId = await c.deriveDeviceIdFromJwk(publicKeyJwk);
    localStorage.setItem('aregoland_identity', JSON.stringify({
      deviceId, publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString(),
    }));
    localStorage.setItem('aregoland_onboarding_done', 'true');
    localStorage.setItem('aregoland_fsk', JSON.stringify(l));
  }, opts.lokal);
  await page.reload();
  // 2339: no navigation can land during this poll — page.reload() above resolves on 'load', and
  // applying the whoami level does not reload.
  await expect.poll(async () => page.evaluate(() => {
    const raw = localStorage.getItem('aregoland_fsk');
    return raw ? JSON.parse(raw).level : -1;
  }), { timeout: 15_000 }).toBe(opts.serverFsk);
  return page.evaluate(() => JSON.parse(localStorage.getItem('aregoland_fsk') || '{}'));
}

test('der Konto-Abgleich schreibt die Herkunft hin, statt sie offenzulassen', async ({ page }) => {
  test.setTimeout(120_000);

  // Der Fall: der Server führt 12, lokal steht nichts. Vor 1714hh blieb `method`
  // hier `null`, und die Karte SCHLOSS daraus auf „vom Konto".
  const konto = await bootMitWhoami(page, {
    serverFsk: 12, lokal: { level: 0, verified: false, verifiedAt: null, method: null },
  });
  expect(konto.method, 'die Stelle sagt, was sie getan hat').toBe('account');
  expect(konto.verified, 'und die Stufe kommt weiter vom Server').toBe(true);

  // GEGENPROBE 1 — eine vorhandene Herkunft wird NICHT überschrieben. Ohne sie
  // wäre der Halt oben auch bei einem festen `method: "account"` grün, und eine
  // Selbstauskunft hieße nach jedem Start „vom Konto übernommen".
  const selbst = await bootMitWhoami(page, {
    serverFsk: 18, lokal: { level: 12, verified: true, verifiedAt: null, method: 'self' },
  });
  expect(selbst.method, 'eine vorhandene Herkunft bleibt').toBe('self');

  // GEGENPROBE 2 — Stufe 0 trägt keine Herkunft, wie bei `applyGuardianFsk` und
  // `applySelfChosenFsk`. Sonst stünde an einem frischen Konto eine.
  const leer = await bootMitWhoami(page, {
    serverFsk: 0, lokal: { level: 6, verified: true, verifiedAt: null, method: null },
  });
  expect(leer.method, 'Stufe 0 trägt keine Herkunft').toBe(null);

  console.log('✓ account gesetzt · self bleibt · Stufe 0 ohne Herkunft');
});
