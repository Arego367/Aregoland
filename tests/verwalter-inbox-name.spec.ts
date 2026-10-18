import { test, expect, type Page } from '@playwright/test';

/**
 * Der NAME in der Verwalter-Inbox (1714bt, Fall C).
 *
 * Zwei Karten im Familien-Reiter nannten den Anklopfenden mit dem ROHEN
 * Leitungs-Namen. Faellt der leer aus, setzt das Anlegen die Geraete-Kennung
 * ein — und die stand als Name auf dem Schirm, ihr erster Buchstabe im Kreis.
 * Das ist NICHT der Randfall: das Onboarding fragt nicht nach einem Namen, und
 * `createSharePayload` LEERT den Namen sogar absichtlich, wenn er die Kennung
 * waere (711/Forgejo #59) — damit ihn niemand als Namen speichert. Die Inbox
 * baute aus genau dieser Absicht die Kennung wieder auf.
 *
 * Warum ein Lauf und nicht nur ein Blick in den Code: die Zeile SIEHT in jedem
 * Fall vollstaendig und freundlich aus. Niemand haette es bemerkt (Befund des
 * Pruefers 1714ag, vier Verfassungen gemessen; drei Menschen haben den Wortlaut
 * der ID-Zeile davor ungeprueft weitergereicht).
 *
 * Gemessen werden vier Verfassungen und die Karte der offenen Anfrage (die
 * zweite, das Entscheidungs-Protokoll, ging mit 3023: ab 12 erfaehrt der
 * Verwalter nichts mehr ueber das, was das Kind tut). Die drei Faelle mit Namen
 * sind die Gegenprobe, ohne die Fall C nichts belegte: sie zeigen, dass die
 * Zeile ueberhaupt verschiedene Namen anzeigen KANN und dass die Reihenfolge
 * stimmt (Aras 363z: „ID nur dann wenn keine Vorname/Name/Spitzname vorhanden
 * ist", nachgezogen in 732/Forgejo #70 — mein eigener Spitzname schlaegt den
 * Namen, den der Kontakt selbst fuehrt).
 *
 * Laeuft ueber die baseURL gegen den Dev-Server DIESES Arbeitsordners
 * (playwright.config.ts + assert-own-dev-server.ts), nicht gegen ein Deployment.
 */

const HOST = '#verwalter-inbox-host';
/** Die rohe Kennung, die bis 1714bt als Name dastand. */
const FREMD_ID = 'aabbccddeeff00112233aabb';

type Fall = 'spitzname' | 'kontakt' | 'unbekannt' | 'selbstname' | 'beides';

/** Namens-Zeile, Kreis-Buchstabe und die Zeile darunter — je Karte. */
interface Zeile { name: string; kreis: string; unten: string; mono: boolean }

async function mount(page: Page, fall: Fall, mitAlId = false): Promise<void> {
  await page.goto('/');
  await page.evaluate(async ([f, mit]) => {
    let m: typeof import('./verwalter-inbox-name.mount');
    try {
      m = await import('/tests/verwalter-inbox-name.mount.ts');
    } catch (e) {
      throw new Error(`Mount-Helfer nicht ladbar — liefert der Dev-Server diesen Arbeitsordner aus? ${String(e)}`);
    }
    await m.mountInbox(f as never, mit as boolean);
  }, [fall, mitAlId] as const);
  await page.waitForSelector(`${HOST} :text("Mia Wilkat")`, { state: 'visible' });
}

/**
 * Liest die Karte aus dem gerenderten Schirm.
 *
 * Findet der Griff nicht genau eine, WIRFT er — eine Abwesenheits-Pruefung an
 * einem halb aufgebauten Schirm ist trivial wahr und bestuende still. Die
 * Karte ist an ihrem Kreis erkennbar (runde Flaeche mit einem Zeichen).
 */
async function karten(page: Page): Promise<Zeile[]> {
  const gelesen = await page.evaluate((host) => {
    const wirt = document.querySelector(host);
    if (!wirt) throw new Error('Wirt nicht da');
    const kreise = Array.from(wirt.querySelectorAll('div.rounded-full.bg-icon-blue-solid'));
    return kreise.map((k) => {
      const block = k.nextElementSibling;
      if (!block) throw new Error('Kein Textblock neben dem Kreis');
      const zeilen = Array.from(block.children) as HTMLElement[];
      const unten = zeilen[1];
      return {
        kreis: (k.textContent ?? '').trim(),
        name: (zeilen[0]?.textContent ?? '').trim(),
        unten: (unten?.textContent ?? '').trim(),
        mono: !!unten?.className.includes('font-mono'),
      };
    });
  }, HOST);
  if (gelesen.length !== 1) {
    throw new Error(`Erwartet: 1 Karte (offene Anfrage), gefunden: ${gelesen.length}. `
      + 'Der Schirm ist nicht in der Verfassung, die gemessen werden soll.');
  }
  return gelesen;
}

test.describe('Verwalter-Inbox: der Name des Anklopfenden', () => {
  /**
   * DIE Zusicherung. Sie gilt in JEDER Verfassung, auch in der, in der gar
   * nichts bekannt ist — die Kennung ist seit 1101a nirgends ein Name.
   */
  for (const fall of ['spitzname', 'kontakt', 'unbekannt', 'selbstname', 'beides'] as Fall[]) {
    test(`${fall}: nirgends die rohe Geraete-Kennung`, async ({ page }) => {
      await mount(page, fall);
      for (const k of await karten(page)) {
        expect(k.name).not.toContain(FREMD_ID);
        expect(k.unten).not.toContain(FREMD_ID);
        // Auch nicht abgeschnitten: der Kreis nahm ihren ersten Buchstaben.
        expect(k.kreis).not.toBe(FREMD_ID[0].toUpperCase());
      }
    });
  }

  /**
   * Die Reihenfolge der Kette (363z/732). Ohne diese drei Faelle bewiese der
   * Fall C nur, dass irgendetwas anderes als die Kennung dasteht.
   */
  test('A: mein eigener Spitzname schlaegt alles', async ({ page }) => {
    await mount(page, 'spitzname');
    for (const k of await karten(page)) {
      expect(k.name).toBe('Tante Rita');
      expect(k.kreis).toBe('T');
    }
  });

  /**
   * A+D — die einzige Verfassung, die 732 wirklich misst.
   *
   * Der Absender nennt sich `rita_w`, ich nenne ihn „Tante Rita". Aras dazu:
   * „mein Eintrag soll angezeigt werden, nicht was der Kontakt bei sich hat."
   *
   * Warum das nicht in Fall A mit aufgeht: dort ist der Leitungs-Name leer,
   * und dann findet die Kette den Spitznamen AUCH ueber
   * `resolveKnownSenderName` — nur eine Stufe spaeter. Ein Mutant, der die
   * Spitznamen-Zeile ganz herausnimmt, blieb an Fall A allein gruen.
   */
  test('A+D: mein Spitzname schlaegt den Selbst-Namen des Absenders', async ({ page }) => {
    await mount(page, 'beides');
    for (const k of await karten(page)) {
      expect(k.name).toBe('Tante Rita');
      expect(k.name).not.toBe('rita_w');
      expect(k.kreis).toBe('T');
    }
  });

  test('B: sonst der Name aus dem Kontaktspeicher', async ({ page }) => {
    await mount(page, 'kontakt');
    for (const k of await karten(page)) {
      expect(k.name).toBe('Rita Wilkat');
      expect(k.kreis).toBe('R');
    }
  });

  test('D: sonst der Name, den der Absender selbst schickt', async ({ page }) => {
    await mount(page, 'selbstname');
    for (const k of await karten(page)) {
      expect(k.name).toBe('rita_w');
      expect(k.kreis).toBe('R');
    }
  });

  /**
   * FALL C — der Fall, um den es geht.
   *
   * Der Kreis traegt ein Fragezeichen, nicht das „U" von „Unbekannt": ein
   * Buchstabe liesse den Platzhalter wie einen Namen aussehen.
   */
  test('C: „Unbekannt" mit Fragezeichen im Kreis', async ({ page }) => {
    await mount(page, 'unbekannt');
    for (const k of await karten(page)) {
      expect(k.name).toBe('Unbekannt');
      expect(k.kreis).toBe('?');
    }
  });

  /**
   * Die zweite Haelfte von Fall C, und die schwerere: die Zeile darunter sagte
   * „Wird geladen …" (`profile.idPending`) — eine Unwahrheit (P16).
   * `resolveContactAlId` sieht nur in verknuepften Kindern und im
   * Kontaktspeicher nach; bei einem FREMDEN ist die Antwort immer null. Es
   * laedt nichts und es kommt nichts nach.
   */
  test('C: die ID-Zeile behauptet keinen Ladevorgang', async ({ page }) => {
    await mount(page, 'unbekannt');
    for (const k of await karten(page)) {
      // 2952cz: for a stranger the line is left out — „AL-ID unbekannt" gave
      // the guardian nothing to act on; the next line is the kind of request.
      expect(k.unten).not.toContain('AL-ID');
      expect(k.unten).not.toContain('Wird geladen');
      // `font-mono` gehoert dem Bezeichner, nicht dem Platz — der Satz ist
      // keine Kennung.
      expect(k.mono).toBe(false);
    }
  });

  /**
   * Die Gegenprobe dazu: ist eine AL-ID bekannt, steht sie da UND traegt die
   * Kennungs-Schrift. Ohne diese Zeile waere der Lauf auch bei einer Zeile
   * gruen, die die AL-ID gar nicht mehr zeigt — das waere der umgekehrte
   * Fehler (der Verwalter hat von einem Unbekannten sonst nichts Eindeutiges).
   */
  test('Gegenprobe: bekannte AL-ID steht da, in Kennungs-Schrift', async ({ page }) => {
    await mount(page, 'kontakt', true);
    for (const k of await karten(page)) {
      expect(k.unten).toBe('AL-102J8');
      expect(k.mono).toBe(true);
    }
  });
});
