/**
 * Die Spende im Geld-Bereich liegt bei FSK 12 (1354t).
 *
 * Es sind ZWEI Schranken an einer Kachel, und darin liegt der ganze Fall: die
 * KACHEL steht seit 1354j auf 0 — ein Kind darf sie öffnen —, die SPENDE darin
 * auf 12. Wer nur eine Zahl misst, hält die andere für erledigt:
 * `fsk-tiles.spec.ts` sieht die Tür, dieser Lauf sieht, was dahinter steht.
 *
 * Was unter 12 wegfallen muss, ist die Schnittkante aus Card 9.6: Empfänger,
 * IBAN, Verwendungszweck, der Überweisungs-QR, die Leitsatz-Karte und der
 * Freiwilligkeits-Hinweis. Der letzte sieht wie ein allgemeiner Satz aus und
 * gehört trotzdem dazu — er bewertet die Spende („es hängt nichts davon ab")
 * und handelte ohne sie von nichts.
 *
 * Stehen bleiben Titel und Stand-Hinweis. Der Schirm ist damit nicht leer, und
 * er nennt kein Alter — Katalog-Regel 1 verbietet nicht nur den grauen Knopf,
 * sondern auch jede Alters-Begründung daneben.
 *
 * Gegenprobe ist Stufe 12, nicht 18: sie nagelt die Grenze fest, wo sie steht.
 * Mit 18 wäre der Lauf auch dann grün, wenn die Spende versehentlich auf 16
 * läge.
 *
 * WAS DIESER LAUF NICHT ZUSICHERT: dass ein Kind die IBAN nicht doch bekommt.
 * Das hier ist AUSBLENDEN, kein Riegel — die Spenden-Seite ist IBAN, QR und
 * Text, alles im Gerät, der Server vermittelt daran nichts und kann darum auch
 * nichts verweigern (S7). Wer daraus einen Riegel macht, misst ihn am Server.
 *
 * Gemessen gegen origin/main 1f1ee903, je 5 Läufe.
 *
 * Verlässlichkeit gegen den heilen Stand: 0 von 5 falsch rot.
 *
 * Mutanten — je einer stirbt an GENAU EINEM Halt, sonst wären die Halte
 * dahinter in keinem einzigen Lauf je ausgeführt worden. Alle sieben Halte des
 * ersten Falls sind damit belegt:
 *
 *   M1  `donationVisible` fest auf `true`          → 5/5 rot am IBAN-Halt
 *   M7  Empfänger-Feld aus dem Block heraus        → 5/5 rot am Empfänger-Halt
 *   M2  Freiwilligkeits-Hinweis aus dem Block      → 5/5 rot am Freiwillig-Halt
 *   M8  Leitsatz-Karte aus dem Block heraus        → 5/5 rot am Leitsatz-Halt
 *   M9  Überweisungs-QR aus dem Block heraus       → 5/5 rot am QR-Halt
 *   M3  Stand-Hinweis MIT in den Block hinein      → 5/5 rot am Stand-Halt
 *   M4  „ab 12" als Ersatztext unter der Kante     → 5/5 rot am Alters-Halt
 *
 * Zur Gegenprobe (zweiter Fall) zwei Mutanten mit VERSCHIEDENER Ursache, die
 * beide an ihrem ERSTEN Halt sterben — das ist ehrlich hinzuschreiben: sie
 * belegen, dass die Gegenprobe überhaupt misst, nicht jeden ihrer Halte
 * einzeln.
 *
 *   M5  `donationVisible` fest auf `false`         → 5/5 rot (Schirm bleibt leer)
 *   M6  Schwelle im Katalog von 12 auf 16          → 5/5 rot (die Grenze sitzt bei 12)
 *
 * Und einer, der GRÜN bleiben muss:
 *
 *   G   `money:donate` durchgängig umbenannt       → 0/5 rot
 *
 * WO ER LÄUFT: bewusst NICHT im Deploy-Gate (`tests/core-flows-gate.sh`) —
 * gefahren wird er von Hand und im Prüf-Lauf, wie seine beiden Geschwister
 * `fsk-tiles.spec.ts` und `bedienung-fsk.spec.ts`, die dort ebenfalls nicht
 * stehen (nachgesehen 08.09.2026, nicht erinnert). Zwei Gründe, beide gelten:
 * erstens misst er ein AUSBLENDEN und keinen Riegel (siehe oben) — was er
 * fängt, hält keinen Deploy auf, sondern gehört in eine Aufgabe; zweitens
 * verlangt der Gate-Eintrag einen grünen Lauf DORT, wo das Gate läuft, und das
 * ist der Bau-Server, auf den dieser Stand erst mit dem Veröffentlichen kommt.
 * Wer ihn ins Gate hebt, misst ihn vorher dort — die Zahlen oben sind auf
 * dieser Maschine gemessen und sagen darüber nichts.
 *
 * G ist der Umbau, der niemandem etwas kaputt macht. Wird dieser Lauf davon
 * rot, zeigt er auf einen Namen statt auf die Zusicherung und gehört
 * umgeschrieben, bevor er wieder ins Gate darf. Aus demselben Grund fragt der
 * QR-Halt nach der FORM (`[role="img"] svg`, 0.1.19) statt nach seiner
 * Beschriftung.
 */

import { test, expect, type Page } from '@playwright/test';

import { DONATION_IBAN, DONATION_RECIPIENT } from '../src/app/lib/donation';

/** Anfänge der beiden Sätze, an denen die Schnittkante hängt. */
const FREIWILLIG = 'Freiwillig — niemand muss hier etwas tun';
const STAND = 'Dieser Bereich wird zurzeit nicht weiterentwickelt';

async function openMoney(page: Page, level: number): Promise<void> {
  await page.goto('/');
  await page.evaluate(async (lvl) => {
    const m = await import('/tests/money-donation-fsk.mount.ts');
    await m.mountMoneyScreen(lvl);
  }, level);
  const host = page.locator('#money-host');
  await expect(host, 'der Geld-Schirm muss stehen, sonst misst der Lauf nichts').toBeVisible();
  // Anker vor jedem Ablesen: der Schirm ist erst DA, wenn sein Titel steht.
  // Ohne ihn wäre jede „steht nicht da"-Messung an einer noch leeren Seite
  // trivial wahr — und ein leer bestandener Lauf wird nie wieder angesehen.
  await expect(
    host.getByRole('heading', { name: 'Geld', exact: true }),
    'Titel „Geld" fehlt — der Schirm ist nicht fertig aufgebaut',
  ).toBeVisible();
}

test('FSK 6: die Spende ist gar nicht da, der Stand-Hinweis schon', async ({ page }) => {
  await openMoney(page, 6);
  const host = page.locator('#money-host');
  const text = await host.innerText();

  // Je Halt eine eigene Zusicherung — stirbt ein Mutant am ersten, sagt das
  // nichts über die dahinter.
  expect(text, 'die IBAN darf unter 12 nicht auf dem Schirm stehen').not.toContain(DONATION_IBAN);
  expect(text, 'der Empfänger gehört zur Überweisung und damit weg').not.toContain(DONATION_RECIPIENT);
  expect(text, 'der Freiwilligkeits-Hinweis bewertet die Spende und geht mit ihr').not.toContain(FREIWILLIG);
  expect(text, 'die Leitsatz-Karte gehört zur Spende').not.toContain('Hilf mit, die Server zu zahlen');
  // Nach der FORM gefragt, nicht nach der Beschriftung: die QR-Kachel ist ein
  // `role="img"` mit einem `<svg>` darin (0.1.19). Eine Umbenennung des
  // i18n-Schlüssels macht diesen Halt darum nicht rot.
  await expect(
    host.locator('[role="img"] svg'),
    'der Überweisungs-QR darf unter 12 nicht gerendert sein',
  ).toHaveCount(0);

  // Was stehen bleibt.
  expect(text, 'der Stand-Hinweis bleibt — der Schirm ist nicht leer').toContain(STAND);

  // Regel 1: ausgeblendet heißt ausgeblendet, nicht „ab 12 verfügbar".
  const klein = text.toLowerCase();
  for (const wort of ['ab 12', 'ab 16', 'ab 18', 'gesperrt', 'freigeschaltet', 'demnächst', 'dein alter', 'zu jung']) {
    expect(klein, `„${wort}" ist eine Alters-Begründung und darf hier nicht stehen`).not.toContain(wort);
  }
});

test('FSK 12: die Spende steht vollständig da', async ({ page }) => {
  // Gegenprobe — ohne sie wäre der Lauf oben auch mit einem ganz kaputten
  // Geld-Schirm grün, und die Grenze läge irgendwo statt bei 12.
  await openMoney(page, 12);
  const host = page.locator('#money-host');
  const text = await host.innerText();

  expect(text, 'ab 12 gehört die IBAN auf den Schirm').toContain(DONATION_IBAN);
  expect(text, 'ab 12 gehört der Empfänger dazu').toContain(DONATION_RECIPIENT);
  expect(text, 'ab 12 steht der Freiwilligkeits-Hinweis wieder da').toContain(FREIWILLIG);
  expect(text, 'ab 12 steht die Leitsatz-Karte da').toContain('Hilf mit, die Server zu zahlen');
  expect(text, 'der Stand-Hinweis steht auf jeder Stufe').toContain(STAND);
  await expect(
    host.locator('[role="img"] svg'),
    'ab 12 gehört der Überweisungs-QR dazu',
  ).toHaveCount(1);
});
